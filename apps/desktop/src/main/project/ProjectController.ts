import { basename, resolve } from 'node:path';
import { collectImageRefs, diffSnapshots, ecadError, err, ok, templateImageRefs } from '@ecad/core';
import {
  ProjectJsonDocumentVersion,
  type ApplyChangesRequest,
  type ApplyChangesResult,
  type ArchivedStateInfo,
  type DocumentResetEvent,
  type DocumentSnapshot,
  type EcadAsyncResult,
  type EcadError,
  type EntityChange,
  type EcadResult,
  type ImageAsset,
  type Logger,
  type MigrationReport,
  type NewProjectRequest,
  type PackStateInput,
  type ProjectDocumentSession,
  type QualityWorkerTaskMap,
  type ProjectDocumentStore,
  type ProjectInfoPatch,
  type ProjectJsonContent,
  type ProjectSession,
  type ProjectState,
  type SaveOptions,
  type SaveReport,
} from '@ecad/core/contracts';
import { safeFileName } from '../fileNames';

export type UnsavedChoice = 'save' | 'discard' | 'cancel';

/** Native Dialoge, in Main von Electron bereitgestellt, in Tests ersetzt. */
export interface Dialogs {
  confirmUnsaved(projectName: string): Promise<UnsavedChoice>;
  confirmOverwriteExternal(fileName: string): Promise<boolean>;
  /** Absoluter Pfad oder `null` bei Abbruch. */
  pickOpenPath(): Promise<string | null>;
  /** Absoluter Pfad oder `null` bei Abbruch. */
  pickSavePath(suggestedFileName: string): Promise<string | null>;
  /** Projektvorlage (*.ecad) wählen, absoluter Pfad oder `null` bei Abbruch. */
  pickTemplatePath(): Promise<string | null>;
  showError(error: EcadError): Promise<void>;
}

export interface ProjectControllerDeps {
  readonly store: ProjectDocumentStore;
  readonly dialogs: Dialogs;
  readonly logger: Logger;
  /** Übersetzter Standardname für „Neu“ (`project.defaultName`). */
  readonly defaultProjectName: () => string;
  /** Wird nach jeder Zustandsänderung aufgerufen (Titel, Menü, Renderer-Event). */
  readonly onStateChanged: (state: ProjectState) => void;
  /**
   * Bittet den Renderer, offene Werkzeug-Transaktionen zu verwerfen und ausstehende Änderungen zu
   * übertragen (Flush-Handshake, ADR 0013). Löst nach Bestätigung oder Zeitüberschreitung auf.
   */
  readonly flush?: () => Promise<void>;
  /** Neue oder geschlossene Sitzung (`null`): Renderer lädt den Schnappschuss neu (`document:reset`). */
  readonly onSessionChanged?: (event: DocumentResetEvent) => void;
}

/** So viele Seitenobjekte schreibt der Import je Änderungssatz. */
export const ImportChunkObjects = 10_000;

/** Anlege-Änderungen der Seitenobjekte, Seite für Seite, damit Zusammengehöriges beisammen bleibt. */
function objectChunks(target: DocumentSnapshot): EntityChange[][] {
  const byPage = new Map<string, EntityChange[]>();
  for (const object of target.pageObjects) {
    let list = byPage.get(object.pageId);
    if (list === undefined) byPage.set(object.pageId, (list = []));
    list.push({ kind: 'pageObject', id: object.id, before: null, after: object });
  }
  const chunks: EntityChange[][] = [];
  let current: EntityChange[] = [];
  for (const list of byPage.values()) {
    if (current.length > 0 && current.length + list.length > ImportChunkObjects) {
      chunks.push(current);
      current = [];
    }
    for (const change of list) current.push(change);
  }
  chunks.push(current);
  return chunks;
}

const cancelled = (): EcadResult<never> => err(ecadError('CANCELLED'));

const toFileName = (name: string): string => `${safeFileName(name, 'project')}.ecad`;

/** Gleiche Datei? Unter Windows ohne Unterscheidung der Schreibweise. */
function samePath(a: string, b: string): boolean {
  const normal = (path: string) =>
    process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
  return normal(a) === normal(b);
}

