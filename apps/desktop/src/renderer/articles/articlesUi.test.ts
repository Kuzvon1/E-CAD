import { afterEach, describe, expect, it, vi } from 'vitest';
import { articlesUi, openSuggest, openSwap } from './articlesUi';

afterEach(() => {
  articlesUi.close();
});

describe('Anfragen für Vorschlag und Tausch (M14)', () => {
  it('nennen Betriebsmittel und Zuordnung und melden sich bei den Abonnenten', () => {
    const listener = vi.fn();
    const off = articlesUi.subscribe(listener);
    openSuggest('d1');
    expect(articlesUi.getSnapshot()).toEqual({ kind: 'suggest', deviceId: 'd1' });
    openSwap('d1');
    expect(articlesUi.getSnapshot()).toEqual({ kind: 'swap', deviceId: 'd1', assignmentId: null });
    openSwap('d1', 'a1');
    expect(articlesUi.getSnapshot()).toEqual({ kind: 'swap', deviceId: 'd1', assignmentId: 'a1' });
    expect(listener).toHaveBeenCalledTimes(3);
    off();
  });
});
