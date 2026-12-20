import { describe, expect, it } from 'vitest';
import type {
  Device,
  DocumentSnapshot,
  DocumentState,
  EntityId,
  Page,
  PageObject,
} from '../../src/index';
import {
  BuiltinIds,
  CrossReferencePerformanceBudget,
  computeCrossReferences,
  createCrossReferenceEngine,
  createDocumentEditor,
  createDocumentState,
  moveObjects,
} from '../../src/index';
import {
  buildEmptySnapshot,
  createSequentialIdGenerator,
  crossReferenceTestSymbols,
  testProjectSymbol,
} from '../../src/test-support/index';
import { bestMedianMs, def, must, nowMs } from '../helpers';

declare const console: { info(message: string): void };

/**
 * Leistungsmessung nach `CrossReferencePerformanceBudget`: 100 Seiten × 50 Symbole, 20 % Spulen mit je
 * 4 Kontakten (auf anderen Seiten), dazu je Seite 2 Unterbrechungsstellen. Zeiten: Median, bester von
 * mehreren Messreihen (Hilfsfunktion `bestMedianMs`).
 */
function perfDocument(): { snapshot: DocumentSnapshot; contacts: EntityId[]; symbols: EntityId[] } {
  const gen = createSequentialIdGenerator('xref-perf');
  const base = buildEmptySnapshot({ sessionId: 'xref-perf' });
  const coilSym = testProjectSymbol(crossReferenceTestSymbols.coil, gen());
  const noSym = testProjectSymbol(crossReferenceTestSymbols.contactNO, gen());
  const ncSym = testProjectSymbol(crossReferenceTestSymbols.contactNC, gen());
  const pages: Page[] = [];
  const devices: Device[] = [];
  const objects: PageObject[] = [];
  const contacts: EntityId[] = [];
  const symbols: EntityId[] = [];
  for (let p = 0; p < 100; p++) {
    pages.push({
      id: gen(),
      kind: 'schematic',
      functionNodeId: null,
      locationNodeId: null,
      number: p + 1,
      title: '',
      format: 'A3',
      orientation: 'landscape',
      templateId: BuiltinIds.defaultTitleBlockTemplate,
      gridSize: null,
      fieldValues: {},
    });
  }
  let z = 0;
  const symbol = (
    page: Page,
    symbolId: EntityId,
    deviceId: EntityId,
    role: 'main' | 'secondary',
    i: number,
  ): PageObject => ({
    id: gen(),
    pageId: page.id,
    layerId: BuiltinIds.layers.symbols,
    z: z++,
    kind: 'symbol',
    symbolId,
    deviceId,
    role,
    position: { x: 2_400 + (i % 10) * 3_600, y: 2_400 + Math.floor(i / 10) * 4_800 },
    rotation: 0,
    mirrored: false,
    connectionNames: {},
    textPlacements: {},
  });
  pages.forEach((page, p) => {
    for (let c = 0; c < 10; c++) {
      const d: Device = {
        id: gen(),
        functionNodeId: null,
        locationNodeId: null,
        productCode: `K${String(p * 10 + c + 1)}`,
        description: '',
        properties: {},
      };
      devices.push(d);
      const coil = symbol(page, coilSym.id, d.id, 'main', c);
      objects.push(coil);
      symbols.push(coil.id);
      for (let k = 0; k < 4; k++) {
        const target = def(pages[(p + k + 1) % pages.length]);
        const o = symbol(
          target,
          k % 2 === 0 ? noSym.id : ncSym.id,
          d.id,
          'secondary',
          10 + c * 4 + k,
        );
        objects.push(o);
        contacts.push(o.id);
        symbols.push(o.id);
      }
    }
    for (let x = 0; x < 2; x++) {
      objects.push({
        id: gen(),
        pageId: page.id,
        layerId: BuiltinIds.layers.connectors,
        z: z++,
        kind: 'continuation',
        position: { x: 40_000, y: 4_000 + x * 2_000 },
        name: `X${String((p + x) % 37)}`,
        direction: 'left',
        label: null,
      });
    }
  });
  const sort = <T extends { id: string }>(l: T[]): T[] => l.sort((a, b) => (a.id < b.id ? -1 : 1));
  return {
    snapshot: {
      ...base,
      pages: sort(pages),
      devices: sort(devices),
      pageObjects: sort(objects),
      projectSymbols: sort([coilSym, noSym, ncSym]),
    },
    contacts,
    symbols,
  };
}

