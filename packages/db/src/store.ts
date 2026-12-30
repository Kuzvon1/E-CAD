import { randomUUID } from 'node:crypto';
import { isAbsolute, join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  EcadFile,
  defaultTitleBlockTemplate,
  ecadError,
  err,
  ok,
  type EcadError,
  type EcadResult,
  type Migration,
  type MigrationReport,
  type NewProjectInput,
  type OpenedDocumentProject,
  type Page,
  type ProjectDocumentSession,
  type ProjectDocumentStore,
  type ProjectSettings,
  type RecoverableProject,
  type WorkCopyDescriptor,
  type ProjectStoreOptions,
} from '@ecad/core';
import { readDescriptor, writeDescriptor } from './descriptor';
import { insertPage, upsertTemplate } from './documentMapping';
import { readDocumentState } from './documentReader';
import { removeUnusedImages } from './images';
import { readProjectInfo } from './projectInfo';
import { removeOrphanStates } from './revisionStates';
import { errnoCode, nodeFs, type DbFs } from './fsFacade';
import {
  MigrationError,
  applyMigrations,
  latestVersion,
  validateMigrations,
} from './migrationRunner';
import {
  ProjectSessionImpl,
  SIDECAR_SUFFIXES,
  removeSessionFiles,
  removeWorkCopy,
  statCompanions,
  validateDescription,
  validateName,
  type SessionInit,
} from './session';
import {
  openDatabase,
  pragmaNumber,
  quickCheckOk,
  sqlLiteral,
  sqliteErrorCode,
  unexpectedSchemaObjects,
} from './sqlite';

/** Test-Hooks. Nicht Teil des Contracts. */
export interface StoreInternals {
  readonly fs?: DbFs;
  readonly migrations: readonly Migration[];
  readonly sleep?: (ms: number) => Promise<void>;
  readonly renameRetryDelaysMs?: readonly number[];
}