/** Zum fehlenden Bild den Ort für die Meldung suchen: erste Seite, sonst erste Vorlage. */
async function locateMissingImage(
  session: ProjectDocumentSession,
  snapshot: DocumentSnapshot,
  failure: EcadResult<never>,
): Promise<EcadResult<never>> {
  const missing = new Set<string>();
  for (const { hash } of collectImageRefs(snapshot)) {
    if (!(await session.getImages([hash])).ok) missing.add(hash);
  }
  for (const object of snapshot.pageObjects) {
    if (object.kind !== 'image' || !missing.has(object.image.hash)) continue;
    const page = snapshot.pages.find((p) => p.id === object.pageId);
    if (page === undefined) continue;
    const label = page.title === '' ? String(page.number) : `${page.number} (${page.title})`;
    const params = { reason: 'imageMissingOnPage', page: label };
    return err(ecadError('VALIDATION_FAILED', params, 'image data is missing'));
  }
  const template = snapshot.titleBlockTemplates.find((t) =>
    templateImageRefs(t.definition).some((ref) => missing.has(ref.hash)),
  );
  if (template === undefined) return failure;
  const params = { reason: 'imageMissingInTemplate', template: template.name };
  return err(ecadError('VALIDATION_FAILED', params, 'image data is missing'));
}

/**
 * Steuert den Projektlebenszyklus gegen den `ProjectStore`-Contract (ADR 0003):
 * Neu/Öffnen/Speichern/Speichern unter/Schließen/Beenden inklusive Rückfragen.
 * Aktionen laufen strikt nacheinander (offene Dialoge blockieren Folgeaktionen).
 * Fehler werden hier einmalig protokolliert und per Dialog angezeigt (außer `CANCELLED`);
 * der Aufrufer bekommt zusätzlich das `Err`.
 */
