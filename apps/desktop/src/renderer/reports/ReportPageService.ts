import { approximateTextMetrics, resolveArticleUsages } from '@ecad/core';
import { createReportBuildContext } from '@ecad/reports';
import type {
  ConnectivityModel,
  DocumentState,
  EntityId,
  EntityKind,
  Language,
  ProjectInfo,
  ProjectPageNumbering,
  ProjectPageOrder,
  ReportPageLayout,
  ReportPageSet,
  StateChangedEvent,
  Unsubscribe,
} from '@ecad/core/contracts';
import { pageDecimalSeparator } from './reportPipeline';
import { reportBackend, type ReportBackend } from './reportBackend';

/** Sicht auf den DocumentAdapter, die der Aktualisierungsdienst braucht. */
export interface ReportPageSource {
  readonly subscribe: (listener: () => void) => Unsubscribe;
  readonly onStateDelta: (listener: (event: StateChangedEvent) => void) => Unsubscribe;
  readonly state: DocumentState | null;
  readonly connectivity: ConnectivityModel | null;
  /** Zählt Ersetzungen des Modells (Laden, Resync). */
  readonly generation: number;
}

export interface ReportPageContext {
  readonly projectInfo: ProjectInfo | null;
  readonly language: Language;
}

export interface ReportPageSnapshot {
  /** `null`: keine Definitionen, kein Projekt oder Berichtsfunktionen nicht verfügbar. */
  readonly set: ReportPageSet | null;
  /** Zustand, aus dem `set` berechnet wurde. */
  readonly state: DocumentState | null;
  /** Hochzähler je Berechnung (für Abhängigkeiten in der Oberfläche). */
  readonly revision: number;
}

export interface ReportPageServiceOptions {
  readonly source: ReportPageSource;
  readonly getContext: () => ReportPageContext;
  readonly backend?: ReportBackend;
  readonly debounceMs?: number;
  readonly setTimer?: (callback: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
  readonly onError?: (cause: unknown) => void;
}

export const ReportPagesDebounceMs = 150;

/** Entitätsarten, die jede Berechnung auslösen (Einstellungen, Definitionen, Vorlagen). */
const AlwaysKinds: readonly EntityKind[] = [
  'settings',
  'reportDefinition',
  'reportTemplate',
  // Seiten und Struktur bestimmen Blattnummern und Seitenkennungen aller Berichte.
  'page',
  'structureNode',
];

/**
 * Aktualisierungsdienst der Berichtsseiten (ADR 0036): hält den berechneten Seitensatz des Projekts, rechnet
 * nach Dokumentänderungen entprellt neu und nur, wenn eine Definition von den geänderten Entitätsarten
 * abhängt (`ReportKindDependencies`); die eigentliche Übernahme unveränderter Berichte erledigt
 * `buildReportPageSet` über `previous`/`changedKinds`. Framework-frei.
 */
export class ReportPageService {
  readonly #options: ReportPageServiceOptions;
  readonly #backend: ReportBackend;
  readonly #listeners = new Set<() => void>();
  #snapshot: ReportPageSnapshot = { set: null, state: null, revision: 0 };
  #pending = new Set<EntityKind>();
  #fullRebuild = true;
  #generation = -1;
  #timer: unknown = null;
  #disposers: Unsubscribe[] = [];

  constructor(options: ReportPageServiceOptions) {
    this.#options = options;
    this.#backend = options.backend ?? reportBackend;
  }

