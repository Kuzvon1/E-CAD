import {
  ReplaceableSearchScopes,
  SearchLimits,
  SearchScopes,
  type EntityId,
  type ProjectSearchHit,
  type ProjectSearchQuery,
  type SearchScope,
} from '@ecad/core/contracts';

/** Eingaben des Suchen/Ersetzen-Panels (reiner Zustand, ohne Oberfläche). */
export interface SearchDraft {
  readonly text: string;
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
  readonly scopes: readonly SearchScope[];
  /** Nur die aktuelle Seite durchsuchen. */
  readonly currentPageOnly: boolean;
}

export const DefaultSearchDraft: SearchDraft = {
  text: '',
  matchCase: false,
  wholeWord: false,
  scopes: SearchScopes,
  currentPageOnly: false,
};

/** Suchanfrage oder `null` (leerer/zu langer Text, keine Bereiche). */
export function buildSearchQuery(
  draft: SearchDraft,
  currentPageId: EntityId | null,
): ProjectSearchQuery | null {
  if (draft.text === '' || draft.text.length > SearchLimits.queryMaxLength) return null;
  if (draft.scopes.length === 0) return null;
  return {
    text: draft.text,
    matchCase: draft.matchCase,
    wholeWord: draft.wholeWord,
    scopes: draft.scopes,
    ...(draft.currentPageOnly && currentPageId !== null ? { pageIds: [currentPageId] } : {}),
  };
}

export function toggleScope(draft: SearchDraft, scope: SearchScope): SearchDraft {
  const scopes = draft.scopes.includes(scope)
    ? draft.scopes.filter((s) => s !== scope)
    : SearchScopes.filter((s) => s === scope || draft.scopes.includes(s));
  return { ...draft, scopes };
}

/** Schlüssel der ersetzbaren Treffer. */
export function replaceableKeys(hits: readonly ProjectSearchHit[]): string[] {
  return hits.filter((h) => h.replaceable).map((h) => h.key);
}

/** Auswahl auf noch vorhandene, ersetzbare Treffer beschränken. */
export function pruneSelection(
  selected: ReadonlySet<string>,
  hits: readonly ProjectSearchHit[],
): Set<string> {
  const allowed = new Set(replaceableKeys(hits));
  return new Set([...selected].filter((k) => allowed.has(k)));
}

export function isReplaceableScope(scope: SearchScope): boolean {
  return (ReplaceableSearchScopes as readonly SearchScope[]).includes(scope);
}

/** Textausschnitt um den Treffer (höchstens `radius` Zeichen davor/danach). */
export function hitSnippet(
  hit: ProjectSearchHit,
  radius = 30,
): { before: string; match: string; after: string } {
  const start = Math.max(0, hit.matchStart - radius);
  const end = Math.min(hit.value.length, hit.matchStart + hit.matchLength + radius);
  return {
    before: (start > 0 ? '…' : '') + hit.value.slice(start, hit.matchStart),
    match: hit.value.slice(hit.matchStart, hit.matchStart + hit.matchLength),
    after:
      hit.value.slice(hit.matchStart + hit.matchLength, end) + (end < hit.value.length ? '…' : ''),
  };
}
