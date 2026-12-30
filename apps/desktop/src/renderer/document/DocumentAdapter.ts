import {
  approximateTextMetrics,
  bindPageQueries,
  composeChangeSets,
  createConnectivityEngine,
  createCrossReferenceEngine,
  createDocumentEditor,
  createDocumentState,
  ecadError,
  err,
  latestRevision,
  type BoundPageQueries,
} from '@ecad/core';
import type {
  ChangeSet,
  Command,
  ConnectivityEngine,
  ConnectivityModel,
  CrossReferenceEngine,
  CrossReferenceModel,
  CrossReferenceUpdate,
  DocumentEditor,
  DocumentResetEvent,
  DocumentState,
  EcadDocumentApi,
  EcadError,
  EcadResult,
  RevisionProjectTexts,
  StateChangedEvent,
  Transaction,
  Unsubscribe,
} from '@ecad/core/contracts';
import { checkProjectInfoAllowed, guardEditor, type BlockedEdit } from './editGuard';

export interface DocumentAdapterOptions {
  /** M15: genutzt wird nur dieser Teil; die Makro-Werkstatt gibt eine Attrappe im Speicher (memoryDocumentApi.ts). */
  readonly api: Pick<
    EcadDocumentApi,
    'getSnapshot' | 'applyChanges' | 'onReset' | 'onFlushRequested' | 'flushCompleted'
  >;
  /** M15: zweites Dokument neben dem Projekt; bleibt für `activeDocumentAdapter` unsichtbar. */
  readonly secondary?: boolean;
  /** UUID-v4-Erzeuger für neue Entitäten. */
  readonly generateId?: () => string;
  /** Wird bei Fehlern des Abgleichs aufgerufen (vor dem Resync); die UI zeigt die Meldung. */
  readonly onError: (error: EcadError, kind: 'sync' | 'load') => void;
  readonly log?: (message: string, context?: Record<string, unknown>) => void;
  /** Uhr für das Zusammenfassen von Undo-Schritten. */
  readonly now?: () => number;
}

/** Querverweis-Update, das nach Abschluss einer Transaktion (ohne eigene Zustandsänderung) anfällt. */
export interface CrossReferenceFlushEvent {
  readonly state: DocumentState;
  readonly update: CrossReferenceUpdate;
}

interface QueueItem {
  readonly generation: number;
  readonly changeSet: ChangeSet;
}

let activeAdapter: DocumentAdapter | null = null;

/** M15: der Adapter dieses Fensters für die Hosts aus `App.tsx`, die nur `api` und `controller` bekommen. */
export function activeDocumentAdapter(): DocumentAdapter | null {
  return activeAdapter;
}

/**
 * Dokument-Adapter im Renderer (ADR 0013): hält Zustand, Editor (Undo/Redo) und Seitenabfragen,
 * schickt jedes abgeschlossene ChangeSet streng nacheinander an Main und lädt bei Abweichung neu.
 * Framework-frei; die Oberfläche hängt sich über `subscribe` an.
 */