export class ProjectController {
  readonly #deps: ProjectControllerDeps;
  #session: ProjectDocumentSession | null = null;
  #lastDirty = false;
  #lastMigration: MigrationReport | null = null;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(deps: ProjectControllerDeps) {
    this.#deps = deps;
  }

  getState(): Promise<EcadResult<ProjectState>> {
    return this.#buildState();
  }

  newProject(request?: NewProjectRequest): Promise<EcadResult<ProjectState>> {
    return this.#action(async () => {
      const guard = await this.#ensureSaved();
      if (!guard.ok) return guard;
      const created = await this.#deps.store.createNew({
        name: request?.name ?? this.#deps.defaultProjectName(),
      });
      if (!created.ok) return created;
      await this.#replaceSession(created.value, null);
      return this.#stateAndNotify();
    });
  }

  /** „Neu aus Vorlage“: Vorlagendatei per Dialog wählen, Inhalt übernehmen (ohne Dateipfad). */
  newFromTemplate(request?: NewProjectRequest): Promise<EcadResult<ProjectState>> {
    return this.#action(async () => {
      const guard = await this.#ensureSaved();
      if (!guard.ok) return guard;
      const path = await this.#deps.dialogs.pickTemplatePath();
      if (path === null) return cancelled();
      const created = await this.#deps.store.createFromTemplate(path, {
        name: request?.name ?? this.#deps.defaultProjectName(),
      });
      if (!created.ok) return created;
      await this.#replaceSession(created.value, null);
      return this.#stateAndNotify();
    });
  }

  /**
   * Gespeicherter Inhalt für den JSON-Export (ADR 0054): Flush wie beim Speichern, dann Schnappschuss.
   * Fehler zeigt der Renderer an.
   */
  exportContent(): Promise<EcadResult<ProjectJsonContent>> {
    return this.#enqueue(async () => {
      const session = this.#session;
      if (session === null) return err(ecadError('NO_PROJECT_OPEN'));
      await this.#flush();
      const info = await session.getInfo();
      if (!info.ok) return info;
      const snapshot = await session.loadDocument();
      if (!snapshot.ok) return snapshot;
      const { name, description } = info.value;
      const images = await session.getImages(
        collectImageRefs({
          pageObjects: snapshot.value.pageObjects,
          titleBlockTemplates: snapshot.value.titleBlockTemplates,
        }).map((r) => r.hash),
      );
      if (!images.ok) {
        return images.error.params?.['reason'] === 'imageMissing'
          ? locateMissingImage(session, snapshot.value, images)
          : images;
      }
      return ok({
        name,
        description,
        snapshot: { ...snapshot.value, sessionId: '', revision: 0 },
        ...(images.value.length === 0 ? {} : { images: images.value }),
      });
    });
  }

  /**
   * Stand des offenen Projekts ablegen (ADR 0060, 0076): Flush, der Worker liest die Arbeitskopie und packt,
   * ablegen. Währenddessen hält die Sitzung Änderungen an. Passt die Sitzung nicht (mehr) zu
   * `expectedRevision`, wird nichts abgelegt (`REVISION_CONFLICT`).
   * Fehler zeigt der Renderer an.
   */
  archiveState(
    expectedRevision: number,
    pack: (
      input: PackStateInput,
    ) => Promise<EcadResult<QualityWorkerTaskMap['packState']['output']>>,
  ): Promise<EcadResult<ArchivedStateInfo>> {
    return this.#enqueue(async () => {
      const session = this.#session;
      if (session === null) return err(ecadError('NO_PROJECT_OPEN'));
      await this.#flush();
      const stale = (): EcadResult<never> | null =>
        session === this.#session && session.getRevision() === expectedRevision
          ? null
          : err(ecadError('REVISION_CONFLICT', undefined, 'revision changed'));
      const before = stale();
      if (before !== null) return before;
      const packed = await session.withWorkCopy((workCopyPath) =>
        pack({ workCopyPath, documentVersion: ProjectJsonDocumentVersion }),
      );
      if (!packed.ok) return packed;
      // Während des Packens eingetroffene Änderungen stehen hinter dem Lesen an: erst abwarten, dann prüfen.
      const settled = await session.getInfo();
      if (!settled.ok) return settled;
      const late = stale();
      if (late !== null) return late;
      const stored: ArchivedStateInfo = {
        checksum: packed.value.checksum,
        documentVersion: ProjectJsonDocumentVersion,
        byteLength: packed.value.packed.byteLength,
        createdAt: new Date().toISOString(),
      };
      const put = await session.putState(stored, packed.value.packed, packed.value.imageHashes);
      if (!put.ok) return put;
      // Lag derselbe Stand schon in der Datei, gilt dessen Beschreibung.
      const all = await session.listStates();
      if (!all.ok) return all;
      await this.#stateAndNotify();
      return ok(all.value.find((s) => s.checksum === stored.checksum) ?? stored);
    });
  }

  getArchivedState(
    checksum: string,
  ): Promise<EcadResult<{ readonly info: ArchivedStateInfo; readonly packed: Uint8Array }>> {
    return this.#withSession((session) => session.getState(checksum));
  }

  listArchivedStates(): Promise<EcadResult<readonly ArchivedStateInfo[]>> {
    return this.#withSession((session) => session.listStates());
  }

  #withSession<T>(
    fn: (session: ProjectDocumentSession) => Promise<EcadResult<T>>,
  ): Promise<EcadResult<T>> {
    return this.#enqueue(async () => {
      const session = this.#session;
      return session === null ? err(ecadError('NO_PROJECT_OPEN')) : fn(session);
    });
  }

  /**
   * JSON-Import: Rückfrage wie bei „Öffnen“, Inhalt über `load`, dann als neues, ungespeichertes Projekt
   * (`diffSnapshots`, `applyChanges`). Scheitert etwas, bleibt das bisherige Projekt und das neue wird
   * geschlossen. Fehler zeigt der Renderer an.
   */
  importContent(load: () => Promise<EcadResult<ProjectJsonContent>>): Promise<EcadResult<null>> {
    return this.#enqueue(async () => {
      const guard = await this.#ensureSaved();
      if (!guard.ok) return guard;
      const content = await load();
      if (!content.ok) return content;
      const created = await this.#deps.store.createNew({
        name: content.value.name,
        description: content.value.description,
      });
      if (!created.ok) return created;
      const session = created.value;
      let adopted = false;
      try {
        // Daten zuerst: `applyChanges` lehnt Verweise ohne Daten ab (ADR 0094).
        const stored = await session.putImages(content.value.images ?? []);
        if (!stored.ok) return stored;
        const filled = await this.#fill(session, content.value.snapshot);
        if (!filled.ok) return filled;
        adopted = true;
        await this.#replaceSession(session, null);
        const state = await this.#stateAndNotify();
        return state.ok ? ok(null) : state;
      } finally {
        if (!adopted) await session.close();
      }
    });
  }

  async #fill(
    session: ProjectDocumentSession,
    target: DocumentSnapshot,
  ): Promise<EcadResult<true>> {
    const empty = await session.loadDocument();
    if (!empty.ok) return empty;
    // Erst alles außer den Seitenobjekten, dann diese in Stücken: ein großes Projekt überschritte sonst
    // `ChangeSetLimits.maxChanges` und ließe sich nicht wieder importieren.
    const rest = diffSnapshots(empty.value, { ...target, pageObjects: [] });
    if (!rest.ok) return rest;
    for (const changes of [rest.value.changes, ...objectChunks(target)]) {
      if (changes.length === 0) continue;
      const applied = await session.applyChanges({
        sessionId: session.sessionId,
        baseRevision: session.getRevision(),
        changeSet: { changes },
      });
      if (!applied.ok) return applied;
      // Fenster und Menü zwischen den Stücken bedienen.
      await new Promise((resolve) => setImmediate(resolve));
    }
    return ok(true);
  }

  /** Schnappschuss der Arbeitskopie für den Renderer (`document:get-snapshot`). */
  async getSnapshot(): Promise<EcadResult<DocumentSnapshot>> {
    const session = this.#session;
    if (session === null) return err(ecadError('NO_PROJECT_OPEN'));
    return session.loadDocument();
  }

  /**
   * ChangeSet des Renderers in die Arbeitskopie schreiben. Läuft bewusst nicht in der Aktionswarteschlange
   * (Dialoge dürfen Änderungen nicht blockieren); db serialisiert selbst. Fehler zeigt der Renderer an.
   */
  async applyChanges(request: ApplyChangesRequest): Promise<EcadResult<ApplyChangesResult>> {
    const session = this.#session;
    if (session === null) return err(ecadError('NO_PROJECT_OPEN'));
    if (request.sessionId !== session.sessionId) {
      return err(ecadError('REVISION_CONFLICT', undefined, 'session mismatch'));
    }
    const result = await session.applyChanges(request);
    if (result.ok && session === this.#session && session.isDirty() !== this.#lastDirty) {
      await this.#stateAndNotify();
    }
    return result;
  }

  /** Kennung der offenen Sitzung oder `null`; bindet Bilder an das Projekt, für das sie gelesen wurden. */
  getSessionId(): string | null {
    return this.#session?.sessionId ?? null;
  }

  /**
   * Bilddaten in die Arbeitskopie (M15, ADR 0094). Wie `applyChanges` nicht in der Warteschlange: Eine Aktion, die auf
   * den Flush wartet, darf das Ablegen nicht aufhalten. `sessionId`: nur, solange dieses Projekt offen ist.
   */
  async putImages(images: readonly ImageAsset[], sessionId?: string): Promise<EcadResult<null>> {
    const session = this.#session;
    if (session === null) return err(ecadError('NO_PROJECT_OPEN'));
    if (sessionId !== undefined && session.sessionId !== sessionId) {
      return err(ecadError('REVISION_CONFLICT', undefined, 'session mismatch'));
    }
    return session.putImages(images);
  }

  async getImages(hashes: readonly string[]): Promise<EcadResult<readonly ImageAsset[]>> {
    const session = this.#session;
    if (session === null) return err(ecadError('NO_PROJECT_OPEN'));
    return session.getImages(hashes);
  }

  /** Revision der aktuellen Sitzung oder `null` (für den Flush-Abgleich im Log). */
  getRevision(): number | null {
    return this.#session?.getRevision() ?? null;
  }

  open(): Promise<EcadResult<ProjectState>> {
    return this.#action(async () => {
      const guard = await this.#ensureSaved();
      if (!guard.ok) return guard;
      const path = await this.#deps.dialogs.pickOpenPath();
      if (path === null) return cancelled();
      return this.#openCore(path);
    });
  }

  /**
   * Öffnen aus Aufrufzeile, zweiter Instanz oder `open-file`: derselbe Weg wie „Öffnen“. Ist die Datei schon offen
   * (auch eben wiederhergestellt), bleibt sie, wie sie ist.
   */
  openPath(path: string): Promise<EcadResult<ProjectState>> {
    return this.#action(async () => {
      const current = this.#session?.getFilePath();
      if (typeof current === 'string' && samePath(current, path)) return this.#buildState();
      const guard = await this.#ensureSaved();
      if (!guard.ok) return guard;
      return this.#openCore(path);
    });
  }

  /** Verwaiste Arbeitskopie als Projekt übernehmen (ADR 0073). Den Fehler zeigt der Aufrufer. */
  recover(sessionId: string): Promise<EcadResult<ProjectState>> {
    return this.#enqueue(async () => {
      const guard = await this.#ensureSaved();
      if (!guard.ok) return guard;
      const recovered = await this.#deps.store.recover(sessionId);
      if (!recovered.ok) return recovered;
      await this.#replaceSession(recovered.value, null);
      return this.#stateAndNotify();
    });
  }

  async #openCore(path: string): Promise<EcadResult<ProjectState>> {
    const opened = await this.#deps.store.open(path);
    if (!opened.ok) return opened;
    await this.#replaceSession(opened.value.session, opened.value.migration);
    return this.#stateAndNotify();
  }

  save(): Promise<EcadResult<ProjectState>> {
    return this.#action(async () => {
      await this.#flush();
      const saved = await this.#saveCore();
      if (!saved.ok) return saved;
      return this.#stateAndNotify();
    });
  }

  saveAs(): Promise<EcadResult<ProjectState>> {
    return this.#action(async () => {
      await this.#flush();
      const saved = await this.#saveAsCore();
      if (!saved.ok) return saved;
      return this.#stateAndNotify();
    });
  }

  close(): Promise<EcadResult<ProjectState>> {
    return this.#action(async () => {
      const guard = await this.#ensureSaved();
      if (!guard.ok) return guard;
      await this.#replaceSession(null, null);
      return this.#stateAndNotify();
    });
  }

  updateInfo(patch: ProjectInfoPatch): Promise<EcadResult<ProjectState>> {
    return this.#action(async () => {
      const session = this.#session;
      if (session === null) return err(ecadError('NO_PROJECT_OPEN'));
      const updated = await session.updateInfo(patch);
      if (!updated.ok) return updated;
      return this.#stateAndNotify();
    });
  }

  /**
   * Beenden/Fenster schließen: fragt bei ungespeicherten Änderungen nach und schließt die Sitzung.
   * `true` = Beenden erlaubt, `false` = Anwender hat abgebrochen (oder Speichern schlug fehl).
   */
  async requestQuit(): Promise<boolean> {
    const result = await this.#action(async () => {
      const guard = await this.#ensureSaved();
      if (!guard.ok) return guard;
      await this.#replaceSession(null, null);
      return ok(true);
    });
    return result.ok;
  }

  // -------------------------------------------------------------------------

  /** Serialisiert Aktionen, fängt Ausnahmen und zeigt Fehler genau einmal an. */
  #action<T>(fn: () => Promise<EcadResult<T>>): Promise<EcadResult<T>> {
    return this.#enqueue(fn, async (error) => {
      await this.#report(error);
    });
  }

  /** Wie `#action`; ohne `report` zeigt der Aufrufer den Fehler selbst an. */
  #enqueue<T>(
    fn: () => Promise<EcadResult<T>>,
    report?: (error: EcadError) => Promise<void>,
  ): Promise<EcadResult<T>> {
    const run = async (): Promise<EcadResult<T>> => {
      let result: EcadResult<T>;
      try {
        result = await fn();
      } catch (cause) {
        this.#deps.logger.error('project action threw', { cause });
        result = err(ecadError('INTERNAL', undefined, 'unexpected exception'));
      }
      if (!result.ok && result.error.code !== 'CANCELLED') {
        await report?.(result.error);
      }
      return result;
    };
    const next = this.#queue.then(run);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async #report(error: EcadError): Promise<void> {
    this.#deps.logger.warn('project action failed', {
      code: error.code,
      params: error.params,
      detail: error.detail,
    });
    try {
      await this.#deps.dialogs.showError(error);
    } catch (cause) {
      this.#deps.logger.error('error dialog failed', { cause });
    }
  }

  /** `ok` = fortfahren erlaubt; `CANCELLED` oder Speicherfehler = abbrechen. */
  async #ensureSaved(): Promise<EcadResult<true>> {
    await this.#flush();
    const session = this.#session;
    if (!session?.isDirty()) return ok(true);
    const info = await session.getInfo();
    const name = info.ok ? info.value.name : '';
    const choice = await this.#deps.dialogs.confirmUnsaved(name);
    if (choice === 'cancel') return cancelled();
    if (choice === 'discard') return ok(true);
    const saved = await this.#saveCore();
    return saved.ok ? ok(true) : saved;
  }

  async #flush(): Promise<void> {
    if (this.#session === null || this.#deps.flush === undefined) return;
    try {
      await this.#deps.flush();
    } catch (cause) {
      this.#deps.logger.warn('flush failed', { cause });
    }
  }

  async #saveCore(): Promise<EcadResult<SaveReport>> {
    const session = this.#session;
    if (session === null) return err(ecadError('NO_PROJECT_OPEN'));
    if (session.getFilePath() === null) return this.#saveAsCore();
    return this.#withOverwritePrompt(session, (options) => session.save(options));
  }

  async #saveAsCore(): Promise<EcadResult<SaveReport>> {
    const session = this.#session;
    if (session === null) return err(ecadError('NO_PROJECT_OPEN'));
    const info = await session.getInfo();
    if (!info.ok) return info;
    const path = await this.#deps.dialogs.pickSavePath(toFileName(info.value.name));
    if (path === null) return cancelled();
    return this.#withOverwritePrompt(session, (options) => session.saveAs(path, options));
  }

  async #withOverwritePrompt(
    session: ProjectSession,
    attempt: (options?: SaveOptions) => EcadAsyncResult<SaveReport>,
  ): Promise<EcadResult<SaveReport>> {
    const first = await attempt();
    if (first.ok || first.error.code !== 'FILE_CHANGED_EXTERNALLY') return first;
    const filePath = session.getFilePath() ?? '';
    const overwrite = await this.#deps.dialogs.confirmOverwriteExternal(basename(filePath));
    if (!overwrite) return cancelled();
    return attempt({ overwriteExternalChanges: true });
  }

  /** Ersetzt die Sitzung erst nach erfolgreichem Anlegen/Öffnen der neuen (alte bleibt bei Fehler). */
  async #replaceSession(
    next: ProjectDocumentSession | null,
    migration: MigrationReport | null,
  ): Promise<void> {
    const previous = this.#session;
    this.#session = next;
    this.#lastMigration = migration;
    this.#lastDirty = false;
    this.#deps.onSessionChanged?.(
      next === null ? null : { sessionId: next.sessionId, revision: next.getRevision() },
    );
    if (previous !== null) {
      try {
        await previous.close();
      } catch (cause) {
        this.#deps.logger.error('closing previous session failed', { cause });
      }
    }
  }

  async #stateAndNotify(): Promise<EcadResult<ProjectState>> {
    const state = await this.#buildState();
    if (state.ok) {
      this.#lastDirty = state.value.status === 'open' && state.value.isDirty;
      this.#deps.onStateChanged(state.value);
    }
    return state;
  }

  async #buildState(): Promise<EcadResult<ProjectState>> {
    const session = this.#session;
    if (session === null) return ok({ status: 'none' });
    const info = await session.getInfo();
    if (!info.ok) return info;
    const filePath = session.getFilePath();
    return ok({
      status: 'open',
      info: info.value,
      filePath,
      fileName: filePath === null ? null : basename(filePath),
      isDirty: session.isDirty(),
      schemaVersion: session.getSchemaVersion(),
      lastMigration: this.#lastMigration,
    });
  }
}
