import { PageTabLimits, type EntityId, type PageTabs } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { EmptyPageTabs, reducePageTabs as reduce } from './pageTabs';

const id = (n: number): EntityId => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pages = (state: PageTabs): EntityId[] => state.tabs.map((tab) => tab.pageId);
const camera = { center: { x: 1, y: 2 }, scale: 3 };

/** Reiter für die Seiten in dieser Folge; der letzte ist aktiv. */
const opened = (...numbers: number[]): PageTabs =>
  numbers.reduce(
    (state, n) => reduce(state, { type: 'open', pageId: id(n), where: 'new' }),
    EmptyPageTabs,
  );

describe('reducePageTabs (ADR 0099)', () => {
  it('im aktiven Reiter öffnen ersetzt ihn; dahinter öffnen fügt ein', () => {
    let state = opened(1, 2);
    state = reduce(state, { type: 'activate', pageId: id(1) });
    expect(pages(reduce(state, { type: 'open', pageId: id(3), where: 'current' }))).toEqual([
      id(3),
      id(2),
    ]);
    expect(pages(reduce(state, { type: 'open', pageId: id(3), where: 'new' }))).toEqual([
      id(1),
      id(3),
      id(2),
    ]);
  });

  it('eine schon offene Seite aktiviert ihren Reiter, ohne einen zweiten anzulegen', () => {
    for (const where of ['current', 'new'] as const) {
      const state = reduce(opened(1, 2), { type: 'open', pageId: id(1), where });
      expect(pages(state)).toEqual([id(1), id(2)]);
      expect(state.activePageId).toBe(id(1));
      expect(state.recent).toEqual([id(1), id(2)]);
    }
  });

  it('der erste Reiter entsteht auch mit „current“', () => {
    const state = reduce(EmptyPageTabs, { type: 'open', pageId: id(1), where: 'current' });
    expect(pages(state)).toEqual([id(1)]);
    expect(state.activePageId).toBe(id(1));
  });

  it('der letzte Reiter lässt sich nicht schließen', () => {
    const state = opened(1);
    expect(reduce(state, { type: 'close', pageId: id(1) })).toBe(state);
  });

  it('nach dem Schließen liegt der zuletzt benutzte vorn', () => {
    let state = opened(1, 2, 3);
    state = reduce(state, { type: 'activate', pageId: id(1) });
    state = reduce(state, { type: 'close', pageId: id(1) });
    expect(state.activePageId).toBe(id(3));
    expect(pages(state)).toEqual([id(2), id(3)]);
    // Ein anderer als der aktive: der aktive bleibt.
    expect(reduce(state, { type: 'close', pageId: id(2) }).activePageId).toBe(id(3));
  });

  it('andere schließen, weiterschalten im Kreis, verschieben', () => {
    const state = opened(1, 2, 3);
    expect(pages(reduce(state, { type: 'closeOthers', pageId: id(2) }))).toEqual([id(2)]);
    expect(reduce(state, { type: 'step', direction: 1 }).activePageId).toBe(id(1));
    expect(reduce(state, { type: 'step', direction: -1 }).activePageId).toBe(id(2));
    expect(reduce(opened(1), { type: 'step', direction: 1 }).activePageId).toBe(id(1));
    expect(pages(reduce(state, { type: 'move', pageId: id(3), toIndex: 0 }))).toEqual([
      id(3),
      id(1),
      id(2),
    ]);
    expect(pages(reduce(state, { type: 'move', pageId: id(1), toIndex: 99 }))).toEqual([
      id(2),
      id(3),
      id(1),
    ]);
  });

  it('merkt sich Kamera und Auswahl im aktiven Reiter', () => {
    const state = reduce(opened(1, 2), { type: 'remember', camera, selectedIds: [id(9)] });
    expect(state.tabs[1]).toEqual({ pageId: id(2), camera, selectedIds: [id(9)] });
    expect(state.tabs[0]).toEqual({ pageId: id(1), camera: null, selectedIds: [] });
  });

  it('entfernt Reiter gelöschter Seiten; bei anderem Projekt bleibt die erste Seite', () => {
    const state = opened(1, 2, 3);
    const without = reduce(state, {
      type: 'prune',
      pageIds: new Set([id(1), id(2)]),
      fallback: id(1),
    });
    expect(pages(without)).toEqual([id(1), id(2)]);
    expect(without.activePageId).toBe(id(2));
    const other = reduce(state, { type: 'prune', pageIds: new Set([id(7)]), fallback: id(7) });
    expect(pages(other)).toEqual([id(7)]);
    expect(other.activePageId).toBe(id(7));
    expect(reduce(state, { type: 'prune', pageIds: new Set(), fallback: null }).tabs).toEqual([]);
    expect(reduce(state, { type: 'prune', pageIds: new Set(pages(state)), fallback: id(1) })).toBe(
      state,
    );
  });

  it('über 20 Reitern entfällt der am längsten unbenutzte', () => {
    const numbers = Array.from({ length: PageTabLimits.maxTabs }, (_, i) => i + 1);
    let state = opened(...numbers);
    state = reduce(state, { type: 'activate', pageId: id(1) });
    state = reduce(state, { type: 'open', pageId: id(99), where: 'new' });
    expect(state.tabs).toHaveLength(PageTabLimits.maxTabs);
    expect(pages(state)).not.toContain(id(2));
    expect(pages(state)).toContain(id(1));
    expect(state.activePageId).toBe(id(99));
    expect(state.recent).toHaveLength(PageTabLimits.maxTabs);
  });
});
