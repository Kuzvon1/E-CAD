import {
  approximateTextMetrics,
  bindPageQueries,
  createConnectivityEngine,
  createDocumentEditor,
  createDocumentState,
  ecadError,
  err,
  type BoundPageQueries,
} from '@ecad/core';
import type {
  ChangeSet,
  Command,
  ConnectivityEngine,
  ConnectivityModel,
  DocumentEditor,
  DocumentResetEvent,
  DocumentState,
  EcadDocumentApi,
  EcadError,
  EcadResult,
  Transaction,
  Unsubscribe,
} from '@ecad/core/contracts';

export interface DocumentAdapterOptions {
  readonly api: EcadDocumentApi;
  /** UUID-v4-Erzeuger für neue Entitäten. */
  readonly generateId?: () => string;
  /** Wird bei Fehlern des Abgleichs aufgerufen (vor dem Resync); die UI zeigt die Meldung. */
  readonly onError: (error: EcadError, kind: 'sync' | 'load') => void;
  readonly log?: (message: string, context?: Record<string, unknown>) => void;
  /** Uhr für das Zusammenfassen von Undo-Schritten. */
  readonly now?: () => number;
}

interface QueueItem {
  readonly generation: number;
  readonly changeSet: ChangeSet;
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
  #sessionId: string | null = null;
  #revision = 0;
  /** Zählt Ersetzungen des Modells; verspätete Antworten/ChangeSets alter Generationen werden verworfen. */
  #generation = 0;
  #loadToken = 0;
  #queue: QueueItem[] = [];
  #sending = false;
  #idleWaiters: (() => void)[] = [];
  readonly #listeners = new Set<() => void>();
  readonly #disposers: Unsubscribe[] = [];
  #editorDisposers: Unsubscribe[] = [];
  #beforeFlush: (() => void) | null = null;

  constructor(options: DocumentAdapterOptions) {
    this.#options = options;
  }

  /** Verbindet die Ereignisse aus Main und lädt ein bereits offenes Projekt. */
  start(): void {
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

  get state(): DocumentState | null {
    return this.#editor?.getState() ?? null;
  }

  get generation(): number {
    return this.#generation;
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

  execute(command: Command): EcadResult<ChangeSet> {
    if (this.#editor === null) return err(ecadError('NO_PROJECT_OPEN'));
    return this.#editor.execute(command);
  }

  beginTransaction(labelKey: string): EcadResult<Transaction> {
    if (this.#editor === null) return err(ecadError('NO_PROJECT_OPEN'));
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

  #notify(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  #detach(): void {
    for (const off of this.#editorDisposers.splice(0)) off();
    this.#queries?.dispose();
    this.#queries = null;
    this.#connectivity = null;
    this.#editor = null;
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
    const editor = createDocumentEditor(state, {
      generateId: this.#options.generateId ?? (() => crypto.randomUUID()),
      ...(this.#options.now === undefined ? {} : { now: this.#options.now }),
    });
    this.#editor = editor;
    this.#queries = bindPageQueries(editor, approximateTextMetrics);
    const connectivity = createConnectivityEngine(state);
    this.#connectivity = connectivity;
    this.#sessionId = sessionId;
    this.#revision = revision;
    this.#generation += 1;
    this.#editorDisposers.push(
      editor.onCommitted((event) => {
        this.#enqueue(event.changeSet);
      }),
      editor.onStateChanged((event) => {
        connectivity.update(event.state, event.origin === 'reset' ? null : event.delta);
        this.#notify();
      }),
    );
    this.#releaseIdle();
    this.#notify();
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
