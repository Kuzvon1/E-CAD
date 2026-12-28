import { describe, expect, it } from 'vitest';
import { patchExisting, PatchLimit, PatchThreshold } from '../src/model/patchedMap';

interface Item {
  readonly n: number;
}

const base = new Map<number, Item>(Array.from({ length: PatchThreshold }, (_, i) => [i, { n: i }]));
const changes = (...entries: [number, Item | null][]) => new Map(entries);
const must = <T>(value: T | null): T => {
  if (value === null) throw new Error('kein Ergebnis');
  return value;
};

describe('patchExisting (M12: Ziehen bei großen Projekten)', () => {
  it('verhält sich wie eine Kopie mit ersetzten Werten', () => {
    const first = must(patchExisting(base, changes([3, { n: -3 }])));
    const second = must(patchExisting(first, changes([3, { n: -30 }], [5, { n: -5 }])));
    const copy = new Map(base).set(3, { n: -30 }).set(5, { n: -5 });

    expect(second).toBeInstanceOf(Map);
    expect(second.size).toBe(copy.size);
    expect([...second]).toEqual([...copy]);
    expect([...second.keys()]).toEqual([...copy.keys()]);
    expect([...second.values()]).toEqual([...copy.values()]);
    expect([...new Map(second)]).toEqual([...copy]);
    expect(second.get(3)).toEqual({ n: -30 });
    expect(second.has(5)).toBe(true);
    const seen: Item[] = [];
    second.forEach((value) => seen.push(value));
    expect(seen).toEqual([...copy.values()]);
    // Die früheren Stände bleiben unverändert.
    expect(first.get(3)).toEqual({ n: -3 });
    expect(first.get(5)).toEqual({ n: 5 });
    expect(base.get(3)).toEqual({ n: 3 });
    expect(() => (second as Map<number, Item>).set(1, { n: 1 })).toThrow();
  });

  it('lässt kopieren bei Einfügen, Löschen, kleiner Tabelle und zu vielen Ersetzungen', () => {
    expect(patchExisting(base, changes([3, null]))).toBeNull();
    expect(patchExisting(base, changes([-1, { n: 1 }]))).toBeNull();
    expect(patchExisting(new Map([[1, { n: 1 }]]), changes([1, { n: 2 }]))).toBeNull();
    const many = (from: number) =>
      new Map(Array.from({ length: PatchLimit }, (_, i) => [from + i, { n: -1 }]));
    const full = must(patchExisting(base, many(0)));
    expect(patchExisting(full, many(PatchLimit))).toBeNull();
  });
});
