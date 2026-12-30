import { ecadError, err, ok } from '@ecad/core';
import { buildEmptySnapshot } from '@ecad/core/test-support';
import {
  ProjectInfoLimits,
  type ApplyChangesRequest,
  type ApplyChangesResult,
  type ArchivedStateInfo,
  type ChangeSet,
  type DocumentSnapshot,
  type ProjectDocumentSession,
  type ProjectDocumentStore,
  type EcadAsyncResult,
  type EcadError,
  type EcadResult,
  type ImageAsset,
  type MigrationReport,
  type NewProjectInput,
  type OpenedDocumentProject,
  type ProjectInfo,
  type ProjectInfoPatch,
  type RecoverableProject,
  type SaveOptions,
  type SaveReport,
} from '@ecad/core/contracts';

interface DiskFile {
  info: ProjectInfo;
  schemaVersion: number;
  /** Zählt externe Änderungen; Abweichung zur Sitzung → FILE_CHANGED_EXTERNALLY. */
  revision: number;
  /** Abgelegte Stände. */
  states: States;
}

type States = Map<string, { info: ArchivedStateInfo; packed: Uint8Array }>;

export interface InMemoryStoreOptions {
  readonly appVersion?: string;
  readonly currentSchemaVersion?: number;
  readonly now?: () => Date;
}

/**
 * Speicher-Fake für `ProjectStore` (Phase A, Unit-Tests, E2E). Bildet die relevanten Verträge nach:
 * Dirty-Flag, `.ecad`-Endung, externe Änderung, Migration, `NO_PROJECT_OPEN` nach `close()`.
 * Die echte Implementierung liefert `@ecad/db`.
 */
export class InMemoryProjectStore implements ProjectDocumentStore {
  readonly currentSchemaVersion: number;
  /** „Festplatte“: Pfad → gespeicherte Datei. */
  readonly disk = new Map<string, DiskFile>();
  /** Nächste `save`/`saveAs`-Operation schlägt mit diesem Fehler fehl (einmalig). */
  failNextSaveWith: EcadError | null = null;
  readonly sessions: InMemorySession[] = [];
  readonly #appVersion: string;
  readonly #now: () => Date;
  #counter = 0;

  constructor(options: InMemoryStoreOptions = {}) {
    this.currentSchemaVersion = options.currentSchemaVersion ?? 1;
    this.#appVersion = options.appVersion ?? '0.0.0';
    this.#now = options.now ?? (() => new Date());
  }

  /** Legt eine Datei „auf der Festplatte“ an (z. B. mit älterer Schemaversion). */
  seed(path: string, name: string, schemaVersion = this.currentSchemaVersion): void {
    this.disk.set(path, {
      info: this.#newInfo({ name }),
      schemaVersion,
      revision: 0,
      states: new Map(),
    });
  }

  /** Simuliert eine Änderung der Datei durch ein anderes Programm. */
  touchExternally(path: string): void {
    const file = this.disk.get(path);
    if (file !== undefined) file.revision += 1;
  }

