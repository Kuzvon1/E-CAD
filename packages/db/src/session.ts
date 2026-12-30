import { randomBytes } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  ProjectInfoLimits,
  applyChangeSet,
  collectImageRefs,
  ecadError,
  newImageRefs,
  err,
  ok,
  toDocumentSnapshot,
  type ApplyChangesRequest,
  type ApplyChangesResult,
  type ArchivedStateInfo,
  type ImageAsset,
  type DocumentSnapshot,
  type DocumentState,
  type EcadResult,
  type Logger,
  type ProjectDocumentSession,
  type ProjectInfo,
  type ProjectInfoPatch,
  type SaveOptions,
  type SaveReport,
  type EcadAsyncResult,
  type WorkCopyDescriptor,
} from '@ecad/core';
import { getImages, missingImages, putImages } from './images';
import { getState, listStates, putState } from './revisionStates';
import { ChangeWriter } from './documentMapping';
import { descriptorPath, writeDescriptor } from './descriptor';
import { readDocumentState } from './documentReader';
import { errnoCode, type DbFs, type FsStat } from './fsFacade';
import { readProjectInfo } from './projectInfo';
import { pragmaNumber, sqlLiteral } from './sqlite';

export interface SessionInit {
  readonly sessionId: string;
  readonly db: DatabaseSync;
  readonly workCopyPath: string;
  readonly filePath: string | null;
  readonly knownStat: FsStat | null;
  /** Zustand von `-wal`/`-journal` der bekannten Datei beim Öffnen (Schlüssel = Suffix). */
  readonly knownCompanions: CompanionState;
  /** Gesetzt, wenn beim Öffnen migriert wurde: Original darf erst nach Backup überschrieben werden. */
  readonly pendingBackup: { readonly fromVersion: number; readonly sourcePath: string } | null;
  readonly fs: DbFs;
  readonly logger: Logger;
  readonly clock: () => Date;
  readonly appVersion: string;
  readonly sleep: (ms: number) => Promise<void>;
  readonly renameRetryDelaysMs: readonly number[];
  /** Wiederhergestellte Sitzungen gelten von Anfang an als geändert (ADR 0073). */
  readonly dirty?: boolean;
  readonly onClosed?: () => void;
}

/** Zustand der Begleitdateien, deren Änderung auf einen fremden Schreiber hinweist. */
export type CompanionState = Readonly<Record<string, FsStat | null>>;

const WATCHED_SUFFIXES = ['-wal', '-journal'] as const;
/** Reste eigener Temp-/Beiseite-Dateien werden nach dieser Zeit aufgeräumt. */
const ORPHAN_MAX_AGE_MS = 60 * 60 * 1000;
const ORPHAN_PATTERN = /^\.~ecad-[0-9a-f]{8}\.(tmp|stale-(wal|shm|journal))$/;

export async function statCompanions(fs: DbFs, path: string): Promise<CompanionState> {
  const state: Record<string, FsStat | null> = {};
  for (const suffix of WATCHED_SUFFIXES) state[suffix] = await fs.stat(path + suffix);
  return state;
}

function sameStat(a: FsStat | null, b: FsStat | null): boolean {
  if (a === null || b === null) return a === b;
  return a.mtimeMs === b.mtimeMs && a.size === b.size;
}

export function samePath(a: string, b: string): boolean {
  const left = resolve(a);
  const right = resolve(b);
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

export function validateName(name: string): EcadResult<string> {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > ProjectInfoLimits.nameMaxLength) {
    return err(
      ecadError(
        'VALIDATION_FAILED',
        { field: 'name', max: ProjectInfoLimits.nameMaxLength },
        'Project name must be 1..200 characters after trimming',
      ),
    );
  }
  return ok(trimmed);
}

