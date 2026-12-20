import { describe, expect, it } from 'vitest';
import type {
  Device,
  DocumentState,
  Page,
  PageObject,
  PotentialDefinition,
  WireObject,
} from '../../src/index';
import {
  applyChangeSet,
  BuiltinIds,
  computeConnectivity,
  ConnectivityPerformanceBudget,
  createConnectivityEngine,
  createDocumentState,
} from '../../src/index';
import {
  buildEmptySnapshot,
  createSequentialIdGenerator,
  generatePerfSymbols,
  generatePerfWires,
  testProjectSymbol,
  testSymbols,
} from '../../src/test-support/index';
import { bestMedianMs, bestMedianMsSpaced } from '../helpers';

declare const process: { env: Record<string, string | undefined> };
declare const console: { log(message: string): void };

const PAGES = 100;
const WIRES = 100;
const SYMBOLS = 50;

/** 100 Seiten × 50 Symbole × 100 Leitungen, dazu je Seite Potenzialverbinder L1/N und eine Unterbrechungsstelle. */
function benchState(): DocumentState {
  const gen = createSequentialIdGenerator('connectivity-bench');
  const coil = testProjectSymbol(testSymbols.coil, gen());
  const contact = testProjectSymbol(testSymbols.contactNO, gen());
  const pot = (name: string): PotentialDefinition => ({
    id: gen(),
    name,
    type: name === 'N' ? 'N' : 'L',
    voltage: '',
    description: '',
    defaultColor: null,
    defaultCrossSection: null,
  });
  const potentials = [pot('L1'), pot('N')];
  const pages: Page[] = [];
  const devices: Device[] = [];
  const objects: PageObject[] = [];
  for (let i = 0; i < PAGES; i++) {
    const page: Page = {
      id: gen(),
      kind: 'schematic',
      functionNodeId: null,
      locationNodeId: null,
      number: i + 1,
      title: '',
      format: 'A3',
      orientation: 'landscape',
      templateId: BuiltinIds.defaultTitleBlockTemplate,
      gridSize: null,
      fieldValues: {},
    };
    pages.push(page);
    const sym = generatePerfSymbols(page.id, SYMBOLS, 1000 + i);
    const symbolMap = new Map([
      [sym.projectSymbols[0]?.id, coil.id],
      [sym.projectSymbols[1]?.id, contact.id],
    ]);
    for (const d of sym.devices)
      devices.push({ ...d, productCode: `K${String(i)}0${d.productCode.slice(1)}` });
    const instances = sym.objects.map((o) => ({ ...o, symbolId: symbolMap.get(o.symbolId) ?? '' }));
    objects.push(...instances);
    const wires = generatePerfWires(page.id, instances, WIRES - 3, 2000 + i);
    objects.push(...wires);
    const connectorAt = (k: number, kind: 'L1' | 'N' | 'X'): PageObject => {
      const base = {
        id: gen(),
        pageId: page.id,
        layerId: BuiltinIds.layers.connectors,
        z: 9000 + k,
      };
      const position = { x: 1200 + k * 400, y: 1200 };
      return kind === 'X'
        ? {
            ...base,
            kind: 'continuation',
            position,
            name: `X${String(i % 10)}`,
            direction: 'down',
            label: null,
          }
        : {
            ...base,
            kind: 'potentialConnector',
            position,
            potentialId: (kind === 'L1' ? potentials[0] : potentials[1])?.id ?? '',
            direction: 'down',
            label: null,
          };
    };
    (['L1', 'N', 'X'] as const).forEach((kind, k) => {
      const c = connectorAt(k, kind);
      objects.push(c);
      const target = instances[k * 7];
      const w: WireObject = {
        id: gen(),
        pageId: page.id,
        layerId: BuiltinIds.layers.wires,
        z: 9100 + k,
        kind: 'wire',
        from: { type: 'connector', objectId: c.id },
        to: { type: 'connection', objectId: target?.id ?? '', connectionId: 'c1' },
        vertices: [{ x: 1300 + k * 400, y: 4100 }],
        routing: 'manual',
        attributes: { number: '', numberSource: 'none', crossSection: null, color: null },
        stroke: { color: null, width: null, lineType: null },
        label: null,
      };
      objects.push(w);
    });
  }
  const byId = <T extends { readonly id: string }>(xs: readonly T[]): T[] =>
    [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const r = createDocumentState({
    ...buildEmptySnapshot({ sessionId: 'bench' }),
    pages: byId(pages),
    pageObjects: byId(objects),
    devices: byId(devices),
    projectSymbols: byId([coil, contact]),
    potentials: byId(potentials),
  });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

describe('Verbindungsmodell – Benchmark (T3-6)', () => {
  it('vollständig ≤ fullComputeMs, inkrementell ≤ incrementalMs (Median)', async () => {
    const state = benchState();
    let wires = 0;
    for (const o of state.pageObjects.values()) if (o.kind === 'wire') wires++;
    expect(wires).toBe(PAGES * WIRES);
    expect(state.pages.size).toBe(PAGES);

    computeConnectivity(state); // Aufwärmen
    const full = bestMedianMs(
      7,
      () => {
        computeConnectivity(state);
      },
      { budget: ConnectivityPerformanceBudget.fullComputeMs },
    );

    // Inkrementell: eine Leitung einer Seite wechselt abwechselnd den Anschluss, danach `get()`.
    const engine = createConnectivityEngine(state);
    engine.get();
    const wire = [...state.pageObjects.values()].find(
      (o): o is WireObject => o.kind === 'wire' && o.to.type === 'connection',
    );
    if (wire?.to.type !== 'connection') throw new Error('keine Leitung');
    const toggled: WireObject = {
      ...wire,
      to: { ...wire.to, connectionId: wire.to.connectionId === 'c1' ? 'c2' : 'c1' },
    };
    const forward = {
      changes: [{ kind: 'pageObject' as const, id: wire.id, before: wire, after: toggled }],
    };
    const back = {
      changes: [{ kind: 'pageObject' as const, id: wire.id, before: toggled, after: wire }],
    };
    const toggledState = applyChangeSet(state, forward);
    if (!toggledState.ok) throw new Error(JSON.stringify(toggledState.error));
    let current = state;
    let flip = false;
    // gerade Zahl von Aufrufen je Reihe: jede Reihe endet wieder beim Ausgangszustand
    const incremental = await bestMedianMsSpaced(
      22,
      () => {
        flip = !flip;
        current = flip ? toggledState.value : state;
        engine.update(current, flip ? forward : back);
        engine.get();
      },
      { budget: ConnectivityPerformanceBudget.incrementalMs },
    );
    expect(JSON.stringify(engine.get().nets)).toBe(
      JSON.stringify(computeConnectivity(current).nets),
    );

    if (process.env['ECAD_BENCH_LOG'] !== undefined) {
      console.log(
        `Netzberechnung: vollständig ${full.toFixed(1)} ms, inkrementell ${incremental.toFixed(2)} ms`,
      );
    }
    expect(full).toBeLessThanOrEqual(ConnectivityPerformanceBudget.fullComputeMs);
    expect(incremental).toBeLessThanOrEqual(ConnectivityPerformanceBudget.incrementalMs);
  });
});
