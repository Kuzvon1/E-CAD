import { randomUUID } from 'node:crypto';
import { isAbsolute, join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  EcadFile,
  ecadError,
  err,
  ok,
  type EcadError,
  type EcadResult,
  type Migration,
  type MigrationReport,
  type NewProjectInput,
  type OpenedProject,
  type ProjectSession,
  type ProjectStore,
  type ProjectStoreOptions,
} from '@ecad/core';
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
  readProjectInfo,
  removeWorkCopy,
  statCompanions,
  validateDescription,
  validateName,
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

export function createStore(options: ProjectStoreOptions, internals: StoreInternals): ProjectStore {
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

  function newWorkCopy(): { sessionId: string; path: string } {
    const sessionId = randomUUID();
    return { sessionId, path: join(options.workDir, `${sessionId}.sqlite`) };
  }

  function openWorkCopy(path: string): DatabaseSync {
    const db = openDatabase(path, false);
    db.exec('PRAGMA trusted_schema = OFF');
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA foreign_keys = ON');
    return db;
  }

  async function discard(db: DatabaseSync | undefined, path: string): Promise<void> {
    try {
      db?.close();
    } catch {
      // schon geschlossen
    }
    await removeWorkCopy(fs, path);
  }

  async function createNew(input: NewProjectInput): Promise<EcadResult<ProjectSession>> {
    const name = validateName(input.name);
    if (!name.ok) return name;
    const description = validateDescription(input.description ?? '');
    if (!description.ok) return description;

    const work = newWorkCopy();
    let db: DatabaseSync | undefined;
    try {
      await fs.mkdir(options.workDir);
      db = openWorkCopy(work.path);
      const now = clock().toISOString();
      applyMigrations(db, list, { now, appVersion: options.appVersion, logger: migrationLogger });
      db.prepare(
        'INSERT INTO project (id, project_id, name, description, created_at, modified_at, created_with_app_version) VALUES (1, ?, ?, ?, ?, ?, ?)',
      ).run(generateId(), name.value, description.value, now, now, options.appVersion);
      const session = new ProjectSessionImpl({
        sessionId: work.sessionId,
        db,
        workCopyPath: work.path,
        filePath: null,
        knownStat: null,
        knownCompanions: {},
        pendingBackup: null,
        fs,
        logger,
        clock,
        appVersion: options.appVersion,
        sleep,
        renameRetryDelaysMs: retryDelays,
      });
      logger.info('project created', { sessionId: work.sessionId });
      return ok(session);
    } catch (error) {
      await discard(db, work.path);
      logger.error('create failed', { error: errorText(error) });
      if (error instanceof MigrationError) {
        return err(ecadError('MIGRATION_FAILED', { toVersion: currentVersion }, error.message));
      }
      return err(ecadError('INTERNAL', undefined, errorText(error)));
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
            'FILE_CORRUPT',
            { path: source, reason: 'UNEXPECTED_SCHEMA_OBJECT' },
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

  async function open(filePath: string): Promise<EcadResult<OpenedProject>> {
    if (!isAbsolute(filePath)) {
      return err(ecadError('VALIDATION_FAILED', { field: 'filePath' }, 'Path must be absolute'));
    }
    const source = resolve(filePath);
    const work = newWorkCopy();
    let db: DatabaseSync | undefined;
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
      const copied = await copyToWorkCopy(source, work.path);
      if (!copied.ok) {
        await discard(undefined, work.path);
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
      } catch (error) {
        await discard(db, work.path);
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

      const session = new ProjectSessionImpl({
        sessionId: work.sessionId,
        db,
        workCopyPath: work.path,
        filePath: source,
        knownStat: stat,
        knownCompanions,
        pendingBackup:
          migration === null ? null : { fromVersion: migration.fromVersion, sourcePath: source },
        fs,
        logger,
        clock,
        appVersion: options.appVersion,
        sleep,
        renameRetryDelaysMs: retryDelays,
      });
      logger.info('project opened', { filePath: source, migrated: migration !== null });
      return ok({ session, migration });
    } catch (error) {
      await discard(db, work.path);
      logger.error('open failed', { filePath: source, error: errorText(error) });
      return err(ecadError('INTERNAL', undefined, errorText(error)));
    }
  }

  return { currentSchemaVersion: currentVersion, createNew, open };
}