  start(): void {
    this.#disposers.push(
      this.#options.source.onStateDelta((event) => {
        if (event.origin === 'reset') this.#fullRebuild = true;
        for (const change of event.delta.changes) this.#pending.add(change.kind);
      }),
      this.#options.source.subscribe(() => {
        this.#schedule();
      }),
    );
    this.recompute();
  }

  dispose(): void {
    for (const off of this.#disposers.splice(0)) off();
    this.#cancel();
    this.#listeners.clear();
  }

  readonly subscribe = (listener: () => void): Unsubscribe => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): ReportPageSnapshot => this.#snapshot;

  /** Seitenreihenfolge samt Berichtsseiten oder `null` (keine Berichte). */
  get order(): ProjectPageOrder | null {
    return this.#snapshot.set?.order ?? null;
  }

  /** Blatt x von y einer Schaltplanseite (nach Seitenbaum-Kennung) oder `undefined`. */
  numberingOfPage(pageId: EntityId): ProjectPageNumbering | undefined {
    const order = this.order;
    if (order === null) return undefined;
    const entry = order.entries.find((e) => e.ref.type === 'page' && e.ref.pageId === pageId);
    return entry === undefined ? undefined : { index: entry.sheet, count: order.entries.length };
  }

  pagesOf(definitionId: EntityId): readonly ReportPageLayout[] {
    return this.#snapshot.set?.pages.get(definitionId) ?? [];
  }

  /** Sofort neu berechnen (Öffnen, Sprache/Projektname geändert). */
  recompute(forceFull = false): void {
    this.#cancel();
    const { source } = this.#options;
    const state = source.state;
    const backend = this.#backend;
    const build = backend.buildReportPageSet;
    const connectivity = source.connectivity;
    if (
      state === null ||
      connectivity === null ||
      build === null ||
      state.reportDefinitions.size === 0
    ) {
      this.#pending.clear();
      this.#fullRebuild = true;
      this.#generation = source.generation;
      if (this.#snapshot.set !== null || this.#snapshot.state !== state) {
        this.#set({ set: null, state, revision: this.#snapshot.revision + 1 });
      }
      return;
    }
    const full =
      forceFull ||
      this.#fullRebuild ||
      this.#generation !== source.generation ||
      this.#snapshot.set === null;
    const changedKinds = new Set(this.#pending);
    this.#pending.clear();
    const context = this.#options.getContext();
    try {
      const reportBuild = createReportBuildContext(state, connectivity);
      const projectInfo: ProjectInfo = context.projectInfo ?? emptyProjectInfo;
      const set = build(
        state,
        {
          build: {
            ...reportBuild,
            usages: resolveArticleUsages(state, {
              ...(state.settings.articles.activeVariant === ''
                ? {}
                : { variant: state.settings.articles.activeVariant }),
            }),
            projectInfo,
          },
          layout: { state, settings: state.settings.reports, metrics: approximateTextMetrics },
          language: context.language,
          decimalSeparator: pageDecimalSeparator(context.language),
        },
        full || this.#snapshot.set === null ? undefined : { set: this.#snapshot.set, changedKinds },
      );
      this.#fullRebuild = false;
      this.#generation = source.generation;
      this.#set({ set, state, revision: this.#snapshot.revision + 1 });
    } catch (cause) {
      this.#options.onError?.(cause);
      this.#fullRebuild = true;
      this.#set({ set: null, state, revision: this.#snapshot.revision + 1 });
    }
  }

  /** Hängt eine Definition von den bisher gesammelten Änderungen ab? Ohne Tabelle: ja. */
  #affected(state: DocumentState): boolean {
    const deps = this.#backend.dependencies;
    if (deps === null || this.#fullRebuild || this.#snapshot.set === null) return true;
    if (this.#pending.size === 0) return false;
    for (const kind of AlwaysKinds) if (this.#pending.has(kind)) return true;
    for (const definition of state.reportDefinitions.values()) {
      const kinds = deps[definition.reportKind];
      if (kinds === '*') return true;
      if (kinds.some((k) => this.#pending.has(k))) return true;
    }
    return false;
  }

  #schedule(): void {
    const { source } = this.#options;
    if (source.state === this.#snapshot.state) return;
    if (source.state === null || source.state.reportDefinitions.size === 0) {
      // Keine Berichte: nichts zu berechnen, nur Zustand nachführen.
      this.#cancel();
      this.recompute();
      return;
    }
    if (!this.#affected(source.state)) {
      // Nichts Betroffenes: Zustand nachführen, Seitensatz bleibt.
      this.#cancel();
      this.#pending.clear();
      this.#snapshot = { ...this.#snapshot, state: source.state };
      return;
    }
    this.#cancel();
    const set = this.#options.setTimer ?? ((cb: () => void, ms: number) => setTimeout(cb, ms));
    this.#timer = set(() => {
      this.#timer = null;
      this.recompute();
    }, this.#options.debounceMs ?? ReportPagesDebounceMs);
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

  #set(next: ReportPageSnapshot): void {
    this.#snapshot = next;
    for (const listener of [...this.#listeners]) listener();
  }
}

const emptyProjectInfo: ProjectInfo = {
  projectId: '',
  name: '',
  description: '',
  createdAt: '',
  modifiedAt: '',
  createdWithAppVersion: '',
};