/** Bester Median aus `rounds` Reihen zu je `runs` Messungen (gemessen wird nur der zurückgegebene Teil). */
function bestMedianOf(rounds: number, runs: number, measure: () => number, budget: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let r = 0; r < rounds && best > budget; r++) {
    const times: number[] = [];
    for (let i = 0; i < runs; i++) times.push(measure());
    times.sort((a, b) => a - b);
    best = Math.min(best, times[Math.floor(times.length / 2)] ?? 0);
  }
  return best;
}

describe('Leistung Querverweise (T3-5)', () => {
  const doc = perfDocument();
  const state: DocumentState = must(createDocumentState(doc.snapshot));

  it('vollständige Berechnung 100 Seiten × 50 Symbole ≤ fullComputeMs', () => {
    expect(doc.symbols).toHaveLength(5_000);
    const model = computeCrossReferences(state);
    expect(model.devices.size).toBe(1_000);
    const ms = bestMedianMs(5, () => computeCrossReferences(state), {
      budget: CrossReferencePerformanceBudget.fullComputeMs,
    });
    console.info(`[M4 T3] computeCrossReferences 5000 Symbole: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThanOrEqual(CrossReferencePerformanceBudget.fullComputeMs);
  });

  it('inkrementell: Kontakt verschieben (update + get) ≤ incrementalMs', () => {
    const editor = createDocumentEditor(state, {
      generateId: createSequentialIdGenerator('p'),
      now: () => 0,
    });
    const engine = createCrossReferenceEngine(state);
    const contact = def(doc.contacts[123]);
    let dx = 4_800;
    const ms = bestMedianOf(
      5,
      21,
      () => {
        const cs = must(editor.execute(moveObjects([contact], dx, 0)));
        dx = -dx;
        const t0 = nowMs();
        const u = engine.update(editor.getState(), cs);
        engine.get();
        const t = nowMs() - t0;
        expect(u.all).toBe(false);
        return t;
      },
      CrossReferencePerformanceBudget.incrementalMs,
    );
    console.info(`[M4 T3] Engine inkrementell (1 Kontakt): ${ms.toFixed(3)} ms`);
    expect(ms).toBeLessThanOrEqual(CrossReferencePerformanceBudget.incrementalMs);
  });

  it('50 Symbole verschieben: Zusatz durch die Engine ≤ 5 ms', () => {
    const editor = createDocumentEditor(state, {
      generateId: createSequentialIdGenerator('q'),
      now: () => 0,
    });
    const engine = createCrossReferenceEngine(state);
    const ids = doc.symbols.filter((_, i) => i % 100 === 7).slice(0, 50);
    expect(ids).toHaveLength(50);
    let dx = 4_800;
    let without = Number.POSITIVE_INFINITY;
    const extra = bestMedianOf(
      5,
      11,
      () => {
        const t0 = nowMs();
        const cs = must(editor.execute(moveObjects(ids, dx, 0)));
        const t1 = nowMs();
        engine.update(editor.getState(), cs);
        engine.get();
        dx = -dx;
        without = Math.min(without, t1 - t0);
        return nowMs() - t1;
      },
      5,
    );
    console.info(
      `[M4 T3] 50 Symbole verschieben: ohne Engine ${without.toFixed(2)} ms, Zusatz Engine ${extra.toFixed(2)} ms`,
    );
    expect(extra).toBeLessThanOrEqual(5);
  });
});