  createNew(input: NewProjectInput): EcadAsyncResult<ProjectDocumentSession> {
    const name = input.name.trim();
    if (name.length < 1 || name.length > ProjectInfoLimits.nameMaxLength) {
      return Promise.resolve(err(ecadError('VALIDATION_FAILED', undefined, 'name')));
    }
    const session = this.#createSession(
      this.#newInfo({ name, description: input.description ?? '' }),
      null,
      0,
    );
    return Promise.resolve(ok(session));
  }

  open(filePath: string): EcadAsyncResult<OpenedDocumentProject> {
    const file = this.disk.get(filePath);
    if (file === undefined) return Promise.resolve(err(ecadError('FILE_NOT_FOUND')));
    if (file.schemaVersion > this.currentSchemaVersion) {
      return Promise.resolve(
        err(
          ecadError('SCHEMA_TOO_NEW', {
            fileVersion: file.schemaVersion,
            appVersion: this.currentSchemaVersion,
          }),
        ),
      );
    }
    const migration: MigrationReport | null =
      file.schemaVersion < this.currentSchemaVersion
        ? { fromVersion: file.schemaVersion, toVersion: this.currentSchemaVersion, applied: [] }
        : null;
    const session = this.#createSession({ ...file.info }, filePath, file.revision);
    for (const [checksum, state] of file.states) session.states.set(checksum, state);
    return Promise.resolve(ok({ session, migration }));
  }

  createFromTemplate(
    templateFilePath: string,
    input: NewProjectInput,
  ): EcadAsyncResult<ProjectDocumentSession> {
    if (!this.disk.has(templateFilePath)) {
      return Promise.resolve(err(ecadError('FILE_NOT_FOUND')));
    }
    return this.createNew(input);
  }

  /** Der Fake hat keine Arbeitskopien: nichts wiederherzustellen. */
  listRecoverable(): EcadAsyncResult<readonly RecoverableProject[]> {
    return Promise.resolve(ok([]));
  }

  recover(): EcadAsyncResult<ProjectDocumentSession> {
    return Promise.resolve(err(ecadError('FILE_NOT_FOUND')));
  }

  discardRecoverable(): EcadAsyncResult<null> {
    return Promise.resolve(err(ecadError('FILE_NOT_FOUND')));
  }

  #newInfo(input: { name: string; description?: string }): ProjectInfo {
    const time = this.#now().toISOString();
    this.#counter += 1;
    return {
      projectId: `00000000-0000-4000-8000-${String(this.#counter).padStart(12, '0')}`,
      name: input.name,
      description: input.description ?? '',
      createdAt: time,
      modifiedAt: time,
      createdWithAppVersion: this.#appVersion,
    };
  }

  #createSession(info: ProjectInfo, filePath: string | null, revision: number): InMemorySession {
    const session = new InMemorySession(
      this,
      `session-${String(this.sessions.length + 1)}`,
      info,
      filePath,
      revision,
    );
    this.sessions.push(session);
    return session;
  }

  /** @internal für Sitzungen */
  now(): Date {
    return this.#now();
  }
}

export class InMemorySession implements ProjectDocumentSession {
  #info: ProjectInfo;
  #filePath: string | null;
  #revision: number;
  #dirty = false;
  #closed = false;
  #docRevision = 0;
  /** Alle über `applyChanges` angenommenen ChangeSets (für Tests). */
  readonly applied: ChangeSet[] = [];
  /** Wie `revision_state`; die Prüfung auf freigegebene Revisionen leistet nur `@ecad/db`. */
  readonly states: States = new Map();

  constructor(
    private readonly store: InMemoryProjectStore,
    readonly sessionId: string,
    info: ProjectInfo,
    filePath: string | null,
    revision: number,
  ) {
    this.#info = info;
    this.#filePath = filePath;
    this.#revision = revision;
  }

  get closed(): boolean {
    return this.#closed;
  }

  getFilePath(): string | null {
    return this.#filePath;
  }

  getSchemaVersion(): number {
    return this.store.currentSchemaVersion;
  }

  /** Ohne Datei: Der Pfad ist nur eine Kennung; wer ihn liest, braucht den echten Store. */
  withWorkCopy<T>(read: (workCopyPath: string) => EcadAsyncResult<T>): EcadAsyncResult<T> {
    return this.#closed
      ? Promise.resolve(err(ecadError('NO_PROJECT_OPEN')))
      : read(`memory:${this.sessionId}`);
  }

  isDirty(): boolean {
    return this.#dirty;
  }

