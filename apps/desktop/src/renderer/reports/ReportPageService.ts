import { approximateTextMetrics, resolveArticleUsages } from '@ecad/core';
import { createReportBuildContext, extendBuildContext, lazyArticleUsages } from '@ecad/reports';
import type { Steps } from '@ecad/reports';
import type {
  ArticleUsageModel,
  ConnectivityModel,
  EntityChange,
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
  /** Hochzähler je Berechnung bzw. neuer Blattzählung (für Abhängigkeiten in der Oberfläche). */
  readonly revision: number;
}

export interface ReportPageServiceOptions {
  readonly source: ReportPageSource;
  readonly getContext: () => ReportPageContext;
  readonly backend?: ReportBackend;
  readonly debounceMs?: number;
  /** Ruhezeit, nach der im Hintergrund gerechnet wird, solange keine Berichtsansicht offen ist. */
  readonly idleDelayMs?: number;
  /** Wartet auf Leerlauf (Standard `requestIdleCallback`); Rückgabe: Abbrechen. */
  readonly requestIdle?: (callback: () => void) => () => void;
  readonly now?: () => number;
  readonly setTimer?: (callback: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
  readonly onError?: (cause: unknown) => void;
}

export const ReportPagesDebounceMs = 150;
export const ReportPagesIdleDelayMs = 2000;
/** Dauert eine Berechnung länger, wird auch bei offener Ansicht erst nach `SlowDebounceMs` Ruhe gerechnet. */
const SlowComputeMs = 100;
const SlowDebounceMs = 1000;
const IdleTimeoutMs = 5000;
/**
 * Rechenzeit je Stück (ADR 0076): danach gibt die Berechnung die Kontrolle ab. Ein Stück dauert höchstens
 * diese Zeit plus den längsten einzelnen Schritt.
 */
export const ReportPagesSliceMs = 6;

/** Laufende Berechnung in Stücken. */
interface Job {
  readonly steps: Steps<ReportPageSet>;
  readonly generation: number;
  /** Änderungen, die diese Berechnung abdeckt; nach einem Abbruch wieder offen. */
  readonly kinds: ReadonlySet<EntityKind>;
  readonly full: boolean;
  ms: number;
  timer: unknown;
}

/** Reine Zeichenobjekte: kein Bericht wertet sie aus. */
const GraphicObjectKinds: ReadonlySet<string> = new Set([
  'line',
  'polyline',
  'rectangle',
  'circle',
  'arc',
  'text',
  'dimension',
  'image',
]);

/** Entitätsarten, von denen die Artikelauflösung abhängt. */
const UsageKinds: ReadonlySet<EntityKind> = new Set<EntityKind>([
  'device',
  'terminalStrip',
  'stripEntry',
  'terminalBridge',
  'terminalType',
  'cable',
  'cableCore',
  'cableType',
  'article',
  'articleAssignment',
  'settings',
]);

function isGraphicOnly(change: EntityChange): boolean {
  if (change.kind !== 'pageObject') return false;
  return [change.before, change.after].every((o) => o === null || GraphicObjectKinds.has(o.kind));
}

function defaultRequestIdle(callback: () => void): () => void {
  if (typeof requestIdleCallback !== 'function') {
    callback();
    return () => undefined;
  }
  const handle = requestIdleCallback(callback, { timeout: IdleTimeoutMs });
  return () => {
    cancelIdleCallback(handle);
  };
}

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
 * nur neu, wenn eine Definition von den geänderten Entitätsarten abhängt (`ReportKindDependencies`); die
 * Übernahme unveränderter Berichte erledigt `buildReportPageSet` über `previous`/`changedKinds`.
 *
 * Solange eine Berichtsansicht offen ist (`setDemand`), wird entprellt gerechnet; sonst ist der Seitensatz
 * nur „veraltet“ und wird nach einer Ruhezeit im Leerlauf, beim Öffnen einer Ansicht oder auf Anforderung
 * (`ensureFresh`, Export) nachgerechnet. Die Blattzählung folgt Seiten- und Strukturänderungen sofort mit
 * den bisherigen Seitenzahlen der Berichte. Framework-frei.
 *
 * Im Hintergrund entsteht der Seitensatz in Stücken (ADR 0076): Eine Änderung, die ihn betrifft, bricht die
 * Berechnung ab; bis zum Ende bleibt das bisherige Ergebnis sichtbar. `ensureFresh` und `recompute` liefern
 * das fertige Ergebnis sofort und führen dafür eine laufende Berechnung am Stück zu Ende.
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
  #cancelIdle: (() => void) | null = null;
  /** Zuletzt gesehener Zustand (auch wenn noch nicht gerechnet). */
  #seen: DocumentState | null = null;
  #stale = false;
  #job: Job | null = null;
  readonly #demand = new Set<string>();
  #lastDurationMs = 0;
  #usages: ArticleUsageModel | null = null;
  #numbering: ProjectPageOrder | null = null;
  #sheets: ReadonlyMap<EntityId, number> | null = null;
  #disposers: Unsubscribe[] = [];