export function validateDescription(description: string): EcadResult<string> {
  if (description.length > ProjectInfoLimits.descriptionMaxLength) {
    return err(
      ecadError(
        'VALIDATION_FAILED',
        { field: 'description', max: ProjectInfoLimits.descriptionMaxLength },
        'Project description too long',
      ),
    );
  }
  return ok(description);
}

/** Begleitdateien, die SQLite neben einer Datenbank anlegt bzw. beim Öffnen auswertet. */
export const SIDECAR_SUFFIXES = ['-wal', '-shm', '-journal'] as const;

/** Löscht Arbeitskopie samt WAL-Begleitdateien (best effort). */
export async function removeWorkCopy(fs: DbFs, workCopyPath: string): Promise<void> {
  for (const suffix of ['', ...SIDECAR_SUFFIXES]) {
    try {
      await fs.remove(workCopyPath + suffix);
    } catch {
      // Eine verwaiste Arbeitskopie ist laut ADR 0003 tolerierbar.
    }
  }
}

/**
 * Löscht alle Dateien einer Sitzung: zuerst die Arbeitskopie, die Begleitdatei zuletzt. Lässt sich die
 * Arbeitskopie nicht löschen, bleibt alles liegen (`false`); eine Kopie ohne Begleitdatei gälte sonst als
 * geändert.
 */
export async function removeSessionFiles(fs: DbFs, workCopyPath: string): Promise<boolean> {
  try {
    await fs.remove(workCopyPath);
  } catch {
    return false;
  }
  await removeWorkCopy(fs, workCopyPath);
  const descriptor = descriptorPath(workCopyPath);
  for (const path of [descriptor, `${descriptor}.tmp`]) {
    try {
      await fs.remove(path);
    } catch {
      // Ohne Arbeitskopie bedeutet die Begleitdatei nichts.
    }
  }
  return true;
}

