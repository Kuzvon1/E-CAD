import { describe, expect, it } from 'vitest';
import type { Box } from '../src/index';
import { boxIntersects, createSpatialIndex } from '../src/index';
import { createRng } from '../src/test-support/index';
import { nowMs } from './helpers';

declare function setTimeout(callback: () => void, ms: number): unknown;

function randomBox(rng: ReturnType<typeof createRng>, span = 10_000, size = 800): Box {
  const x = rng.int(0, span);
  const y = rng.int(0, span);
  // einige Punkt- und Linienboxen (Breite 0), einige große
  const w = rng.bool(0.1) ? 0 : rng.bool(0.05) ? rng.int(0, span / 2) : rng.int(0, size);
  const h = rng.bool(0.1) ? 0 : rng.bool(0.05) ? rng.int(0, span / 2) : rng.int(0, size);
  return { minX: x, minY: y, maxX: x + w, maxY: y + h };
}

function bruteSearch(items: Map<number, Box>, q: Box): number[] {
  const out: number[] = [];
  for (const [k, b] of items) if (boxIntersects(b, q)) out.push(k);
  return out.sort((a, b) => a - b);
}

describe('R-Baum', () => {
  it('Property-Test: 20 000 zufällige Operationen stimmen mit Brute-Force überein', () => {
    for (const maxEntries of [4, 9, 16]) {
      const rng = createRng(1234 + maxEntries);
      const tree = createSpatialIndex<number>({ maxEntries });
      const truth = new Map<number, Box>();
      let nextKey = 0;
      for (let op = 0; op < 20_000; op++) {
        const r = rng.next();
        if (r < 0.35 || truth.size < 5) {
          const key = nextKey++;
          const box = randomBox(rng);
          tree.insert(key, box);
          truth.set(key, box);
        } else if (r < 0.55) {
          const key = rng.pick([...truth.keys()]);
          expect(tree.remove(key)).toBe(true);
          truth.delete(key);
        } else if (r < 0.7) {
          const key = rng.pick([...truth.keys()]);
          const box = randomBox(rng);
          tree.update(key, box);
          truth.set(key, box);
        } else if (r < 0.72) {
          expect(tree.remove(-1 - op)).toBe(false);
        } else {
          const q = randomBox(rng, 10_000, 3_000);
          expect(tree.search(q).sort((a, b) => a - b)).toEqual(bruteSearch(truth, q));
        }
        expect(tree.size).toBe(truth.size);
        if (op % 500 === 0) tree.checkInvariants();
      }
      tree.checkInvariants();
      // alles entfernen
      for (const key of [...truth.keys()]) tree.remove(key);
      expect(tree.size).toBe(0);
      expect(tree.search({ minX: -1e9, minY: -1e9, maxX: 1e9, maxY: 1e9 })).toEqual([]);
      tree.checkInvariants();
    }
  });

  it('load ersetzt den Inhalt, bleibt danach editierbar und stimmt mit Brute-Force überein', () => {
    const rng = createRng(7);
    const tree = createSpatialIndex<number>();
    tree.insert(999, { minX: 0, minY: 0, maxX: 1, maxY: 1 });
    const truth = new Map<number, Box>();
    const entries: { key: number; box: Box }[] = [];
    for (let i = 0; i < 3000; i++) {
      const box = randomBox(rng);
      entries.push({ key: i, box });
      truth.set(i, box);
    }
    tree.load(entries);
    tree.checkInvariants();
    expect(tree.size).toBe(3000);
    expect(tree.search({ minX: -5, minY: -5, maxX: 0.5, maxY: 0.5 }).includes(999)).toBe(false);
    for (let i = 0; i < 200; i++) {
      const q = randomBox(rng, 10_000, 2_000);
      expect(tree.search(q).sort((a, b) => a - b)).toEqual(bruteSearch(truth, q));
    }
    for (let i = 0; i < 1500; i++) {
      tree.remove(i);
      truth.delete(i);
    }
    tree.checkInvariants();
    for (let i = 5000; i < 5500; i++) {
      const box = randomBox(rng);
      tree.insert(i, box);
      truth.set(i, box);
    }
    tree.checkInvariants();
    const all = { minX: -1, minY: -1, maxX: 20_000, maxY: 20_000 };
    expect(tree.search(all).sort((a, b) => a - b)).toEqual(bruteSearch(truth, all));
    tree.load([]);
    expect(tree.size).toBe(0);
    tree.checkInvariants();
  });

  it('doppelter Schlüssel ersetzt den Eintrag, Berühren zählt als Treffer', () => {
    const tree = createSpatialIndex<string>();
    tree.insert('a', { minX: 0, minY: 0, maxX: 10, maxY: 10 });
    tree.insert('a', { minX: 100, minY: 100, maxX: 110, maxY: 110 });
    expect(tree.size).toBe(1);
    expect(tree.search({ minX: 0, minY: 0, maxX: 50, maxY: 50 })).toEqual([]);
    expect(tree.search({ minX: 110, minY: 110, maxX: 120, maxY: 120 })).toEqual(['a']);
    tree.load([
      { key: 'x', box: { minX: 0, minY: 0, maxX: 1, maxY: 1 } },
      { key: 'x', box: { minX: 5, minY: 5, maxX: 6, maxY: 6 } },
    ]);
    expect(tree.size).toBe(1);
    expect(tree.search({ minX: 0, minY: 0, maxX: 2, maxY: 2 })).toEqual([]);
    tree.clear();
    expect(tree.size).toBe(0);
  });

  it('Leistung: 10 000 Objekte laden und 1 000 Suchen', async ({ annotate }) => {
    const rng = createRng(99);
    const entries = Array.from({ length: 10_000 }, (_, i) => ({
      key: i,
      box: randomBox(rng, 42_000, 600),
    }));
    const queries = Array.from({ length: 1_000 }, () => randomBox(rng, 42_000, 2_000));
    const tree = createSpatialIndex<number>();
    // Aufwärmen (JIT), danach messen
    tree.load(entries);
    for (const q of queries.slice(0, 100)) tree.search(q);
    // Bester von mehreren Läufen (STATUS: Zeitmessungen in Unit-Tests); über dem Budget mit Pausen weiter.
    const best = async (budget: number, f: () => void): Promise<number> => {
      let ms = Number.POSITIVE_INFINITY;
      for (let i = 0; i < 40 && (i < 5 || ms >= budget); i++) {
        if (i >= 5) await new Promise<void>((resolve) => setTimeout(resolve, 250));
        const t0 = nowMs();
        f();
        ms = Math.min(ms, nowMs() - t0);
      }
      return ms;
    };
    const loadMs = await best(30, () => {
      tree.load(entries);
    });
    let found = 0;
    const searchMs = await best(20, () => {
      found = 0;
      for (const q of queries) found += tree.search(q).length;
    });
    await annotate(
      `R-Baum: load(10000) ${loadMs.toFixed(1)} ms, 1000 Suchen ${searchMs.toFixed(1)} ms (${String(found)} Treffer)`,
    );
    expect(loadMs).toBeLessThan(30);
    expect(searchMs).toBeLessThan(20);
  });
});
