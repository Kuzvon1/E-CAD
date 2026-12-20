import { describe, expect, it } from 'vitest';
import {
  NavigationHistory,
  NavigationHistoryLimit,
  type NavigationLocation,
} from './NavigationHistory';

const at = (pageId: string, x = 0, objectId: string | null = null): NavigationLocation => ({
  pageId,
  camera: { center: { x, y: 0 }, scale: 0.01 },
  objectId,
});

describe('NavigationHistory', () => {
  it('Zurück und Vor wie im Browser; ein neuer Sprung leert Vor', () => {
    const h = new NavigationHistory();
    expect(h.canGoBack).toBe(false);
    expect(h.back(at('p1'))).toBeNull();
    // p1 → p2 → p3
    h.record(at('p1'));
    h.record(at('p2'));
    expect(h.size).toEqual({ back: 2, forward: 0 });
    expect(h.back(at('p3'))).toEqual(at('p2'));
    expect(h.back(at('p2'))).toEqual(at('p1'));
    expect(h.canGoBack).toBe(false);
    expect(h.canGoForward).toBe(true);
    expect(h.forward(at('p1'))).toEqual(at('p2'));
    expect(h.forward(at('p2'))).toEqual(at('p3'));
    expect(h.forward(at('p3'))).toBeNull();
    // zurück, dann neuer Sprung: Vor ist leer
    expect(h.back(at('p3'))).toEqual(at('p2'));
    h.record(at('p2'));
    expect(h.canGoForward).toBe(false);
  });

  it('merkt denselben Ort nicht doppelt hintereinander', () => {
    const h = new NavigationHistory();
    h.record(at('p1', 5, 'a'));
    h.record(at('p1', 5, 'a'));
    expect(h.size.back).toBe(1);
    h.record(at('p1', 6, 'a'));
    expect(h.size.back).toBe(2);
  });

  it('ist begrenzt: älteste Einträge fallen weg', () => {
    const h = new NavigationHistory();
    for (let i = 0; i < NavigationHistoryLimit + 10; i++) h.record(at(`p${String(i)}`));
    expect(h.size.back).toBe(NavigationHistoryLimit);
    let last: NavigationLocation | null = null;
    for (;;) {
      const next = h.back(at('x'));
      if (next === null) break;
      last = next;
    }
    expect(last?.pageId).toBe('p10');
  });

  it('prune entfernt gelöschte Seiten und vergisst gelöschte Objekte', () => {
    const h = new NavigationHistory();
    h.record(at('p1', 0, 'a'));
    h.record(at('gone', 0, 'b'));
    h.record(at('p2', 0, 'weg'));
    h.prune(
      (id) => id !== 'gone',
      (id) => id !== 'weg',
    );
    expect(h.back(at('now'))).toEqual(at('p2', 0, null));
    expect(h.back(at('p2'))).toEqual(at('p1', 0, 'a'));
    expect(h.canGoBack).toBe(false);
    h.clear();
    expect(h.canGoForward).toBe(false);
  });
});