class SaveFailure extends Error {
  readonly reason: string;
  constructor(reason: string, cause: unknown) {
    super(`save failed: ${errorText(cause)}`, { cause });
    this.reason = reason;
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withExtension(path: string): string {
  return path.toLowerCase().endsWith('.ecad') ? path : `${path}.ecad`;
}

export class ProjectSessionImpl implements ProjectDocumentSession {
  readonly sessionId: string;
  private readonly db: DatabaseSync;
  private readonly workCopyPath: string;
  private readonly fs: DbFs;
  private readonly logger: Logger;
  private readonly clock: () => Date;
  private readonly appVersion: string;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly retryDelays: readonly number[];

  private filePath: string | null;
  private knownStat: FsStat | null;
  private knownCompanions: CompanionState;
  private pendingBackup: SessionInit['pendingBackup'];
  private dirty: boolean;
  /** Zuletzt sicher geschriebener Wert `dirty` der Begleitdatei; `null` = unbekannt oder fehlt. */
  private describedDirty: boolean | null = null;
  private readonly onClosed: (() => void) | undefined;
  private closed = false;
  private readonly schemaVersion: number;
  private tail: Promise<unknown> = Promise.resolve();
  private revision = 0;
  /** Zwischenspeicher des Dokumentzustands (== Inhalt der Arbeitskopie); `null` = neu lesen. */
  private docState: DocumentState | null = null;
  private writer: ChangeWriter | null = null;
  /** Prüfsummen, deren Daten schon beim Lesen fehlten: Undo darf solche Verweise wiederherstellen. */
  private readonly knownMissing = new Set<string>();

  constructor(init: SessionInit) {
    this.sessionId = init.sessionId;
    this.db = init.db;
    this.workCopyPath = init.workCopyPath;
    this.filePath = init.filePath;
    this.knownStat = init.knownStat;
    this.knownCompanions = init.knownCompanions;
    this.pendingBackup = init.pendingBackup;
    this.fs = init.fs;
    this.logger = init.logger;
    this.clock = init.clock;
    this.appVersion = init.appVersion;
    this.sleep = init.sleep;
    this.retryDelays = init.renameRetryDelaysMs;
    this.schemaVersion = pragmaNumber(init.db, 'user_version');
    this.dirty = init.dirty ?? false;
    this.onClosed = init.onClosed;
  }

  /**
   * Schreibt die Begleitdatei. Gelingt das nicht, wird sie entfernt: Ohne sie gilt die Kopie als geändert. Geht
   * beides nicht, könnte sie „unverändert“ behaupten; dann darf nichts geschrieben werden (Ausnahme).
   */
  async describe(dirty: boolean = this.dirty): Promise<void> {
    const descriptor: WorkCopyDescriptor = {
      formatVersion: 1,
      sessionId: this.sessionId,
      filePath: this.filePath,
      knownStat:
        this.knownStat === null
          ? null
          : { mtimeMs: this.knownStat.mtimeMs, size: this.knownStat.size },
      dirty,
      pendingBackup: this.pendingBackup,
    };
    try {
      await writeDescriptor(this.fs, this.workCopyPath, descriptor);
      this.describedDirty = dirty;
    } catch (error) {
      this.describedDirty = null;
      this.logger.warn('could not write work copy descriptor', { error: errorText(error) });
      await this.fs.remove(descriptorPath(this.workCopyPath));
    }
  }

  /** Vor jeder Änderung: Ein Absturz danach darf die Kopie nicht als unverändert zurücklassen. */
  private async describeDirty(): Promise<void> {
    if (this.describedDirty !== true) await this.describe(true);
  }

  /** True, wenn die Begleitdatei sicher geschrieben ist. */
  isDescribed(): boolean {
    return this.describedDirty !== null;
  }

  withWorkCopy<T>(read: (workCopyPath: string) => EcadAsyncResult<T>): EcadAsyncResult<T> {
    return this.enqueue(() => read(this.workCopyPath));
  }

  getFilePath(): string | null {
    return this.closed ? null : this.filePath;
  }

  getSchemaVersion(): number {
    return this.schemaVersion;
  }

  isDirty(): boolean {
    return !this.closed && this.dirty;
  }

  getRevision(): number {
    return this.revision;
  }

  loadDocument(): Promise<EcadResult<DocumentSnapshot>> {
    return this.enqueue(() => {
      this.docState = null;
      const state = this.readState();
      if (!state.ok) return state;
      this.docState = state.value;
      return ok(toDocumentSnapshot(state.value, this.sessionId, this.revision));
    });
  }

  applyChanges(request: ApplyChangesRequest): Promise<EcadResult<ApplyChangesResult>> {
    return this.enqueue(async () => {
      if (request.sessionId !== this.sessionId || request.baseRevision !== this.revision) {
        return err(
          ecadError(
            'REVISION_CONFLICT',
            { expectedRevision: this.revision, baseRevision: request.baseRevision },
            'Session or base revision does not match the current session',
          ),
        );
      }
      const cs = request.changeSet;
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Eingabe kommt über IPC, Typen sind dort nicht garantiert
      if (typeof cs !== 'object' || cs === null) {
        return err(ecadError('VALIDATION_FAILED', { field: 'changeSet' }, 'changeSet missing'));
      }
      const loaded = this.currentState();
      if (!loaded.ok) return loaded;
      // applyChangeSet vergleicht `before` und validiert das Set (inkl. Struktur) selbst.
      const next = applyChangeSet(loaded.value, cs);
      if (!next.ok) {
        const p = next.error.params ?? {};
        if (next.error.code === 'INVALID_DOCUMENT_CHANGE' && p['reason'] === 'beforeMismatch') {
          return err(
            ecadError(
              'REVISION_CONFLICT',
              { index: p['index'] ?? -1, kind: p['kind'] ?? '' },
              'before value does not match the stored state',
            ),
          );
        }
        return next;
      }
      const unknown = missingImages(this.db, newImageRefs(cs.changes));
      if (unknown.some((ref) => !this.knownMissing.has(ref.hash))) {
        return err(
          ecadError('VALIDATION_FAILED', { reason: 'imageMissing' }, 'image data is missing'),
        );
      }
      if (cs.changes.length > 0) {
        await this.describeDirty();
        this.writeChanges(cs);
        this.docState = next.value;
        this.dirty = true;
      }
      this.revision += 1;
      return ok({ revision: this.revision });
    });
  }

  /** Eine Transaktion; bei Fehler Rollback und Zwischenspeicher verwerfen. */
  private writeChanges(cs: ApplyChangesRequest['changeSet']): void {
    this.writer ??= new ChangeWriter(this.db);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.exec('PRAGMA defer_foreign_keys = ON');
      this.writer.writeAll(cs.changes);
      this.db
        .prepare('UPDATE project SET modified_at = ? WHERE id = 1')
        .run(this.clock().toISOString());
      this.db.exec('COMMIT');
    } catch (error) {
      this.docState = null;
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Transaktion ist bereits beendet.
      }
      throw error;
    }
  }

