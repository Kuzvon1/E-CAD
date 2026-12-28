import { computeConnectivity, createDocumentState } from '@ecad/core';
import type {
  ChangeSet,
  DocumentState,
  ReportDefinition,
  ReportKindDependencyMap,
  ReportPageSet,
  StateChangedEvent,
} from '@ecad/core/contracts';
import { buildGoldenArticleDocument } from '@ecad/core/test-support';
import { buildReportPageSetSteps } from '@ecad/reports';
import { describe, expect, it } from 'vitest';
import { reportBackend, type ReportBackend } from './reportBackend';
import {
  ReportPageService,
  ReportPagesIdleDelayMs,
  type ReportPageServiceOptions,
  type ReportPageSource,
} from './ReportPageService';

function goldenState(): DocumentState {
  const r = createDocumentState(buildGoldenArticleDocument());
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const definition: ReportDefinition = {
  id: 'def-1',
  reportKind: 'billOfMaterials',
  section: 'back',
  sortIndex: 10,
  title: '',
  templateId: null,
  filter: {},
  pageFormat: null,
  orientation: null,
  frameTemplateId: null,
  designationPrefix: '',
};

function withDefinitions(state: DocumentState): DocumentState {
  const map = new Map(state.reportDefinitions);
  map.set(definition.id, definition);
  return Object.assign(Object.create(Object.getPrototypeOf(state) as object), state, {
    reportDefinitions: map,
  }) as DocumentState;
}

function setup(
  dependencies: ReportKindDependencyMap | null,
  extra: Partial<ReportPageServiceOptions> = {},
) {
  let state: DocumentState | null = withDefinitions(goldenState());
  const listeners = new Set<() => void>();
  const deltaListeners = new Set<(e: StateChangedEvent) => void>();
  let generation = 1;
  const source: ReportPageSource = {
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    onStateDelta: (l) => {
      deltaListeners.add(l);
      return () => deltaListeners.delete(l);
    },
    get state() {
      return state;
    },
    get connectivity() {
      return state === null ? null : computeConnectivity(state);
    },
    get generation() {
      return generation;
    },
  };
  const calls: { previous: boolean; kinds: string[] }[] = [];
  const backend = {
    isAvailable: () => true,
    buildReportPageSet: (
      _s: DocumentState,
      _c: unknown,
      previous?: { changedKinds: Set<string> },
    ) => {
      calls.push({ previous: previous !== undefined, kinds: [...(previous?.changedKinds ?? [])] });
      const set: ReportPageSet = {
        pages: new Map([[definition.id, []]]),
        order: {
          entries: [
            { ref: { type: 'page', pageId: 'p1' }, sheet: 3, designation: '/1', title: '' },
          ],
        },
      };
      return set;
    },
    buildReportPages: null,
    buildProjectPageOrder: null,
    dependencies,
    buildBillOfMaterials: null,
    buildDeviceList: null,
    buildTableOfContents: null,
    buildCoverSheet: null,
  } as unknown as ReportBackend;
  const timers: { cb: () => void; ms: number; cleared: boolean }[] = [];
  const service = new ReportPageService({
    source,
    getContext: () => ({ projectInfo: null, language: 'de' }),
    backend,
    ...extra,
    setTimer: (cb, ms) => {
      const t = { cb, ms, cleared: false };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => {
      (h as { cleared: boolean }).cleared = true;
    },
  });
  const change = (kind: string, objectKind?: string): void => {
    state = state === null ? null : (Object.create(state) as DocumentState);
    const after = objectKind === undefined ? null : { kind: objectKind };
    const delta = {
      changes: [{ kind, id: 'x', before: null, after }],
    } as unknown as ChangeSet;
    for (const l of [...deltaListeners])
      l({ state, delta, origin: 'execute' } as unknown as StateChangedEvent);
    for (const l of [...listeners]) l();
  };
  const runTimers = (): void => {
    for (const t of timers.splice(0)) if (!t.cleared) t.cb();
  };
  const delays = (): number[] => timers.filter((t) => !t.cleared).map((t) => t.ms);
  return { service, change, runTimers, delays, calls, bump: () => (generation += 1) };
}

describe('ReportPageService', () => {
  it('berechnet beim Start und liefert Blattnummern der Schaltplanseiten', () => {
    const { service, calls } = setup(null);
    service.start();
    expect(calls).toHaveLength(1);
    expect(service.numberingOfPage('p1')).toEqual({ index: 3, count: 1 });
    expect(service.numberingOfPage('other')).toBeUndefined();
  });

  it('entprellt Änderungen und übergibt die geänderten Entitätsarten', () => {
    const { service, change, runTimers, calls } = setup(null);
    service.start();
    change('device');
    change('page');
    expect(calls).toHaveLength(1);
    runTimers();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.previous).toBe(true);
    expect([...(calls[1]?.kinds ?? [])].sort()).toEqual(['device', 'page']);
  });

  it('rechnet nicht neu, wenn keine Definition von der Änderung abhängt', () => {
    const deps = {
      billOfMaterials: ['articleAssignment'],
    } as unknown as ReportKindDependencyMap;
    const { service, change, runTimers, calls } = setup(deps);
    service.start();
    change('layer');
    runTimers();
    expect(calls).toHaveLength(1);
    change('articleAssignment');
    runTimers();
    expect(calls).toHaveLength(2);
  });

  it('Seitenänderungen lösen immer aus (Blattnummern)', () => {
    const deps = { billOfMaterials: [] } as unknown as ReportKindDependencyMap;
    const { service, change, runTimers, calls } = setup(deps);
    service.start();
    change('page');
    runTimers();
    expect(calls).toHaveLength(2);
  });

  it('neuer Modellstand (Generation) rechnet ohne previous', () => {
    const { service, bump, calls } = setup(null);
    service.start();
    bump();
    service.recompute();
    expect(calls[1]?.previous).toBe(false);
  });

  it('reine Zeichenobjekte (Text, Grafik) lösen keine Berechnung aus', () => {
    const { service, change, runTimers, delays, calls } = setup(null);
    service.start();
    change('pageObject', 'text');
    change('pageObject', 'rectangle');
    expect(delays()).toEqual([]);
    expect(service.stale).toBe(false);
    change('pageObject', 'symbol');
    runTimers();
    expect(calls).toHaveLength(2);
  });

  it('ohne offene Ansicht: nur veraltet, Berechnung erst im Leerlauf', () => {
    const idle: (() => void)[] = [];
    const { service, change, runTimers, delays, calls } = setup(null, {
      requestIdle: (cb) => {
        idle.push(cb);
        return () => undefined;
      },
    });
    service.start();
    change('device');
    expect(delays()).toEqual([ReportPagesIdleDelayMs]);
    expect(service.stale).toBe(true);
    runTimers();
    expect(calls).toHaveLength(1);
    idle[0]?.();
    expect(calls).toHaveLength(2);
    expect(service.stale).toBe(false);
  });

  it('Öffnen einer Ansicht und ensureFresh rechnen einen veralteten Stand sofort nach', () => {
    const { service, change, delays, calls } = setup(null);
    service.start();
    change('device');
    service.setDemand('tree', true);
    expect(calls).toHaveLength(2);
    expect(delays()).toEqual([]);
    change('device');
    expect(delays()).toEqual([150]);
    service.ensureFresh();
    expect(calls).toHaveLength(3);
    service.ensureFresh();
    expect(calls).toHaveLength(3);
    service.setDemand('tree', false);
    change('device');
    expect(delays()).toEqual([ReportPagesIdleDelayMs]);
  });
});

describe('Berechnung in Stücken (M12)', () => {
  /** Uhr, die bei jedem Ablesen 10 ms weiterläuft: jedes Stück endet nach wenigen Schritten. */
  const sliced = () => {
    let time = 0;
    const calls: number[] = [];
    const s = setup(null, {
      now: () => (time += 10),
      backend: {
        ...reportBackend,
        buildReportPageSetSteps: function* (...args) {
          calls.push(1);
          yield;
          yield;
          yield;
          return yield* buildReportPageSetSteps(...args);
        },
      },
    });
    const finish = (): void => {
      while (s.delays().length > 0) s.runTimers();
    };
    return { ...s, steps: calls, finish };
  };

  it('das bisherige Ergebnis bleibt bis zum Ende; eine neue Änderung bricht ab', () => {
    const s = sliced();
    s.service.start();
    const first = s.service.getSnapshot();
    expect(first.set).not.toBeNull();

    s.service.refresh();
    expect(s.service.getSnapshot()).toBe(first);
    expect(s.service.stale).toBe(true);
    expect(s.delays()).toEqual([0]);

    // Die neue Änderung verwirft die laufende Berechnung und plant entprellt neu.
    s.change('article');
    expect(s.delays()).not.toContain(0);
    expect(s.service.getSnapshot().set).toBe(first.set);
    s.service.ensureFresh();
    expect(s.steps).toHaveLength(3);
    expect(s.service.stale).toBe(false);
    expect(s.service.getSnapshot().set).not.toBe(first.set);
  });

  it('ensureFresh führt eine laufende Berechnung sofort zu Ende', () => {
    const s = sliced();
    s.service.start();
    s.service.refresh();
    s.service.ensureFresh();
    expect(s.service.stale).toBe(false);
    expect(s.steps).toHaveLength(2);
    expect(s.delays()).toEqual([]);
    s.finish();
    expect(s.steps).toHaveLength(2);
  });
});