export class DocumentAdapter {
  readonly #options: DocumentAdapterOptions;
  #editor: DocumentEditor | null = null;
  #queries: BoundPageQueries | null = null;
  /** Verbindungsmodell (M3), neben den Seitenabfragen gepflegt; Berechnung erst bei Abfrage. */
  #connectivity: ConnectivityEngine | null = null;
  /**
   * Querverweise (M4, ADR 0026): inkrementelle Engine neben der ConnectivityEngine. Während einer
   * Transaktion (Ziehen, Dialog mit mehreren Befehlen) werden die Teiländerungen gesammelt und erst beim
   * Abschluss (Commit/Rollback) in einem Schritt verarbeitet (docs/plans/M4.md, Risiko „Ruckeln“).
   */
  #crossReferences: CrossReferenceEngine | null = null;
  #crossReferencePending: ChangeSet | null = null;
  #crossReferenceLast: {
    readonly state: DocumentState;
    readonly update: CrossReferenceUpdate;
  } | null = null;
  readonly #crossReferenceListeners = new Set<(event: CrossReferenceFlushEvent) => void>();
  #sessionId: string | null = null;
  #revision = 0;
  /** M12: Stand außerhalb offener Transaktionen (Listen und Berichtsbaum hängen daran). */
  #settled: DocumentState | null = null;
  /** Netze zum Stand vor der laufenden Transaktion (gehören zu `#settled`). */
  #settledConnectivity: ConnectivityModel | null = null;
  /** Zählt Ersetzungen des Modells; verspätete Antworten/ChangeSets alter Generationen werden verworfen. */
  #generation = 0;
  #loadToken = 0;
  #queue: QueueItem[] = [];
  #sending = false;
  #idleWaiters: (() => void)[] = [];
  readonly #listeners = new Set<() => void>();
  readonly #deltaListeners = new Set<(event: StateChangedEvent) => void>();
  readonly #disposers: Unsubscribe[] = [];
  #editorDisposers: Unsubscribe[] = [];
  #beforeFlush: (() => void) | null = null;
  readonly #blockedListeners = new Set<(blocked: BlockedEdit) => void>();
  #projectTexts: () => RevisionProjectTexts | null = () => null;
  /** Folgeschritte der zuletzt an der Sperre gescheiterten Änderung. */
  #followUps: ((result: unknown) => void)[] = [];

  constructor(options: DocumentAdapterOptions) {
    this.#options = options;
  }

  /** Verbindet die Ereignisse aus Main und lädt ein bereits offenes Projekt. */
  start(): void {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- Anmeldung für `activeDocumentAdapter`
    if (this.#options.secondary !== true) activeAdapter = this;
    const api = this.#options.api;
    this.#disposers.push(
      api.onReset((event) => {
        void this.handleReset(event);
      }),
      api.onFlushRequested((event) => {
        void this.flush(event.requestId);
      }),
    );
    void this.load();
  }

  dispose(): void {
    if (activeAdapter === this) activeAdapter = null;
    for (const off of this.#disposers.splice(0)) off();
    this.#detach();
    this.#loadToken += 1;
  }

  /** Die UI verwirft damit offene Werkzeug-Transaktionen vor dem Flush. */
  setBeforeFlush(callback: (() => void) | null): void {
    this.#beforeFlush = callback;
  }

  get editor(): DocumentEditor | null {
    return this.#editor;
  }

  get queries(): BoundPageQueries | null {
    return this.#queries;
  }

  /** Netze des aktuellen Zustands (faul berechnet, inkrementell je Seite) oder `null` ohne Projekt. */
  get connectivity(): ConnectivityModel | null {
    return this.#connectivity?.get() ?? null;
  }

  /**
   * Querverweismodell des zuletzt verarbeiteten Zustands oder `null` ohne Projekt. Während einer offenen
   * Transaktion bleibt es auf dem Stand vor der Transaktion (Texte folgen beim Abschluss).
   */
  get crossReferences(): CrossReferenceModel | null {
    return this.#crossReferences?.get() ?? null;
  }

  /**
   * Querverweis-Update, das bei der Zustandsänderung zu `state` berechnet wurde. `null`, wenn für diesen
   * Zustand keins anfiel (z. B. Zwischenschritt einer Transaktion). Der Adapter verarbeitet jede
   * Zustandsänderung VOR den Abonnenten des Editors, die sich später anmelden (EditorController).
   */
  crossReferenceUpdateFor(state: DocumentState): CrossReferenceUpdate | null {
    const last = this.#crossReferenceLast;
    return last?.state === state ? last.update : null;
  }

  /** Meldet Querverweis-Updates, die beim Abschluss einer Transaktion ohne Zustandsänderung anfallen. */
  onCrossReferencesFlushed(listener: (event: CrossReferenceFlushEvent) => void): Unsubscribe {
    this.#crossReferenceListeners.add(listener);
    return () => {
      this.#crossReferenceListeners.delete(listener);
    };
  }

  get state(): DocumentState | null {
    return this.#editor?.getState() ?? null;
  }

  /**
   * Zustand ohne die Zwischenschritte einer offenen Transaktion (Ziehen): Während einer Transaktion bleibt er auf
   * dem Stand davor, danach ist er wieder `state` (M12, ADR 0076).
   */
  get settledState(): DocumentState | null {
    return this.#settled;
  }

  get generation(): number {
    return this.#generation;
  }

  /**
   * Sicht ohne die Zwischenschritte einer Transaktion für Ableitungen über das ganze Projekt (Berichtsseiten):
   * Abonnenten hören nur von neuem `settledState`; `connectivity` gehört immer zu diesem Stand.
   */
  get settledSource() {
    const settled = (): DocumentState | null => this.settledState;
    const connectivity = (): ConnectivityModel | null =>
      this.state === this.#settled ? this.connectivity : this.#settledConnectivity;
    const generation = (): number => this.generation;
    return {
      subscribe: (listener: () => void): Unsubscribe => {
        let seen = settled();
        return this.subscribe(() => {
          if (settled() === seen) return;
          seen = settled();
          listener();
        });
      },
      onStateDelta: (listener: (event: StateChangedEvent) => void): Unsubscribe =>
        this.onStateDelta(listener),
      get state(): DocumentState | null {
        return settled();
      },
      get connectivity(): ConnectivityModel | null {
        return connectivity();
      },
      get generation(): number {
        return generation();
      },
    };
  }

  get revision(): number {
    return this.#revision;
  }

  get sessionId(): string | null {
    return this.#sessionId;
  }

  /** Anzahl noch nicht bestätigter ChangeSets (inkl. des gerade gesendeten). */
  get pending(): number {
    return this.#queue.length + (this.#sending ? 1 : 0);
  }

  /** Meldet jede Zustandsänderung und jeden Modellwechsel. */
  readonly subscribe = (listener: () => void): Unsubscribe => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /**
   * Meldet jede Zustandsänderung mit Teiländerung und Ursprung (`reset` = alles neu), z. B. für den
   * Aktualisierungsdienst der Berichtsseiten (nur betroffene Entitätsarten neu rechnen).
   */
  onStateDelta(listener: (event: StateChangedEvent) => void): Unsubscribe {
    this.#deltaListeners.add(listener);
    return () => {
      this.#deltaListeners.delete(listener);
    };
  }

  /** Meldet Änderungen, die eine geprüfte oder freigegebene Revision abgelehnt hat (M10). */
  onBlocked(listener: (blocked: BlockedEdit) => void): Unsubscribe {
    this.#blockedListeners.add(listener);
    return () => {
      this.#blockedListeners.delete(listener);
    };
  }

  /** M10: aktuelle Projektangaben (liegen in Main); Rückgängig und Wiederholen vergleichen damit. */
  setProjectTexts(get: () => RevisionProjectTexts | null): void {
    this.#projectTexts = get;
  }

  /**
   * Unmittelbar nach einer abgelehnten Änderung: `followUp` läuft, falls sie nach dem Entsperren nachgeholt
   * wird, und bekommt deren Ergebnis (`ChangeSet`). Ohne vorherige Sperre ohne Wirkung.
   */
  afterUnblock(followUp: (result: unknown) => void): void {
    this.#followUps.push(followUp);
  }

  /**
   * Bearbeitungsschutz für Änderungen an Projektname und -beschreibung (liegen in Main, nicht im Editor).
   * `retry` holt sie nach dem Entsperren nach.
   */
  checkProjectInfoChange(retry: () => void): EcadResult<null> {
    const state = this.state;
    if (state === null) return err(ecadError('NO_PROJECT_OPEN'));
    const allowed = checkProjectInfoAllowed(state);
    const revision = latestRevision(state);
    if (!allowed.ok && revision !== null) {
      this.#block(this.#generation, {
        revision,
        retry: () => {
          retry();
          return { ok: true, value: null };
        },
      });
    }
    return allowed;
  }

  execute(command: Command): EcadResult<ChangeSet> {
    if (this.#editor === null) return err(ecadError('NO_PROJECT_OPEN'));
    return this.#editor.execute(command);
  }

  beginTransaction(labelKey: string): EcadResult<Transaction> {
    if (this.#editor === null) return err(ecadError('NO_PROJECT_OPEN'));
    // Vor dem ersten Zwischenschritt festhalten: danach kennt die Netz-Engine nur noch den neuen Stand.
    if (this.state === this.#settled) this.#settledConnectivity = this.connectivity;
    return this.#editor.beginTransaction(labelKey);
  }

  /** `document:reset` aus Main: Modell verwerfen, bei neuer Sitzung Schnappschuss holen. */
  async handleReset(event: DocumentResetEvent): Promise<void> {
    if (event === null) {
      this.#loadToken += 1;
      this.#clear();
      return;
    }
    // Ausstehende ChangeSets der alten Sitzung gelten nicht mehr.
    this.#queue = [];
    this.#generation += 1;
    this.#sessionId = null;
    await this.load();
  }

  /** Holt den Schnappschuss der Arbeitskopie und baut Zustand, Editor und Index neu auf (auch Resync). */
  async load(): Promise<boolean> {
    const token = (this.#loadToken += 1);
    const response = await this.#options.api.getSnapshot();
    if (token !== this.#loadToken) return false;
    if (!response.ok) {
      this.#clear();
      if (response.error.code !== 'NO_PROJECT_OPEN') this.#options.onError(response.error, 'load');
      return false;
    }
    const state = createDocumentState(response.value);
    if (!state.ok) {
      this.#clear();
      this.#options.onError(state.error, 'load');
      return false;
    }
    this.#attach(state.value, response.value.sessionId, response.value.revision);
    return true;
  }

  /**
   * Flush-Handshake: Werkzeuge verwerfen offene Transaktionen, ausstehende ChangeSets werden
   * übertragen, danach `document:flush-completed` mit der bestätigten Revision.
   */
  async flush(requestId: string): Promise<void> {
    try {
      this.#beforeFlush?.();
    } catch (cause) {
      this.#options.log?.('beforeFlush failed', { cause: String(cause) });
    }
    await this.whenIdle();
    await this.#options.api.flushCompleted({ requestId, revision: this.#revision });
  }

  /** Löst auf, sobald keine ChangeSets mehr ausstehen. */
  whenIdle(): Promise<void> {
    if (this.pending === 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.#idleWaiters.push(resolve);
    });
  }

  // -------------------------------------------------------------------------

  #block(generation: number, blocked: BlockedEdit): void {
    const followUps: ((result: unknown) => void)[] = [];
    this.#followUps = followUps;
    for (const listener of [...this.#blockedListeners]) {
      listener({
        revision: blocked.revision,
        // Nach einem Projektwechsel oder Neuladen gehört die Änderung nirgends mehr hin.
        retry: () => {
          if (generation !== this.#generation) return err(ecadError('NO_PROJECT_OPEN'));
          const result = blocked.retry();
          if (result.ok) for (const followUp of followUps.splice(0)) followUp(result.value);
          return result;
        },
      });
    }
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  #detach(): void {
    for (const off of this.#editorDisposers.splice(0)) off();
    this.#queries?.dispose();
    this.#queries = null;
    this.#connectivity = null;
    this.#crossReferences = null;
    this.#crossReferencePending = null;
    this.#crossReferenceLast = null;
    this.#editor = null;
    this.#settled = null;
    this.#settledConnectivity = null;
  }

  #clear(): void {
    this.#detach();
    this.#queue = [];
    this.#sessionId = null;
    this.#revision = 0;
    this.#generation += 1;
    this.#releaseIdle();
    this.#notify();
  }

  #attach(state: DocumentState, sessionId: string, revision: number): void {
    this.#detach();
    this.#queue = [];
    const generation = this.#generation + 1;
    const editor = guardEditor(
      createDocumentEditor(state, {
        generateId: this.#options.generateId ?? (() => crypto.randomUUID()),
        ...(this.#options.now === undefined ? {} : { now: this.#options.now }),
      }),
      (blocked) => {
        this.#block(generation, blocked);
      },
      () => this.#projectTexts(),
    );
    this.#editor = editor;
    this.#settled = state;
    this.#queries = bindPageQueries(editor, approximateTextMetrics);
    const connectivity = createConnectivityEngine(state);
    this.#connectivity = connectivity;
    const crossReferences = createCrossReferenceEngine(state);
    this.#crossReferences = crossReferences;
    this.#crossReferenceLast = { state, update: { all: true, changedObjectIds: new Set() } };
    this.#sessionId = sessionId;
    this.#revision = revision;
    this.#generation += 1;
    this.#editorDisposers.push(
      editor.onCommitted((event) => {
        if (event.origin === 'transaction') this.#flushCrossReferences(editor.getState(), true);
        this.#enqueue(event.changeSet);
        if (event.origin === 'transaction') {
          this.#settled = editor.getState();
          this.#notify();
        }
      }),
      editor.onStateChanged((event) => {
        if (event.origin !== 'transaction') this.#settled = event.state;
        connectivity.update(event.state, event.origin === 'reset' ? null : event.delta);
        this.#updateCrossReferences(event.state, event.delta, event.origin);
        for (const listener of [...this.#deltaListeners]) listener(event);
        this.#notify();
      }),
    );
    this.#releaseIdle();
    this.#notify();
  }

  #updateCrossReferences(state: DocumentState, delta: ChangeSet, origin: string): void {
    if (this.#crossReferences === null) return;
    if (origin === 'reset') {
      this.#crossReferencePending = null;
      this.#crossReferenceLast = { state, update: this.#crossReferences.update(state, null) };
      return;
    }
    const pending = this.#crossReferencePending;
    this.#crossReferencePending = pending === null ? delta : composeChangeSets(pending, delta);
    if (origin === 'transaction') {
      // Zwischenschritt: erst beim Commit (onCommitted) bzw. Rollback verarbeiten.
      this.#crossReferenceLast = null;
      return;
    }
    this.#flushCrossReferences(state, false);
  }

  /** Verarbeitet gesammelte Änderungen; `emit` = außerhalb einer Zustandsänderung (Commit). */
  #flushCrossReferences(state: DocumentState, emit: boolean): void {
    const engine = this.#crossReferences;
    const pending = this.#crossReferencePending;
    if (engine === null || pending === null) return;
    this.#crossReferencePending = null;
    const update = engine.update(state, pending);
    this.#crossReferenceLast = { state, update };
    if (!emit || (!update.all && update.changedObjectIds.size === 0)) return;
    for (const listener of [...this.#crossReferenceListeners]) listener({ state, update });
  }

  #enqueue(changeSet: ChangeSet): void {
    if (this.#sessionId === null) return;
    this.#queue.push({ generation: this.#generation, changeSet });
    void this.#pump();
  }

  async #pump(): Promise<void> {
    if (this.#sending) return;
    this.#sending = true;
    try {
      for (;;) {
        const item = this.#queue.shift();
        if (item === undefined) break;
        if (item.generation !== this.#generation || this.#sessionId === null) continue;
        const sessionId = this.#sessionId;
        let response: Awaited<ReturnType<EcadDocumentApi['applyChanges']>>;
        try {
          response = await this.#options.api.applyChanges({
            sessionId,
            baseRevision: this.#revision,
            changeSet: item.changeSet,
          });
        } catch {
          // Ausnahme (z. B. IPC-Bruch) wie ein abgelehntes Ergebnis behandeln.
          response = err(ecadError('INTERNAL', undefined, 'applyChanges threw'));
        }
        if (item.generation !== this.#generation) continue;
        if (response.ok) {
          this.#revision = response.value.revision;
          continue;
        }
        // Abweichung: Rest der Warteschlange verwerfen, melden, neu laden (Arbeitskopie ist die Wahrheit).
        this.#queue = [];
        this.#options.log?.('apply-changes failed', { code: response.error.code });
        this.#options.onError(response.error, 'sync');
        this.#sending = false;
        await this.load();
        return;
      }
    } finally {
      this.#sending = false;
      this.#releaseIdle();
    }
  }

  #releaseIdle(): void {
    if (this.pending !== 0) return;
    for (const resolve of this.#idleWaiters.splice(0)) resolve();
  }
}