  private currentState(): EcadResult<DocumentState> {
    if (this.docState !== null) return ok(this.docState);
    const read = this.readState();
    if (read.ok) this.docState = read.value;
    return read;
  }

  private readState(): EcadResult<DocumentState> {
    const read = readDocumentState(this.db, this.sessionId, this.revision, (warning) => {
      this.logger.warn('project settings repaired on load', { warning });
    });
    if (read.ok) this.noteMissingImages(read.value);
    return read;
  }

  private noteMissingImages(state: DocumentState): void {
    const refs = collectImageRefs({
      pageObjects: state.pageObjects.values(),
      titleBlockTemplates: state.titleBlockTemplates.values(),
    });
    for (const ref of missingImages(this.db, refs)) {
      if (!this.knownMissing.has(ref.hash)) {
        this.logger.warn('image data missing', { hash: ref.hash });
      }
      this.knownMissing.add(ref.hash);
    }
  }

  getInfo(): Promise<EcadResult<ProjectInfo>> {
    return this.enqueue(() => ok(readProjectInfo(this.db)));
  }

  updateInfo(patch: ProjectInfoPatch): Promise<EcadResult<ProjectInfo>> {
    return this.enqueue(async () => {
      let name: string | undefined;
      if (patch.name !== undefined) {
        const checked = validateName(patch.name);
        if (!checked.ok) return checked;
        name = checked.value;
      }
      if (patch.description !== undefined) {
        const checked = validateDescription(patch.description);
        if (!checked.ok) return checked;
      }
      const current = readProjectInfo(this.db);
      if (name === undefined && patch.description === undefined) return ok(current);
      await this.describeDirty();
      this.db
        .prepare('UPDATE project SET name = ?, description = ?, modified_at = ? WHERE id = 1')
        .run(
          name ?? current.name,
          patch.description ?? current.description,
          this.clock().toISOString(),
        );
      this.dirty = true;
      return ok(readProjectInfo(this.db));
    });
  }

  /** Unabhängig von ChangeSets und Revision; setzt nicht dirty (ADR 0094). */
  putImages(images: readonly ImageAsset[]): Promise<EcadResult<null>> {
    return this.enqueue(() => putImages(this.db, images));
  }

  getImages(hashes: readonly string[]): Promise<EcadResult<readonly ImageAsset[]>> {
    return this.enqueue(() => getImages(this.db, hashes));
  }

  putState(
    info: ArchivedStateInfo,
    packed: Uint8Array,
    imageHashes: readonly string[],
  ): Promise<EcadResult<null>> {
    return this.enqueue(async () => {
      await this.describeDirty();
      const added = putState(this.db, info, packed, imageHashes);
      if (added.ok && added.value) this.touch();
      else if (!this.dirty) await this.describe();
      return added.ok ? ok(null) : added;
    });
  }

