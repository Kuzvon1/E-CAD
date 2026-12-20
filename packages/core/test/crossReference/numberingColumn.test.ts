import { describe, expect, it } from 'vitest';
import type { FrameZone } from '../../src/index';
import {
  computePageFrameLayout,
  computePagePaths,
  createDocumentState,
  getPathAt,
} from '../../src/index';
import { buildGoldenCrossReferenceDocument, createRng } from '../../src/test-support/index';
import { def, must } from '../helpers';

/** Regel von `zoneLabel` vor M4 (commands/numbering.ts), als Referenz für den Platzhalter `{column}`. */
function zoneLabelM3(zones: readonly FrameZone[], v: number): string {
  const first = zones[0];
  if (first === undefined) return '';
  if (v < first.start) return first.label;
  for (const z of zones) if (v < z.end) return z.label;
  return zones[zones.length - 1]?.label ?? '';
}

describe('Leitungsnummer {column} über getPathAt (T3)', () => {
  it('getPathAt liefert dieselbe Spalte wie die M3-Regel (8 und 10 Pfade, Grenzen, außerhalb)', () => {
    const state = must(createDocumentState(buildGoldenCrossReferenceDocument()));
    const rng = createRng(4711);
    let checked = 0;
    for (const page of state.pages.values()) {
      const frame = def(computePageFrameLayout(state, page.id));
      const zones = def(frame.zones).columns;
      const layout = computePagePaths(state, page.id);
      const probes = [
        -1_000,
        0,
        50_000,
        ...zones.flatMap((z) => [z.start, z.end - 1, z.end, z.center]),
      ];
      for (let i = 0; i < 200; i++) probes.push(rng.int(-2_000, 44_000));
      for (const x of probes) {
        expect(getPathAt(layout, x)?.label ?? '').toBe(zoneLabelM3(zones, x));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(800);
  });
});
