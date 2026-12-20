import { describe, expect, it } from 'vitest';
import type { DocumentSnapshot, SymbolInstanceObject } from '../src/index';
import { BuiltinIds, createDocumentState, moveObjects } from '../src/index';
import {
  buildEmptySnapshot,
  createSequentialIdGenerator,
  generatePerfObjects,
  generatePerfSymbols,
  generatePerfWires,
} from '../src/test-support/index';
import { bestOfMs, must, nowMs } from './helpers';

declare const console: { info(message: string): void };

/**
 * Messung (Plan M3, Risiko „viele auto-Leitungen beim Verschieben großer Auswahlen“): Seite mit
 * 10 000 Objekten, 2 000 Symbolen und 3 000 Leitungen; Verschieben von 50 Symbolen mit allen
 * angehängten Leitungen (auto → neu routen) als ein Command.
 */
function perfSnapshot(seed: number): {
  snapshot: DocumentSnapshot;
  symbols: SymbolInstanceObject[];
} {
  const base = buildEmptySnapshot();
  const pageId = createSequentialIdGenerator(`m3perf-page-${String(seed)}`)();
  const objects = generatePerfObjects(pageId, 10_000, seed);
  const sym = generatePerfSymbols(pageId, 2000, seed);
  const wires = generatePerfWires(pageId, sym.objects, 3000, seed);
  return {
    symbols: [...sym.objects],
    snapshot: {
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
      pageObjects: [...objects, ...sym.objects, ...wires],
      devices: [...sym.devices],
      projectSymbols: [...sym.projectSymbols],
    },
  };
}

describe('Leistung: Leitungen mitführen', () => {
  it('50 Symbole mit angehängten auto-Leitungen verschieben (prepare) < 2 s', () => {
    const { snapshot, symbols } = perfSnapshot(31);
    const state = must(createDocumentState(snapshot));
    const ids = symbols.slice(0, 50).map((s) => s.id);
    const attached = new Set(ids.flatMap((id) => state.getAttachedWireIds(id)));
    const cmd = moveObjects(ids, 400, 400);
    const ctx = { state, generateId: createSequentialIdGenerator('m3perf') };
    const tCold = nowMs();
    must(cmd.prepare(ctx)); // erster Lauf: füllt den Linienzug-Zwischenspeicher des Zustands
    const cold = nowMs() - tCold;
    const cs = must(cmd.prepare(ctx));
    const dt = bestOfMs(3, () => must(cmd.prepare(ctx)), 1999);
    console.info(
      `Verschieben: ${String(ids.length)} Symbole, ${String(attached.size)} Leitungen, kalt ${cold.toFixed(1)} ms, warm ${dt.toFixed(1)} ms`,
    );
    expect(cs.changes.length).toBeGreaterThanOrEqual(ids.length);
    expect(cold).toBeLessThan(4000);
    expect(dt).toBeLessThan(2000);
  });
});