  getState(
    checksum: string,
  ): Promise<EcadResult<{ readonly info: ArchivedStateInfo; readonly packed: Uint8Array }>> {
    return this.enqueue(() => getState(this.db, checksum));
  }

  listStates(): Promise<EcadResult<readonly ArchivedStateInfo[]>> {
    return this.enqueue(() => ok(listStates(this.db)));
  }

  private touch(): void {
    this.db
      .prepare('UPDATE project SET modified_at = ? WHERE id = 1')
      .run(this.clock().toISOString());
    this.dirty = true;
  }

  save(options?: SaveOptions): Promise<EcadResult<SaveReport>> {
    return this.enqueue(async () => {
      if (this.filePath === null) {
        return err(ecadError('NO_FILE_PATH', undefined, 'Project has never been saved'));
      }
      return this.persist(this.filePath, options?.overwriteExternalChanges === true);
    });
  }

  saveAs(filePath: string, options?: SaveOptions): Promise<EcadResult<SaveReport>> {
    return this.enqueue(() =>
      this.persist(withExtension(resolve(filePath)), options?.overwriteExternalChanges === true),
    );
  }

  close(): Promise<void> {
    const run = this.tail.then(async () => {
      if (this.closed) return;
      this.closed = true;
      try {
        this.db.close();
      } catch (error) {
        this.logger.warn('closing work copy failed', { error: errorText(error) });
      }
      if (!(await removeSessionFiles(this.fs, this.workCopyPath))) {
        // Der Anwender hat diese Sitzung beendet: nicht zur Wiederherstellung anbieten.
        this.logger.warn('could not delete work copy', { sessionId: this.sessionId });
        await this.describe(false).catch(() => undefined);
      }
      this.onClosed?.();
    });
    this.tail = run.catch(() => undefined);
    return run;
  }

