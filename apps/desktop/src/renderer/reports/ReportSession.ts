import type {
  ConnectivityModel,
  DocumentState,
  EntityId,
  Language,
  ProjectInfo,
  ProjectPageOrder,
  ReportKind,
  Unsubscribe,
} from '@ecad/core/contracts';
import type { Steps } from '@ecad/reports';
import { buildReportPreviewSteps, type ReportInput, type ReportPreview } from './reportPipeline';
import type { ReportModelBuilders } from './reportModels';

/** Sicht auf den DocumentAdapter, die das Berichtsfenster braucht. */
export interface ReportDocumentSource {
  readonly subscribe: (listener: () => void) => Unsubscribe;
  readonly state: DocumentState | null;
  readonly connectivity: ConnectivityModel | null;
}

export interface ReportContext {
  readonly projectInfo: ProjectInfo | null;
  readonly language: Language;
  readonly translate: (key: string) => string;
  /** M6: Seitenreihenfolge samt Berichtsseiten (Blattnummern, Inhaltsverzeichnis). */
  readonly pageOrder?: ProjectPageOrder | undefined;
  /** M10: Sicht in der gewählten Ausgabesprache; nur zum Anzeigen und Ausgeben. */
  readonly outputView?: ((input: ReportInput) => ReportInput) | undefined;
}

export interface ReportSessionSnapshot {
  readonly open: boolean;
  readonly kind: ReportKind;
  readonly deviceIds: readonly EntityId[] | null;
  /** `null`: geschlossen oder kein Projekt. */
  readonly preview: ReportPreview | null;
  /** Zustand, aus dem `preview` berechnet wurde. */
  readonly state: DocumentState | null;
}

export interface ReportSessionOptions {
  readonly source: ReportDocumentSource;
  readonly getContext: () => ReportContext;
  /** Entprellung der Neuberechnung nach Dokumentänderungen (ms). */
  readonly debounceMs?: number;
  readonly builders?: ReportModelBuilders;
  readonly setTimer?: (callback: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
  readonly onError?: (cause: unknown) => void;
  /** Ab so vielen Seitenobjekten wird in Stücken gerechnet, darunter sofort am Stück. */
  readonly largeDocument?: number;
  readonly now?: () => number;
}

export const ReportRecomputeDebounceMs = 150;
export const ReportLargeDocument = 5_000;
/** Rechenzeit je Stück (ADR 0076). */
const SliceMs = 12;

/** Laufende Berechnung in Stücken. */
interface Job {
  readonly steps: Steps<ReportPreview>;
  /** Bearbeiteter Stand, für den gerechnet wird. */
  readonly state: DocumentState;
  timer: unknown;
}

/**
 * Zustand des Berichtsfensters (framework-frei): berechnet beim Öffnen und – nur solange das Fenster offen
 * ist – entprellt nach jeder Dokumentänderung neu (ADR 0032: Berichte sind abgeleitete Ansichten).
 */
export class ReportSession {
  readonly #options: ReportSessionOptions;
  readonly #listeners = new Set<() => void>();
  #snapshot: ReportSessionSnapshot = {
    open: false,
    kind: 'terminalPlan',
    deviceIds: null,
    preview: null,
    state: null,
  };
  #unsubscribe: Unsubscribe | null = null;
  #timer: unknown = null;
  #job: Job | null = null;
  #waiting: (() => void)[] = [];

  constructor(options: ReportSessionOptions) {
    this.#options = options;
  }