  putState(info: ArchivedStateInfo, packed: Uint8Array): EcadAsyncResult<null> {
    return Promise.resolve(
      this.#guard(() => {
        if (!this.states.has(info.checksum)) {
          this.states.set(info.checksum, { info, packed });
          this.#dirty = true;
        }
        return ok(null);
      }),
    );
  }

  /** Bilddaten wie `image_blob`, ohne Aufräumen beim Öffnen. */
  readonly images = new Map<string, ImageAsset>();

  putImages(images: readonly ImageAsset[]): EcadAsyncResult<null> {
    return Promise.resolve(
      this.#guard(() => {
        for (const image of images) this.images.set(image.ref.hash, image);
        return ok(null);
      }),
    );
  }

  getImages(hashes: readonly string[]): EcadAsyncResult<readonly ImageAsset[]> {
    return Promise.resolve(
      this.#guard(() => {
        const found = hashes.flatMap((h) => this.images.get(h) ?? []);
        return found.length === hashes.length
          ? ok(found)
          : err(ecadError('VALIDATION_FAILED', { reason: 'imageMissing' }));
      }),
    );
  }

  getState(checksum: string): EcadAsyncResult<{ info: ArchivedStateInfo; packed: Uint8Array }> {
    return Promise.resolve(
      this.#guard(() => {
        const state = this.states.get(checksum);
        return state === undefined
          ? err(ecadError('VALIDATION_FAILED', { reason: 'stateMissing' }))
          : ok(state);
      }),
    );
  }

  listStates(): EcadAsyncResult<readonly ArchivedStateInfo[]> {
    return Promise.resolve(this.#guard(() => ok([...this.states.values()].map((s) => s.info))));
  }

  getInfo(): EcadAsyncResult<ProjectInfo> {
    return Promise.resolve(this.#guard(() => ok(this.#info)));
  }

  updateInfo(patch: ProjectInfoPatch): EcadAsyncResult<ProjectInfo> {
    return Promise.resolve(
      this.#guard(() => {
        const name = patch.name?.trim() ?? this.#info.name;
        const description = patch.description ?? this.#info.description;
        if (
          name.length < 1 ||
          name.length > ProjectInfoLimits.nameMaxLength ||
          description.length > ProjectInfoLimits.descriptionMaxLength
        ) {
          return err(ecadError('VALIDATION_FAILED'));
        }
        this.#info = {
          ...this.#info,
          name,
          description,
          modifiedAt: this.store.now().toISOString(),
        };
        this.#dirty = true;
        return ok(this.#info);
      }),
    );
  }

  save(options?: SaveOptions): EcadAsyncResult<SaveReport> {
    return Promise.resolve(
      this.#guard(() =>
        this.#filePath === null
          ? err(ecadError('NO_FILE_PATH'))
          : this.#write(this.#filePath, options, true),
      ),
    );
  }

  saveAs(filePath: string, options?: SaveOptions): EcadAsyncResult<SaveReport> {
    const target = filePath.toLowerCase().endsWith('.ecad') ? filePath : `${filePath}.ecad`;
    return Promise.resolve(
      this.#guard(() => this.#write(target, options, target === this.#filePath)),
    );
  }

  getRevision(): number {
    return this.#docRevision;
  }

  loadDocument(): EcadAsyncResult<DocumentSnapshot> {
    return Promise.resolve(
      this.#guard(() =>
        ok(buildEmptySnapshot({ sessionId: this.sessionId, revision: this.#docRevision })),
      ),
    );
  }

  applyChanges(request: ApplyChangesRequest): EcadAsyncResult<ApplyChangesResult> {
    return Promise.resolve(
      this.#guard(() => {
        if (request.sessionId !== this.sessionId || request.baseRevision !== this.#docRevision) {
          return err(ecadError('REVISION_CONFLICT'));
        }
        this.applied.push(request.changeSet);
        this.#docRevision += 1;
        this.#dirty = true;
        return ok({ revision: this.#docRevision });
      }),
    );
  }

  close(): Promise<void> {
    this.#closed = true;
    return Promise.resolve();
  }

  #write(
    path: string,
    options: SaveOptions | undefined,
    checkExternal: boolean,
  ): EcadResult<SaveReport> {
    const failure = this.store.failNextSaveWith;
    if (failure !== null) {
      this.store.failNextSaveWith = null;
      return err(failure);
    }
    const existing = this.store.disk.get(path);
    if (
      checkExternal &&
      existing !== undefined &&
      existing.revision !== this.#revision &&
      options?.overwriteExternalChanges !== true
    ) {
      return err(ecadError('FILE_CHANGED_EXTERNALLY'));
    }
    this.store.disk.set(path, {
      info: { ...this.#info },
      schemaVersion: this.store.currentSchemaVersion,
      revision: (existing?.revision ?? 0) + (existing === undefined ? 0 : 1),
      states: new Map(this.states),
    });
    this.#revision = this.store.disk.get(path)?.revision ?? 0;
    this.#filePath = path;
    this.#dirty = false;
    return ok({ filePath: path, savedAt: this.store.now().toISOString(), backupPath: null });
  }

  #guard<T>(fn: () => EcadResult<T>): EcadResult<T> {
    return this.#closed ? err(ecadError('NO_PROJECT_OPEN')) : fn();
  }
}
