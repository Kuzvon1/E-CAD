import { describe, expect, it } from 'vitest';
import { createDocumentEditor } from '../src/editor/editor';
import { isPatched, patchExisting, PatchLimit, PatchThreshold } from '../src/model/patchedMap';
import { createDocumentState, createPage, moveObjects } from '../src/index';
import {
  buildEmptySnapshot,
  createSequentialIdGenerator,
  generatePerfObjects,
} from '../src/test-support';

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

describe('Editor: Sicht nur während der Transaktion', () => {
  it('liefert nach dem Abschluss und nach dem Verwerfen eine echte Tabelle', () => {
    const empty = createDocumentState(buildEmptySnapshot());
    if (!empty.ok) throw new Error(empty.error.code);
    const setup = createDocumentEditor(empty.value, {
      generateId: createSequentialIdGenerator('page'),
      now: () => 0,
    });
    expect(setup.execute(createPage({ title: 'A', kind: 'schematic' })).ok).toBe(true);
    const page = [...setup.getState().pages.values()][0];
    if (page === undefined) throw new Error('Seite');
    const created = generatePerfObjects(page.id, PatchThreshold, 1);
    expect(
      setup.execute({
        labelKey: 'commands.createObjects',
        prepare: () => ({
          ok: true,
          value: {
            changes: created.map((after) => ({
              kind: 'pageObject' as const,
              id: after.id,
              before: null,
              after,
            })),
          },
        }),
      }).ok,
    ).toBe(true);
    const state = { value: setup.getState() };
    const editor = createDocumentEditor(state.value, {
      generateId: createSequentialIdGenerator('patch'),
      now: () => 0,
    });
    const ids = [...state.value.pageObjects.keys()].slice(0, 3);
    const move = () => {
      const tx = editor.beginTransaction('commands.moveObjects');
      if (!tx.ok) throw new Error(tx.error.code);
      expect(tx.value.execute(moveObjects(ids, 100, 0)).ok).toBe(true);
      expect(tx.value.execute(moveObjects(ids, 100, 0)).ok).toBe(true);
      expect(isPatched(editor.getState().pageObjects)).toBe(true);
      return tx.value;
    };

    const first = move();
    const during = editor.getState();
    first.commit();
    const after = editor.getState();
    expect(isPatched(after.pageObjects)).toBe(false);
    expect([...after.pageObjects]).toEqual([...during.pageObjects]);
    expect(after.getPageObjectIds(page.id)).toEqual(during.getPageObjectIds(page.id));
    expect(after.revision).toBe(during.revision);

    move().rollback();
    expect(isPatched(editor.getState().pageObjects)).toBe(false);
    expect([...editor.getState().pageObjects]).toEqual([...after.pageObjects]);
  }, 30_000);
});