  readonly subscribe = (listener: () => void): Unsubscribe => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): ReportSessionSnapshot => this.#snapshot;

  open(kind?: ReportKind): void {
    if (!this.#snapshot.open) {
      this.#unsubscribe = this.#options.source.subscribe(() => {
        this.#schedule();
      });
    }
    this.#snapshot = {
      ...this.#snapshot,
      open: true,
      kind: kind ?? this.#snapshot.kind,
      deviceIds:
        kind === undefined || kind === this.#snapshot.kind ? this.#snapshot.deviceIds : null,
    };
    this.recompute();
  }

  close(): void {
    if (!this.#snapshot.open) return;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#cancel();
    this.#abort();
    this.#set({ ...this.#snapshot, open: false, preview: null, state: null });
    this.#settle();
  }

  dispose(): void {
    this.close();
    this.#listeners.clear();
  }

  setKind(kind: ReportKind): void {
    if (kind === this.#snapshot.kind) return;
    this.#snapshot = { ...this.#snapshot, kind, deviceIds: null, preview: null };
    this.recompute();
  }

  setDeviceIds(deviceIds: readonly EntityId[] | null): void {
    this.#snapshot = { ...this.#snapshot, deviceIds, preview: null };
    this.recompute();
  }

  /** Eingaben der aktuellen Berechnung (Export nutzt dieselben Werte wie die Vorschau). */
  input(): ReportInput | null {
    const { source } = this.#options;
    const state = source.state;
    const connectivity = source.connectivity;
    if (state === null || connectivity === null) return null;
    const { outputView, ...context } = this.#options.getContext();
    const input: ReportInput = { state, connectivity, ...context };
    return outputView === undefined ? input : outputView(input);
  }

  /**
   * Neu berechnen (Öffnen, Berichtswahl, Sprache/Projektname geändert): bei kleinen Projekten sofort, sonst in
   * Stücken; bis zum Ende bleibt die bisherige Vorschau derselben Berichtswahl stehen.
   */
  recompute(): void {
    this.#cancel();
    this.#abort();
    if (!this.#snapshot.open) return;
    const input = this.input();
    // Der bearbeitete Stand, nicht die Sprachsicht: daran erkennt `#schedule` Änderungen.
    const state = this.#options.source.state;
    if (input === null || state === null) {
      this.#publish(null, null);
      return;
    }
    const job: Job = {
      steps: buildReportPreviewSteps(input, {
        kind: this.#snapshot.kind,
        deviceIds: this.#snapshot.deviceIds,
        ...(this.#options.builders === undefined ? {} : { builders: this.#options.builders }),
      }),
      state,
      timer: null,
    };
    this.#job = job;
    const large = state.pageObjects.size > (this.#options.largeDocument ?? ReportLargeDocument);
    if (large) this.#set({ ...this.#snapshot });
    this.#run(job, large ? SliceMs : Number.POSITIVE_INFINITY);
  }

  /**
   * Erfüllt, sobald die Vorschau den jetzigen Stand zeigt (für den Export). Eine noch ausstehende
   * Neuberechnung beginnt sofort.
   */
  ready(): Promise<void> {
    const { state } = this.#options.source;
    if (this.#job === null ? state !== this.#snapshot.state : state !== this.#job.state) {
      this.recompute();
    }
    if (this.#job === null) return Promise.resolve();
    return new Promise((resolve) => this.#waiting.push(resolve));
  }

  #run(job: Job, budgetMs: number): void {
    const now = this.#options.now ?? (() => performance.now());
    const started = now();
    try {
      let next = job.steps.next();
      while (
        next.done !== true &&
        (budgetMs === Number.POSITIVE_INFINITY ||
          (next.value !== 'pause' && now() - started < budgetMs))
      ) {
        next = job.steps.next();
      }
      if (next.done !== true) {
        job.timer = this.#setTimeout(() => {
          job.timer = null;
          if (this.#job === job) this.#run(job, SliceMs);
        }, 0);
        return;
      }
      this.#job = null;
      this.#publish(next.value, job.state);
    } catch (cause) {
      this.#job = null;
      this.#options.onError?.(cause);
      this.#publish(null, job.state);
    }
  }

  #publish(preview: ReportPreview | null, state: DocumentState | null): void {
    this.#set({ ...this.#snapshot, preview, state });
    this.#settle();
  }

  #settle(): void {
    for (const resolve of this.#waiting.splice(0)) resolve();
  }

  #abort(): void {
    const job = this.#job;
    this.#job = null;
    if (job !== null && job.timer !== null) this.#clearTimeout(job.timer);
  }

  #setTimeout(callback: () => void, ms: number): unknown {
    const set = this.#options.setTimer ?? ((cb: () => void, m: number) => setTimeout(cb, m));
    return set(callback, ms);
  }

  #clearTimeout(handle: unknown): void {
    const clear =
      this.#options.clearTimer ??
      ((h: unknown) => {
        clearTimeout(h as ReturnType<typeof setTimeout>);
      });
    clear(handle);
  }

  #schedule(): void {
    if (!this.#snapshot.open) return;
    const { state } = this.#options.source;
    if (state === (this.#job?.state ?? this.#snapshot.state)) return;
    this.#cancel();
    this.#abort();
    this.#timer = this.#setTimeout(() => {
      this.#timer = null;
      this.recompute();
    }, this.#options.debounceMs ?? ReportRecomputeDebounceMs);
  }

  #cancel(): void {
    if (this.#timer === null) return;
    this.#clearTimeout(this.#timer);
    this.#timer = null;
  }

  #set(next: ReportSessionSnapshot): void {
    this.#snapshot = next;
    for (const listener of [...this.#listeners]) listener();
  }
}
