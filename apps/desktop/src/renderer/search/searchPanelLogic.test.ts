import type { ProjectSearchHit } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildSearchQuery,
  DefaultSearchDraft,
  hitSnippet,
  pruneSelection,
  replaceableKeys,
  toggleScope,
} from './searchPanelLogic';

const hit = (key: string, replaceable: boolean, value = 'Motor -K1 an'): ProjectSearchHit => ({
  key,
  scope: 'text',
  entityKind: 'pageObject',
  entityId: 'o',
  field: 'content',
  pageId: 'p',
  objectId: 'o',
  value,
  matchStart: 6,
  matchLength: 3,
  replaceable,
});

describe('searchPanelLogic', () => {
  it('Anfrage nur mit Text und Bereichen; Seitenfilter', () => {
    expect(buildSearchQuery(DefaultSearchDraft, null)).toBeNull();
    const q = buildSearchQuery({ ...DefaultSearchDraft, text: '-K1', currentPageOnly: true }, 'p1');
    expect(q?.pageIds).toEqual(['p1']);
    expect(buildSearchQuery({ ...DefaultSearchDraft, text: 'x', scopes: [] }, null)).toBeNull();
    expect(buildSearchQuery({ ...DefaultSearchDraft, text: 'x'.repeat(201) }, null)).toBeNull();
  });

  it('Bereiche schalten', () => {
    const off = toggleScope(DefaultSearchDraft, 'text');
    expect(off.scopes).not.toContain('text');
    expect(toggleScope(off, 'text').scopes).toContain('text');
  });

  it('nur ersetzbare Treffer wählbar', () => {
    const hits = [hit('a', true), hit('b', false)];
    expect(replaceableKeys(hits)).toEqual(['a']);
    expect([...pruneSelection(new Set(['a', 'b', 'c']), hits)]).toEqual(['a']);
  });

  it('Ausschnitt', () => {
    expect(hitSnippet(hit('a', true))).toEqual({ before: 'Motor ', match: '-K1', after: ' an' });
  });
});