  /** Führt `fn` nach allen vorherigen Operationen aus; unerwartete Fehler werden zu `INTERNAL`. */
  private enqueue<T>(fn: () => EcadResult<T> | Promise<EcadResult<T>>): Promise<EcadResult<T>> {
    const run = this.tail.then(async (): Promise<EcadResult<T>> => {
      if (this.closed) {
        return err(ecadError('NO_PROJECT_OPEN', undefined, 'Session is closed'));
      }
      try {
        return await fn();
      } catch (error) {
        this.logger.error('unexpected error in session operation', {
          error: error instanceof Error ? (error.stack ?? error.message) : String(error),
        });
        return err(ecadError('INTERNAL', undefined, errorText(error)));
      }
    });
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async persist(
    target: string,
    overwriteExternal: boolean,
  ): Promise<EcadResult<SaveReport>> {
    // 1. Externe Änderung der bekannten Zieldatei erkennen.
    if (
      !overwriteExternal &&
      this.filePath !== null &&
      this.knownStat !== null &&
      samePath(target, this.filePath)
    ) {
      const current = await this.fs.stat(target);
      const companions = await statCompanions(this.fs, target);
      const companionChanged = WATCHED_SUFFIXES.some(
        (suffix) => !sameStat(companions[suffix] ?? null, this.knownCompanions[suffix] ?? null),
      );
      if (
        companionChanged ||
        (current !== null &&
          (current.mtimeMs !== this.knownStat.mtimeMs || current.size !== this.knownStat.size))
      ) {
        return err(
          ecadError(
            'FILE_CHANGED_EXTERNALLY',
            { path: target },
            'Target modified since last load/save',
          ),
        );
      }
    }

    if (
      this.filePath !== null &&
      this.knownStat !== null &&
      samePath(target, this.filePath) &&
      (await this.fs.stat(target)) === null
    ) {
      this.logger.warn('target file was deleted during the session, recreating it', {
        filePath: target,
      });
    }

    let tempPath: string | null = null;
    try {
      // 2. Backup vor dem ersten Überschreiben einer migrierten Originaldatei.
      const pending = this.pendingBackup;
      const overwritesSource = pending !== null && samePath(target, pending.sourcePath);
      let backupPath: string | null = null;
      if (pending !== null && overwritesSource && (await this.fs.stat(target)) !== null) {
        backupPath = await this.createBackup(target, pending.fromVersion);
      }

      // 3. Metadaten, Schnappschuss in Temp-Datei im Zielordner, fsync.
      const savedAt = this.clock().toISOString();
      this.db
        .prepare('INSERT OR REPLACE INTO file_meta (key, value) VALUES (?, ?)')
        .run('last_saved_with_app_version', this.appVersion);

      // Kurzer, fester Name: der Zielpfad bleibt auch nahe MAX_PATH nutzbar.
      tempPath = join(dirname(target), `.~ecad-${randomBytes(4).toString('hex')}.tmp`);
      try {
        this.db.exec(`VACUUM INTO ${sqlLiteral(tempPath)}`);
        await this.fs.fsync(tempPath);
      } catch (error) {
        throw new SaveFailure(errnoCode(error) ?? 'SNAPSHOT', error);
      }

      // 4. Begleitdateien des Ziels zur Seite schaffen, dann atomar ersetzen (Windows: Retry bei
      // EPERM/EBUSY). Veraltete `-wal`/`-journal` würden sonst nach dem Rename den alten Stand
      // über die neue Datei legen bzw. zurückrollen. Scheitert etwas, wird alles zurückgestellt.
      const asides: { readonly original: string; readonly aside: string }[] = [];
      try {
        await this.setCompanionsAside(target, asides);
        await this.renameWithRetry(tempPath, target);
        tempPath = null;
      } catch (error) {
        await this.restoreAsides(asides);
        throw error;
      }
      // Die Datei ist ersetzt; beiseitegeschaffte Reste überdecken sie nicht mehr.
      await this.dropAsides(asides);

      // 5. Zustand nachziehen.
      this.filePath = target;
      this.dirty = false;
      if (overwritesSource) this.pendingBackup = null;
      try {
        this.knownStat = await this.fs.stat(target);
        this.knownCompanions = await statCompanions(this.fs, target);
      } catch (error) {
        // Die Datei ist bereits ersetzt: kein Fehlschlag melden, Erkennung aber aussetzen.
        this.knownStat = null;
        this.knownCompanions = {};
        this.logger.warn('could not record file state after save', { error: errorText(error) });
      }
      this.logger.info('project saved', { filePath: target });
      await this.describe().catch((error: unknown) => {
        // Die Datei ist gespeichert; schlimmstenfalls wird später ein gespeicherter Stand angeboten.
        this.logger.warn('could not update work copy descriptor', { error: errorText(error) });
      });
      await this.removeOrphans(dirname(target));
      return ok({ filePath: target, savedAt, backupPath });
    } catch (error) {
      const reason = error instanceof SaveFailure ? error.reason : (errnoCode(error) ?? 'UNKNOWN');
      this.logger.error('save failed', { filePath: target, reason, error: errorText(error) });
      return err(
        reason === 'STALE_COMPANION_FILE'
          ? ecadError('STALE_COMPANION_FILE', { path: target }, errorText(error))
          : ecadError('SAVE_FAILED', { reason }, errorText(error)),
      );
    } finally {
      if (tempPath !== null) {
        try {
          await this.fs.remove(tempPath);
        } catch {
          // best effort
        }
      }
    }
  }

  private async setCompanionsAside(
    target: string,
    asides: { readonly original: string; readonly aside: string }[],
  ): Promise<void> {
    const id = randomBytes(4).toString('hex');
    for (const suffix of SIDECAR_SUFFIXES) {
      const original = target + suffix;
      try {
        if ((await this.fs.stat(original)) === null) continue;
        const aside = join(dirname(target), `.~ecad-${id}.stale${suffix}`);
        await this.renameWithRetry(original, aside);
        asides.push({ original, aside });
        // Rename behält die mtime des Originals; ohne Auffrischen hielte removeOrphans eine liegengebliebene
        // Beiseite-Datei sofort für uralt. Best effort: Fehler hier dürfen das Speichern nicht verhindern.
        try {
          await this.fs.touch(aside, this.clock());
        } catch (touchError) {
          this.logger.warn('could not refresh mtime of set-aside companion file', {
            file: aside,
            error: errorText(touchError),
          });
        }
      } catch (error) {
        throw new SaveFailure(
          'STALE_COMPANION_FILE',
          error instanceof SaveFailure ? error.cause : error,
        );
      }
    }
  }

  private async restoreAsides(
    asides: readonly { readonly original: string; readonly aside: string }[],
  ): Promise<void> {
    for (const { original, aside } of asides) {
      try {
        await this.fs.rename(aside, original);
      } catch (error) {
        this.logger.error('could not restore companion file after failed save', {
          file: original,
          kept: aside,
          error: errorText(error),
        });
      }
    }
  }

  private async dropAsides(
    asides: readonly { readonly original: string; readonly aside: string }[],
  ): Promise<void> {
    for (const { original, aside } of asides) {
      try {
        await this.fs.remove(aside);
        this.logger.warn('removed stale companion file next to saved project', { file: original });
      } catch (error) {
        this.logger.warn('could not delete set-aside companion file', {
          file: aside,
          error: errorText(error),
        });
      }
    }
  }

  /** Entfernt eigene Temp-/Beiseite-Reste älter als 1 Stunde; fasst sonst nichts an. */
  private async removeOrphans(dir: string): Promise<void> {
    try {
      const now = this.clock().getTime();
      for (const name of await this.fs.readdir(dir)) {
        if (!ORPHAN_PATTERN.test(name)) continue;
        const path = join(dir, name);
        try {
          const st = await this.fs.stat(path);
          if (st === null || now - st.mtimeMs <= ORPHAN_MAX_AGE_MS) continue;
          await this.fs.remove(path);
          this.logger.warn('removed orphaned temporary file', { file: path });
        } catch (error) {
          this.logger.warn('could not remove orphaned file', {
            file: path,
            error: errorText(error),
          });
        }
      }
    } catch (error) {
      this.logger.warn('could not scan for orphaned files', { dir, error: errorText(error) });
    }
  }

  private async renameWithRetry(from: string, to: string): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.fs.rename(from, to);
        return;
      } catch (error) {
        const code = errnoCode(error);
        const retryable = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
        const delay = this.retryDelays[attempt];
        if (!retryable || delay === undefined) throw new SaveFailure(code ?? 'RENAME', error);
        this.logger.warn('rename failed, retrying', { attempt: attempt + 1, code });
        await this.sleep(delay);
      }
    }
  }

  /** Legt `<name>.v<N>-backup.ecad` an; existiert es schon, mit Zeitstempel-Suffix. */
  private async createBackup(target: string, fromVersion: number): Promise<string> {
    const dir = dirname(target);
    const base = basename(target).replace(/\.ecad$/i, '');
    const prefix = join(dir, `${base}.v${String(fromVersion)}-backup`);
    const stamp = this.clock().toISOString().replaceAll(/[-:.]/g, '');
    const candidates = [`${prefix}.ecad`, `${prefix}-${stamp}.ecad`];
    for (let i = 1; i < 100; i++) candidates.push(`${prefix}-${stamp}-${String(i)}.ecad`);
    for (const candidate of candidates) {
      try {
        await this.fs.copyFileExclusive(target, candidate);
        await this.fs.fsync(candidate);
        this.logger.info('migration backup created', { backupPath: candidate });
        return candidate;
      } catch (error) {
        if (errnoCode(error) === 'EEXIST') continue;
        throw new SaveFailure(errnoCode(error) ?? 'BACKUP', error);
      }
    }
    throw new SaveFailure('BACKUP', new Error('no free backup file name'));
  }
}