const SQLITE_MAGIC = 'SQLite format 3\u0000';
/** SQLite-Primärcodes: PERM, BUSY, LOCKED, CANTOPEN, AUTH. */
const ACCESS_CODES = new Set([3, 5, 6, 14, 23]);
const DEFAULT_RENAME_DELAYS = [25, 50, 100, 200, 400];
/** Nur selbst erzeugte IDs: Eine ID mit Pfadteilen erreicht so nie das Dateisystem. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WORK_COPY_ENTRY = /^(.*)\.sqlite$/;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fsErrorToEcad(error: unknown, path: string, companion?: string): EcadError {
  const code = errnoCode(error);
  const params = companion === undefined ? { path } : { path, companionPath: companion };
  const detail = companion === undefined ? errorText(error) : `${companion}: ${errorText(error)}`;
  if (code === 'ENOENT') return ecadError('FILE_NOT_FOUND', params, detail);
  if (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY') {
    return ecadError('FILE_ACCESS_DENIED', params, detail);
  }
  if (code === 'EISDIR') return ecadError('NOT_AN_ECAD_FILE', params, 'Path is a directory');
  return ecadError('INTERNAL', companion === undefined ? undefined : params, detail);
}

function sourceErrorToEcad(error: unknown, path: string): EcadError {
  const code = sqliteErrorCode(error);
  if (code !== undefined && ACCESS_CODES.has(code)) {
    return ecadError('FILE_ACCESS_DENIED', { path }, errorText(error));
  }
  return ecadError('FILE_CORRUPT', { path }, errorText(error));
}

export function createStore(
  options: ProjectStoreOptions,
  internals: StoreInternals,
): ProjectDocumentStore {
  validateMigrations(internals.migrations);
  const list = internals.migrations;
  const currentVersion = latestVersion(list);
  const fs = internals.fs ?? nodeFs;
  const clock = options.clock ?? (() => new Date());
  const generateId = options.generateId ?? (() => randomUUID());
  const sleep =
    internals.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const retryDelays = internals.renameRetryDelaysMs ?? DEFAULT_RENAME_DELAYS;
  const logger = options.logger.child('db.store');
  const migrationLogger = options.logger.child('db.migrations');

  /** Offene Sitzungen dieses Prozesses: nie anbieten, übernehmen oder verwerfen. */
  const live = new Set<string>();

  const workCopyPath = (sessionId: string): string => join(options.workDir, `${sessionId}.sqlite`);

  /**
   * Neue Sitzung: Begleitdatei „unverändert“ vor der Kopie, damit ein Absturz beim Öffnen oder Anlegen keine
   * halbe Kopie zur Wiederherstellung anbietet.
   */
  async function newWorkCopy(): Promise<{ sessionId: string; path: string }> {
    const sessionId = randomUUID();
    const path = workCopyPath(sessionId);
    live.add(sessionId);
    const preliminary: WorkCopyDescriptor = {
      formatVersion: 1,
      sessionId,
      filePath: null,
      knownStat: null,
      dirty: false,
      pendingBackup: null,
    };
    try {
      await fs.mkdir(options.workDir);
      await writeDescriptor(fs, path, preliminary);
    } catch (error) {
      // Ohne Begleitdatei gilt die Kopie als geändert: kein Datenverlust, nur ein Angebot zu viel.
      logger.warn('could not write work copy descriptor', { error: errorText(error) });
    }
    return { sessionId, path };
  }

  function openWorkCopy(path: string): DatabaseSync {
    const db = openDatabase(path, false);
    db.exec('PRAGMA trusted_schema = OFF');
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA foreign_keys = ON');
    return db;
  }

  async function discard(
    db: DatabaseSync | undefined,
    work: { readonly sessionId: string; readonly path: string },
  ): Promise<void> {
    try {
      db?.close();
    } catch {
      // schon geschlossen
    }
    await removeSessionFiles(fs, work.path);
    live.delete(work.sessionId);
  }

  function createSession(
    work: { readonly sessionId: string; readonly path: string },
    init: Pick<
      SessionInit,
      'db' | 'filePath' | 'knownStat' | 'knownCompanions' | 'pendingBackup' | 'dirty'
    >,
  ): ProjectSessionImpl {
    return new ProjectSessionImpl({
      ...init,
      sessionId: work.sessionId,
      workCopyPath: work.path,
      fs,
      logger,
      clock,
      appVersion: options.appVersion,
      sleep,
      renameRetryDelaysMs: retryDelays,
      onClosed: () => live.delete(work.sessionId),
    });
  }

  async function createNew(input: NewProjectInput): Promise<EcadResult<ProjectDocumentSession>> {
    const name = validateName(input.name);
    if (!name.ok) return name;
    const description = validateDescription(input.description ?? '');
    if (!description.ok) return description;

    let db: DatabaseSync | undefined;
    const work = await newWorkCopy();
    try {
      await fs.mkdir(options.workDir);
      db = openWorkCopy(work.path);
      const now = clock().toISOString();
      applyMigrations(db, list, { now, appVersion: options.appVersion, logger: migrationLogger });
      db.prepare(
        'INSERT INTO project (id, project_id, name, description, created_at, modified_at, created_with_app_version) VALUES (1, ?, ?, ?, ?, ?, ?)',
      ).run(generateId(), name.value, description.value, now, now, options.appVersion);
      seedNewProject(db, generateId());
      const session = createSession(work, {
        db,
        filePath: null,
        knownStat: null,
        knownCompanions: {},
        pendingBackup: null,
      });
      await session.describe();
      logger.info('project created', { sessionId: work.sessionId });
      return ok(session);
    } catch (error) {
      await discard(db, work);
      logger.error('create failed', { error: errorText(error) });
      if (error instanceof MigrationError) {
        return err(ecadError('MIGRATION_FAILED', { toVersion: currentVersion }, error.message));
      }
      return err(ecadError('INTERNAL', undefined, errorText(error)));
    }
  }

  /**
   * Inhalt eines neuen Projekts (ADR 0010): aktuelle Standardvorlage aus core und Seite 1 (Schaltplan,
   * Format/Ausrichtung/Vorlage aus den Einstellungen). Nur, wenn das Schema Seiten kennt (synthetische
   * Migrationslisten in Tests haben sie nicht).
   */
  function seedNewProject(db: DatabaseSync, pageId: string): void {
    const hasPages = db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'page'")
      .get();
    if (hasPages === undefined) return;
    upsertTemplate(db, defaultTitleBlockTemplate);
    const row = db.prepare('SELECT data FROM project_settings WHERE id = 1').get();
    const raw = row?.['data'];
    if (typeof raw !== 'string') throw new Error('project_settings row missing');
    const settings = JSON.parse(raw) as ProjectSettings;
    const page: Page = {
      id: pageId,
      kind: 'schematic',
      functionNodeId: null,
      locationNodeId: null,
      number: 1,
      title: '',
      format: settings.defaultPageFormat,
      orientation: settings.defaultPageOrientation,
      templateId: settings.defaultTemplateId,
      gridSize: null,
      fieldValues: {},
    };
    insertPage(db, page);
  }

  /** Nur, wenn das Schema die Tabellen kennt (synthetische Migrationslisten in Tests haben sie nicht). */
  function dropHistory(db: DatabaseSync): void {
    for (const table of ['revision', 'revision_state']) {
      const known = db
        .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?")
        .get(table);
      if (known !== undefined) db.exec(`DELETE FROM ${table}`);
    }
  }

  /**
   * Prüft die Quelldatei und kopiert sie per VACUUM INTO in die Arbeitskopie.
   *
   * Die Quelle wird nie direkt von SQLite geöffnet: SQLite würde dabei `-shm`/`-wal` neben ihr
   * anlegen bzw. ein WAL einspielen. Stattdessen werden Datei und vorhandene Begleitdateien
   * (`-wal`, `-shm`, `-journal`) in eine Wegwerfkopie im workDir kopiert und dort geöffnet. So
   * werden ein gültiges WAL und ein Hot-Journal korrekt eingespielt (kein Datenverlust, kein
   * irreführendes FILE_CORRUPT), und die Originale bleiben unberührt.
   *
   * Bekannte Einschränkung: Hauptdatei und Begleitdateien werden nacheinander und nicht atomar
   * kopiert. Schreibt ein fremder Prozess dazwischen, entsteht ein inkonsistenter Satz; das fängt
   * `quick_check` (bzw. SQLite beim Einspielen) meist ab und führt zu FILE_CORRUPT statt zu
   * stillem Datenverlust.
   */
  async function copyToWorkCopy(
    source: string,
    workCopy: string,
  ): Promise<EcadResult<{ fileVersion: number }>> {
    const probe = `${workCopy}.src`;
    let src: DatabaseSync | undefined;
    let fileVersion: number;
    let companionInProgress: string | undefined;
    try {
      await fs.copyFileExclusive(source, probe);
      for (const suffix of SIDECAR_SUFFIXES) {
        companionInProgress = source + suffix;
        if ((await fs.stat(source + suffix)) !== null) {
          logger.info('companion file found next to project, using it for recovery', {
            file: source + suffix,
          });
          await fs.copyFileExclusive(source + suffix, probe + suffix);
        }
      }
      companionInProgress = undefined;
      src = openDatabase(probe, false);
      src.exec('PRAGMA trusted_schema = OFF');
      const appId = pragmaNumber(src, 'application_id');
      if (appId !== EcadFile.applicationId) {
        return err(
          ecadError('NOT_AN_ECAD_FILE', { path: source }, `application_id ${String(appId)}`),
        );
      }
      fileVersion = pragmaNumber(src, 'user_version');
      if (fileVersion > currentVersion) {
        return err(
          ecadError(
            'SCHEMA_TOO_NEW',
            { fileVersion, appVersion: currentVersion, path: source },
            'File schema is newer than this app supports',
          ),
        );
      }
      if (fileVersion < 1) {
        return err(ecadError('FILE_CORRUPT', { path: source }, 'user_version is 0'));
      }
      if (!quickCheckOk(src)) {
        return err(ecadError('FILE_CORRUPT', { path: source }, 'quick_check failed'));
      }
      const foreign = unexpectedSchemaObjects(src);
      if (foreign.length > 0) {
        return err(
          ecadError(
            'UNEXPECTED_SCHEMA_OBJECT',
            { path: source },
            `Unexpected schema objects: ${foreign.join(', ')}`,
          ),
        );
      }
      src.exec(`VACUUM INTO ${sqlLiteral(workCopy)}`);
    } catch (error) {
      if (sqliteErrorCode(error) === undefined && errnoCode(error) !== undefined) {
        return err(fsErrorToEcad(error, source, companionInProgress));
      }
      return err(sourceErrorToEcad(error, source));
    } finally {
      try {
        src?.close();
      } catch {
        // ignore
      }
      await removeWorkCopy(fs, probe);
    }
    return ok({ fileVersion });
  }

  async function openInternal(
    filePath: string,
    template: NewProjectInput | null,
  ): Promise<EcadResult<OpenedDocumentProject>> {
    if (!isAbsolute(filePath)) {
      return err(ecadError('VALIDATION_FAILED', { field: 'filePath' }, 'Path must be absolute'));
    }
    const source = resolve(filePath);
    let db: DatabaseSync | undefined;
    let work = { sessionId: '', path: '' };
    try {
      let stat;
      try {
        stat = await fs.stat(source);
      } catch (error) {
        return err(fsErrorToEcad(error, source));
      }
      if (stat === null) return err(ecadError('FILE_NOT_FOUND', { path: source }));

      let head: Uint8Array;
      try {
        head = await fs.readHead(source, SQLITE_MAGIC.length);
      } catch (error) {
        return err(fsErrorToEcad(error, source));
      }
      if (Buffer.from(head).toString('latin1') !== SQLITE_MAGIC) {
        return err(ecadError('NOT_AN_ECAD_FILE', { path: source }, 'Not a SQLite header'));
      }

      await fs.mkdir(options.workDir);
      const knownCompanions = await statCompanions(fs, source);
      work = await newWorkCopy();
      const copied = await copyToWorkCopy(source, work.path);
      if (!copied.ok) {
        await discard(undefined, work);
        return copied;
      }

      let migration: MigrationReport | null;
      try {
        db = openWorkCopy(work.path);
        migration = applyMigrations(db, list, {
          now: clock().toISOString(),
          appVersion: options.appVersion,
          logger: migrationLogger,
        });
        readProjectInfo(db);
        // Nur hier: In der Sitzung kann der Undo-Verlauf noch auf einen Stand zeigen (Redo).
        try {
          removeOrphanStates(db);
        } catch (error) {
          logger.warn('could not remove unused revision states', { error: errorText(error) });
        }
        if (template !== null) {
          // Die Vorlage ist ein neues Projekt: ohne Revisionen und Stände (ADR 0060).
          dropHistory(db);
          const now = clock().toISOString();
          db.prepare(
            'UPDATE project SET project_id = ?, name = ?, description = ?, created_at = ?, modified_at = ?, created_with_app_version = ? WHERE id = 1',
          ).run(
            generateId(),
            template.name.trim(),
            template.description ?? '',
            now,
            now,
            options.appVersion,
          );
        }
        // Nur beim Öffnen (leerer Undo-Verlauf), bei „Neu aus Vorlage“ erst ohne Revisionen und Stände (ADR 0094).
        try {
          removeUnusedImages(db);
        } catch (error) {
          logger.warn('could not remove unused images', { error: errorText(error) });
        }
      } catch (error) {
        await discard(db, work);
        db = undefined;
        if (error instanceof MigrationError) {
          return err(
            ecadError(
              'MIGRATION_FAILED',
              {
                fromVersion: copied.value.fileVersion,
                toVersion: currentVersion,
                failedVersion: error.failedVersion,
              },
              error.message,
            ),
          );
        }
        return err(ecadError('FILE_CORRUPT', { path: source }, errorText(error)));
      }

      const session = createSession(work, {
        db,
        filePath: template === null ? source : null,
        knownStat: template === null ? stat : null,
        knownCompanions: template === null ? knownCompanions : {},
        pendingBackup:
          migration === null ? null : { fromVersion: migration.fromVersion, sourcePath: source },
      });
      await session.describe();
      logger.info('project opened', { filePath: source, migrated: migration !== null });
      return ok({ session, migration });
    } catch (error) {
      if (work.path !== '') await discard(db, work);
      logger.error('open failed', { filePath: source, error: errorText(error) });
      return err(ecadError('INTERNAL', undefined, errorText(error)));
    }
  }

  function open(filePath: string): Promise<EcadResult<OpenedDocumentProject>> {
    return openInternal(filePath, null);
  }

  async function createFromTemplate(
    templateFilePath: string,
    input: NewProjectInput,
  ): Promise<EcadResult<ProjectDocumentSession>> {
    const name = validateName(input.name);
    if (!name.ok) return name;
    const description = validateDescription(input.description ?? '');
    if (!description.ok) return description;
    const opened = await openInternal(templateFilePath, {
      name: name.value,
      description: description.value,
    });
    return opened.ok ? ok(opened.value.session) : opened;
  }

  // --- Wiederherstellung (ADR 0073) -----------------------------------------------------------

  /** Projektname aus einer Wegwerfkopie: SQLite verändert beim Lesen die Begleitdateien des Originals. */
  async function peekName(path: string): Promise<string | null> {
    const probe = `${path}.peek`;
    let db: DatabaseSync | undefined;
    try {
      await removeWorkCopy(fs, probe);
      await fs.copyFileExclusive(path, probe);
      if ((await fs.stat(`${path}-wal`)) !== null) {
        await fs.copyFileExclusive(`${path}-wal`, `${probe}-wal`);
      }
      db = openDatabase(probe, false);
      db.exec('PRAGMA trusted_schema = OFF');
      return readProjectInfo(db).name;
    } catch {
      return null;
    } finally {
      try {
        db?.close();
      } catch {
        // ignore
      }
      await removeWorkCopy(fs, probe);
    }
  }

  async function listRecoverable(): Promise<EcadResult<readonly RecoverableProject[]>> {
    try {
      const found: { project: RecoverableProject; mtimeMs: number }[] = [];
      for (const entry of await fs.readdir(options.workDir)) {
        const sessionId = WORK_COPY_ENTRY.exec(entry)?.[1];
        if (sessionId === undefined || !SESSION_ID.test(sessionId) || live.has(sessionId)) continue;
        const path = workCopyPath(sessionId);
        const descriptor = await readDescriptor(fs, path, sessionId);
        if (descriptor?.dirty === false) continue;
        const stat = await fs.stat(path);
        if (stat === null) continue;
        const wal = await fs.stat(`${path}-wal`);
        const mtimeMs = Math.max(stat.mtimeMs, wal?.mtimeMs ?? 0);
        found.push({
          mtimeMs,
          project: {
            sessionId,
            projectName: await peekName(path),
            filePath: descriptor?.filePath ?? null,
            lastModified: new Date(mtimeMs).toISOString(),
          },
        });
      }
      found.sort(
        (a, b) => b.mtimeMs - a.mtimeMs || a.project.sessionId.localeCompare(b.project.sessionId),
      );
      return ok(found.map((f) => f.project));
    } catch (error) {
      logger.error('could not list recoverable projects', { error: errorText(error) });
      return err(fsErrorToEcad(error, options.workDir));
    }
  }

  /** Prüft die ID und dass es eine verwaiste Arbeitskopie dazu gibt. Liefert ihren Pfad. */
  async function orphanPath(sessionId: string): Promise<EcadResult<string>> {
    if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) {
      return err(ecadError('VALIDATION_FAILED', { field: 'sessionId' }, 'invalid session id'));
    }
    if (live.has(sessionId)) {
      return err(ecadError('VALIDATION_FAILED', { reason: 'sessionInUse' }, 'session is open'));
    }
    const path = workCopyPath(sessionId);
    try {
      if ((await fs.stat(path)) === null) return err(ecadError('FILE_NOT_FOUND', { path }));
    } catch (error) {
      return err(fsErrorToEcad(error, path));
    }
    return ok(path);
  }

  /** Verhindert, dass dieselbe Kopie gleichzeitig übernommen oder verworfen wird. */
  const busy = new Set<string>();

  async function exclusive<T>(
    sessionId: string,
    fn: (path: string) => Promise<EcadResult<T>>,
  ): Promise<EcadResult<T>> {
    if (busy.has(sessionId)) {
      return err(ecadError('VALIDATION_FAILED', { reason: 'sessionInUse' }, 'session is busy'));
    }
    busy.add(sessionId);
    try {
      const path = await orphanPath(sessionId);
      return path.ok ? await fn(path.value) : path;
    } finally {
      busy.delete(sessionId);
    }
  }

  /**
   * Die verwaiste Kopie wird wie eine fremde Datei geprüft und in eine neue Arbeitskopie übernommen; erst wenn
   * diese samt Begleitdatei steht, wird die alte gelöscht. Bei jedem Fehler bleibt sie unverändert.
   */
  async function adopt(
    sessionId: string,
    source: string,
  ): Promise<EcadResult<ProjectDocumentSession>> {
    const descriptor = await readDescriptor(fs, source, sessionId);
    let head: Uint8Array;
    try {
      head = await fs.readHead(source, SQLITE_MAGIC.length);
    } catch (error) {
      return err(fsErrorToEcad(error, source));
    }
    if (Buffer.from(head).toString('latin1') !== SQLITE_MAGIC) {
      return err(ecadError('NOT_AN_ECAD_FILE', { path: source }, 'Not a SQLite header'));
    }
    const work = await newWorkCopy();
    let db: DatabaseSync | undefined;
    try {
      const copied = await copyToWorkCopy(source, work.path);
      if (!copied.ok) {
        await discard(undefined, work);
        return copied;
      }
      db = openWorkCopy(work.path);
      const migration = applyMigrations(db, list, {
        now: clock().toISOString(),
        appVersion: options.appVersion,
        logger: migrationLogger,
      });
      readProjectInfo(db);
      const checked = readDocumentState(db, work.sessionId, 0, (warning) => {
        logger.warn('project settings repaired on load', { warning });
      });
      if (!checked.ok) {
        await discard(db, work);
        return checked;
      }
      const filePath = descriptor?.filePath ?? null;
      const session = createSession(work, {
        db,
        filePath,
        // Ohne gemerkten Stand fragt das Speichern immer nach.
        knownStat: filePath === null ? null : (descriptor?.knownStat ?? { mtimeMs: -1, size: -1 }),
        knownCompanions: {},
        // Migriert erst die Wiederherstellung (neue App-Version), steht die Sicherung ebenfalls aus.
        pendingBackup:
          descriptor?.pendingBackup ??
          (migration === null || filePath === null
            ? null
            : { fromVersion: migration.fromVersion, sourcePath: filePath }),
        dirty: true,
      });
      await session.describe();
      if (!session.isDescribed()) {
        // Ohne Begleitdatei gingen Pfad und ausstehende Sicherung verloren: die alte Kopie behalten.
        await discard(db, work);
        return err(ecadError('INTERNAL', undefined, 'could not write descriptor'));
      }
      if (!(await removeSessionFiles(fs, source))) {
        logger.warn('could not remove recovered work copy', { sessionId });
      }
      logger.info('project recovered', { sessionId, newSessionId: work.sessionId });
      return ok(session);
    } catch (error) {
      await discard(db, work);
      logger.error('recovery failed', { sessionId, error: errorText(error) });
      if (error instanceof MigrationError) {
        return err(ecadError('MIGRATION_FAILED', { toVersion: currentVersion }, error.message));
      }
      return err(ecadError('FILE_CORRUPT', { path: source }, errorText(error)));
    }
  }

  const recover = (sessionId: string): Promise<EcadResult<ProjectDocumentSession>> =>
    exclusive(sessionId, (path) => adopt(sessionId, path));

  const discardRecoverable = (sessionId: string): Promise<EcadResult<null>> =>
    exclusive(sessionId, async (path) => {
      await removeWorkCopy(fs, `${path}.src`);
      await removeWorkCopy(fs, `${path}.peek`);
      if (!(await removeSessionFiles(fs, path))) {
        return err(ecadError('FILE_ACCESS_DENIED', { path }, 'could not delete work copy'));
      }
      return ok(null);
    });

  return {
    currentSchemaVersion: currentVersion,
    createNew,
    open,
    createFromTemplate,
    listRecoverable,
    recover,
    discardRecoverable,
  };
}