  constructor(options: ReportPageServiceOptions) {
    this.#options = options;
    this.#backend = options.backend ?? reportBackend;
  }

  start(): void {
    this.#disposers.push(
      this.#options.source.onStateDelta((event) => {
        if (event.origin === 'reset') {
          this.#fullRebuild = true;
          this.#usages = null;
        }
        for (const change of event.delta.changes) {
          if (UsageKinds.has(change.kind)) this.#usages = null;
          if (!isGraphicOnly(change)) this.#pending.add(change.kind);
        }
      }),
      this.#options.source.subscribe(() => {
        this.#schedule();
      }),
    );
    this.recompute();
  }

  dispose(): void {
    for (const off of this.#disposers.splice(0)) off();
    this.#abort();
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

  /** Der Seitensatz bildet noch nicht alle Änderungen ab. */
  get stale(): boolean {
    return this.#stale;
  }

  /**
   * Eine Berichtsansicht wurde geöffnet oder geschlossen; Öffnen rechnet einen veralteten Stand in Stücken
   * nach.
   */
  setDemand(key: string, active: boolean): void {
    if (!active) {
      this.#demand.delete(key);
      return;
    }
    this.#demand.add(key);
    if (this.#stale && this.#job === null) this.refresh();
  }

  /** Veralteten Seitensatz jetzt nachrechnen (Export, Berichtsfenster). Nicht während des Renderns. */
  ensureFresh(): ReportPageSnapshot {
    if (this.#stale) this.recompute();
    return this.#snapshot;
  }

  /** Seitenreihenfolge samt Berichtsseiten oder `null` (keine Berichte). */
  get order(): ProjectPageOrder | null {
    return this.#snapshot.set?.order ?? null;
  }

  /** Blatt x von y einer Schaltplanseite (nach Seitenbaum-Kennung) oder `undefined`. */
  numberingOfPage(pageId: EntityId): ProjectPageNumbering | undefined {
    const order = this.#numbering;
    if (order === null) return undefined;
    this.#sheets ??= sheetsOf(order);
    const sheet = this.#sheets.get(pageId);
    return sheet === undefined ? undefined : { index: sheet, count: order.entries.length };
  }

  pagesOf(definitionId: EntityId): readonly ReportPageLayout[] {
    return this.#snapshot.set?.pages.get(definitionId) ?? [];
  }

  /** Sofort und am Stück neu berechnen (Export, Sprache/Projektname geändert). */
  recompute(forceFull = false): void {
    this.#cancel();
    const { source } = this.#options;
    const running = this.#job;
    if (
      running !== null &&
      !forceFull &&
      running.generation === source.generation &&
      source.state === this.#seen
    ) {
      this.#clearJobTimer(running);
      this.#run(running, Number.POSITIVE_INFINITY);
      return;
    }
    this.#abort();
    const job = this.#begin(forceFull);
    if (job !== null) this.#run(job, Number.POSITIVE_INFINITY);
  }

  /** Neu berechnen in Stücken; das bisherige Ergebnis bleibt bis zum Ende bestehen. */
  refresh(forceFull = false): void {
    this.#cancel();
    this.#abort();
    const job = this.#begin(forceFull);
    if (job !== null) this.#run(job, ReportPagesSliceMs);
  }

  /** Neue Berechnung vorbereiten; `null`, wenn es nichts zu rechnen gibt. */
  #begin(forceFull: boolean): Job | null {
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
      this.#stale = false;
      this.#seen = state;
      this.#usages = null;
      this.#setNumbering(null);
      this.#generation = source.generation;
      if (this.#snapshot.set !== null || this.#snapshot.state !== state) {
        this.#set({ set: null, state, revision: this.#snapshot.revision + 1 });
      }
      return null;
    }
    const full =
      forceFull ||
      this.#fullRebuild ||
      this.#generation !== source.generation ||
      this.#snapshot.set === null;
    const changedKinds = new Set(this.#pending);
    this.#pending.clear();
    this.#fullRebuild = false;
    this.#stale = true;
    this.#seen = state;
    if (this.#generation !== source.generation) this.#usages = null;
    const context = this.#options.getContext();
    const previous =
      full || this.#snapshot.set === null ? undefined : { set: this.#snapshot.set, changedKinds };
    const buildSteps = backend.buildReportPageSetSteps;
    const usagesOf = (variant: string): ArticleUsageModel => {
      if (this.#usages?.variant === variant) return this.#usages;
      const resolved = resolveArticleUsages(state, variant === '' ? {} : { variant });
      // Nach einer Änderung darf ein alter Stand nicht zwischengespeichert bleiben.
      if (source.state === state) this.#usages = resolved;
      return resolved;
    };
    function* steps(): Steps<ReportPageSet> {
      if (state === null || connectivity === null || build === null) throw new Error('unreachable');
      const reportBuild = createReportBuildContext(state, connectivity);
      const variant = state.settings.articles.activeVariant;
      const usages = lazyArticleUsages(state, variant, () => usagesOf(variant));
      const projectInfo: ProjectInfo = context.projectInfo ?? emptyProjectInfo;
      const args = [
        state,
        {
          // M15: mit Sprungzielen für das PDF (ADR 0093).
          build: extendBuildContext(reportBuild, { usages, projectInfo, links: true }),
          layout: { state, settings: state.settings.reports, metrics: approximateTextMetrics },
          language: context.language,
          decimalSeparator: pageDecimalSeparator(context.language),
        },
        previous,
      ] as const;
      return buildSteps === undefined ? build(...args) : yield* buildSteps(...args);
    }
    const job: Job = {
      steps: steps(),
      generation: source.generation,
      kinds: changedKinds,
      full,
      ms: 0,
      timer: null,
    };
    this.#job = job;
    return job;
  }

  /** Stücke rechnen, bis `budgetMs` verbraucht sind; der Rest folgt in einem eigenen Task. */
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
      job.ms += now() - started;
      if (next.done !== true) {
        const set = this.#options.setTimer ?? ((cb: () => void, ms: number) => setTimeout(cb, ms));
        job.timer = set(() => {
          job.timer = null;
          if (this.#job === job) this.#run(job, ReportPagesSliceMs);
        }, 0);
        return;
      }
      this.#job = null;
      this.#stale = false;
      this.#generation = job.generation;
      this.#lastDurationMs = job.ms;
      this.#setNumbering(next.value.order);
      this.#set({ set: next.value, state: this.#seen, revision: this.#snapshot.revision + 1 });
    } catch (cause) {
      this.#job = null;
      this.#stale = false;
      this.#options.onError?.(cause);
      this.#fullRebuild = true;
      this.#usages = null;
      this.#setNumbering(null);
      this.#set({ set: null, state: this.#seen, revision: this.#snapshot.revision + 1 });
    }
  }

  /** Laufende Berechnung verwerfen; ihre Änderungen gelten wieder als offen. */
  #abort(): void {
    const job = this.#job;
    if (job === null) return;
    this.#job = null;
    this.#clearJobTimer(job);
    for (const kind of job.kinds) this.#pending.add(kind);
    if (job.full) this.#fullRebuild = true;
  }

  #clearJobTimer(job: Job): void {
    if (job.timer === null) return;
    this.#clearTimeout(job.timer);
    job.timer = null;
  }

  #clearTimeout(handle: unknown): void {
    const clear =
      this.#options.clearTimer ??
      ((h: unknown) => {
        clearTimeout(h as ReturnType<typeof setTimeout>);
      });
    clear(handle);
  }

  /** Hängt eine Definition von den bisher gesammelten Änderungen ab? Ohne Tabelle: ja. */
  #affected(state: DocumentState): boolean {
    const deps = this.#backend.dependencies;
    if (this.#fullRebuild || (this.#snapshot.set === null && this.#job === null)) return true;
    if (this.#pending.size === 0) return false;
    if (deps === null) return true;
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
    const state = source.state;
    if (state === this.#seen) return;
    this.#seen = state;
    if (state === null || state.reportDefinitions.size === 0) {
      // Keine Berichte: nichts zu berechnen, nur Zustand nachführen.
      this.#abort();
      this.recompute();
      return;
    }
    if (!this.#affected(state)) {
      // Nichts Betroffenes: Zustand nachführen, Seitensatz bleibt.
      this.#pending.clear();
      this.#snapshot = { ...this.#snapshot, state };
      return;
    }
    this.#abort();
    this.#stale = true;
    this.#renumber(state);
    this.#arm();
  }

  /** Neuberechnung einplanen: bald bei offener Ansicht oder neuem Modell, sonst im Leerlauf. */
  #arm(): void {
    this.#cancel();
    const debounce = this.#options.debounceMs ?? ReportPagesDebounceMs;
    const urgent =
      this.#fullRebuild ||
      this.#snapshot.set === null ||
      this.#generation !== this.#options.source.generation;
    const visible = this.#demand.size > 0;
    let delay = this.#options.idleDelayMs ?? ReportPagesIdleDelayMs;
    if (urgent) delay = debounce;
    else if (visible) delay = this.#lastDurationMs > SlowComputeMs ? SlowDebounceMs : debounce;
    const set = this.#options.setTimer ?? ((cb: () => void, ms: number) => setTimeout(cb, ms));
    this.#timer = set(() => {
      this.#timer = null;
      if (urgent || this.#demand.size > 0) {
        this.refresh();
        return;
      }
      const requestIdle = this.#options.requestIdle ?? defaultRequestIdle;
      this.#cancelIdle = requestIdle(() => {
        this.#cancelIdle = null;
        this.refresh();
      });
    }, delay);
  }

  /** Blattzählung nach Seiten-/Strukturänderungen sofort, mit den bisherigen Seitenzahlen der Berichte. */
  #renumber(state: DocumentState): void {
    const set = this.#snapshot.set;
    const build = this.#backend.buildProjectPageOrder;
    if (set === null || build === null) return;
    if (!this.#pending.has('page') && !this.#pending.has('structureNode')) return;
    const counts = new Map<EntityId, number>();
    for (const [id, pages] of set.pages) counts.set(id, pages.length);
    const order = build(state, counts);
    if (sameSheets(this.#numbering, order)) return;
    this.#setNumbering(order);
    this.#set({ ...this.#snapshot, revision: this.#snapshot.revision + 1 });
  }

  #setNumbering(order: ProjectPageOrder | null): void {
    this.#numbering = order;
    this.#sheets = null;
  }

  #cancel(): void {
    this.#cancelIdle?.();
    this.#cancelIdle = null;
    if (this.#timer === null) return;
    this.#clearTimeout(this.#timer);
    this.#timer = null;
  }

  #set(next: ReportPageSnapshot): void {
    this.#snapshot = next;
    for (const listener of [...this.#listeners]) listener();
  }
}

function sheetsOf(order: ProjectPageOrder): Map<EntityId, number> {
  const sheets = new Map<EntityId, number>();
  for (const e of order.entries) if (e.ref.type === 'page') sheets.set(e.ref.pageId, e.sheet);
  return sheets;
}

function sameSheets(a: ProjectPageOrder | null, b: ProjectPageOrder): boolean {
  if (a?.entries.length !== b.entries.length) return false;
  const old = sheetsOf(a);
  return b.entries.every((e) => e.ref.type !== 'page' || old.get(e.ref.pageId) === e.sheet);
}

const emptyProjectInfo: ProjectInfo = {
  projectId: '',
  name: '',
  description: '',
  createdAt: '',
  modifiedAt: '',
  createdWithAppVersion: '',
};
