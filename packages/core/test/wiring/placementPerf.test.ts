import { describe, expect, it } from 'vitest';
import type { DocumentSnapshot, PlacementPart, SymbolDefinition } from '../../src/index';
import {
  approximateTextMetrics,
  BuiltinIds,
  createConnectivityEngine,
  createDocumentState,
  createPageQueries,
  createPlacementWiringLookup,
  PlacementWiringBudget,
  planPlacementWiring,
} from '../../src/index';
import {
  buildEmptySnapshot,
  createRng,
  createSequentialIdGenerator,
  generatePerfSymbols,
  generatePerfWires,
} from '../../src/test-support/index';
import { must, nowMs } from '../helpers';
import { lib } from './placementHelpers';

declare const console: { info(message: string): void };

/** A6 (M13): Plan je Mausbewegung auf der Seite mit 2 000 Symbolen und 3 000 Leitungen. */
describe('Leistung: Einsetzplan', () => {
  it(`Median ≤ ${String(PlacementWiringBudget.planMs)} ms`, () => {
    const base = buildEmptySnapshot();
    const pageId = createSequentialIdGenerator('m13perf')();
    const symbols = generatePerfSymbols(pageId, 2_000, 7);
    // Jede zehnte Leitung gerade und senkrecht mit freien Enden: dort trifft das Einsetzen.
    const spots = createRng(3);
    const upright: { x: number; y: number }[] = [];
    const wireObjects = generatePerfWires(pageId, symbols.objects, 3_000, 7).map((w, i) => {
      if (i % 10 !== 0) return w;
      const x = 5_200 + 400 * spots.int(0, 80) + 200;
      const y = 5_200 + 400 * spots.int(0, 35);
      upright.push({ x, y: y + 800 });
      return {
        ...w,
        from: { type: 'free' as const, point: { x, y } },
        to: { type: 'free' as const, point: { x, y: y + 4_000 } },
        vertices: [],
      };
    });
    const snapshot: DocumentSnapshot = {
      ...base,
      pages: [
        {
          id: pageId,
          kind: 'schematic',
          functionNodeId: null,
          locationNodeId: null,
          number: 1,
          title: '',
          format: 'A3',
          orientation: 'landscape',
          templateId: BuiltinIds.defaultTitleBlockTemplate,
          gridSize: null,
          fieldValues: {},
        },
      ],
      pageObjects: [...symbols.objects, ...wireObjects],
      devices: [...symbols.devices],
      projectSymbols: [...symbols.projectSymbols],
    };
    const state = must(createDocumentState(snapshot));
    const queries = createPageQueries(state, approximateTextMetrics);
    const engine = createConnectivityEngine(state);
    const lookup = createPlacementWiringLookup(state, queries, () => engine.get());
    // Index und Netze einmal aufbauen (in der Oberfläche vorhanden).
    queries.objectIdsInBox(pageId, { minX: 0, minY: 0, maxX: 1, maxY: 1 });
    engine.get();
    const definitions: readonly SymbolDefinition[] = [lib('contactor.main.3p'), lib('contact.no')];
    const rng = createRng(1);
    const times: number[] = [];
    let found = 0;
    for (let i = 0; i < 200; i++) {
      const anchor = rng.pick(symbols.objects).position;
      const position = i % 2 === 0 ? rng.pick(upright) : { x: anchor.x, y: anchor.y + 2_000 };
      const definition = rng.pick(definitions);
      const part: PlacementPart = {
        kind: 'symbol',
        ref: 'preview',
        definition,
        placement: { position, rotation: 0, mirrored: false },
      };
      const start = nowMs();
      const plan = planPlacementWiring(lookup, {
        pageId,
        parts: [part],
        options: { insertIntoWires: true, autoConnect: true },
      });
      times.push(nowMs() - start);
      found += plan.insertions.length + plan.connections.length;
    }
    times.sort((a, b) => a - b);
    const median = times[100] ?? 0;
    console.info(
      `Plan: Median ${median.toFixed(2)} ms, 95 % ${(times[190] ?? 0).toFixed(2)} ms, max ${(times[199] ?? 0).toFixed(2)} ms, Treffer ${String(found)}`,
    );
    expect(median).toBeLessThanOrEqual(PlacementWiringBudget.planMs);
  });
});
