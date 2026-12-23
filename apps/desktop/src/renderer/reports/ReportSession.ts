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
import { buildReportPreview, type ReportInput, type ReportPreview } from './reportPipeline';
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
}

export const ReportRecomputeDebounceMs = 150;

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
    this.#set({ ...this.#snapshot, open: false, preview: null, state: null });
  }

  dispose(): void {
    this.close();
    this.#listeners.clear();
  }

  setKind(kind: ReportKind): void {
    if (kind === this.#snapshot.kind) return;
    this.#snapshot = { ...this.#snapshot, kind, deviceIds: null };
    this.recompute();
  }

  setDeviceIds(deviceIds: readonly EntityId[] | null): void {
    this.#snapshot = { ...this.#snapshot, deviceIds };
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

  /** Sofort neu berechnen (Öffnen, Berichtswahl, Sprache/Projektname geändert). */
  recompute(): void {
    this.#cancel();
    if (!this.#snapshot.open) return;
    const input = this.input();
    let preview: ReportPreview | null = null;
    if (input !== null) {
      try {
        preview = buildReportPreview(input, {
          kind: this.#snapshot.kind,
          deviceIds: this.#snapshot.deviceIds,
          ...(this.#options.builders === undefined ? {} : { builders: this.#options.builders }),
        });
      } catch (cause) {
        this.#options.onError?.(cause);
      }
    }
    // Der bearbeitete Stand, nicht die Sprachsicht: daran erkennt `#schedule` Änderungen.
    this.#set({
      ...this.#snapshot,
      preview,
      state: input === null ? null : this.#options.source.state,
    });
  }

  #schedule(): void {
    if (!this.#snapshot.open) return;
    if (this.#options.source.state === this.#snapshot.state) return;
    this.#cancel();
    const set = this.#options.setTimer ?? ((cb: () => void, ms: number) => setTimeout(cb, ms));
    this.#timer = set(() => {
      this.#timer = null;
      this.recompute();
    }, this.#options.debounceMs ?? ReportRecomputeDebounceMs);
  }

  #cancel(): void {
    if (this.#timer === null) return;
    const clear =
      this.#options.clearTimer ??
      ((h: unknown) => {
        clearTimeout(h as ReturnType<typeof setTimeout>);
      });
    clear(this.#timer);
    this.#timer = null;
  }

  #set(next: ReportSessionSnapshot): void {
    this.#snapshot = next;
    for (const listener of [...this.#listeners]) listener();
  }
}
