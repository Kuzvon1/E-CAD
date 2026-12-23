/** Seitenliste einer Revision: hinzugefügt, geändert, entfernt und abgeleitet (ADR 0060). */
import type { EntityChange } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { EntityId, Page } from '../contracts/document';
import type { RevisionPage, RevisionPageChange } from '../contracts/revision';
import { canonicalEquals } from '../model/canonical';
import { getOrderedPages } from '../titleblock/pageOrder';
import { pageLabel, type States } from './describe';
import { createPageDrawing, sameDrawing, type ProjectTexts } from './drawing';

/** Blattreihenfolge des neueren Stands, gelöschte Seiten danach; ohne Doppelte. */
export function orderPageIds([after, before]: States): (ids: readonly EntityId[]) => EntityId[] {
  const rank = new Map<EntityId, number>();
  for (const page of [...getOrderedPages(after), ...getOrderedPages(before)]) {
    if (!rank.has(page.id)) rank.set(page.id, rank.size);
  }
  return (ids) =>
    [...new Set(ids)]
      .filter((id) => rank.has(id))
      .sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0));
}

function entry(state: DocumentState, page: Page, change: RevisionPageChange): RevisionPage {
  return {
    pageId: page.id,
    designation: pageLabel(state, page),
    title: page.title,
    change,
    note: '',
  };
}

/** Seiten, deren eigene Daten (Seite oder Seitenobjekte) sich geändert haben. */
function editedPages(changes: readonly EntityChange[]): ReadonlySet<EntityId> {
  return new Set(
    changes.flatMap((c) => {
      if (c.kind === 'page') return [c.id];
      if (c.kind !== 'pageObject') return [];
      return [c.before, c.after].flatMap((o) => (o === null ? [] : [o.pageId]));
    }),
  );
}

/**
 * Ein Blatt steht in der Liste, wenn seine eigenen Daten geändert sind oder sein gedrucktes Bild ein anderes ist.
 * `marked`: Blätter, auf denen etwas Geändertes gezeigt wird; ist ihr Bild anders, gelten sie als `changed`,
 * alle übrigen mit anderem Bild als `derived`.
 */
export function buildPageList(
  states: States,
  projectTexts: readonly [after: ProjectTexts, before: ProjectTexts],
  marked: ReadonlySet<EntityId>,
  changes: readonly EntityChange[],
): RevisionPage[] {
  const [after, before] = states;
  if (changes.length === 0 && canonicalEquals(projectTexts[0], projectTexts[1])) return [];
  const edited = editedPages(changes);
  const draw = createPageDrawing(after, projectTexts[0]);
  const drawOld = createPageDrawing(before, projectTexts[1]);
  const out: RevisionPage[] = [];
  for (const page of getOrderedPages(after)) {
    const old = before.pages.get(page.id);
    if (old === undefined) out.push(entry(after, page, 'added'));
    else if (edited.has(page.id)) out.push(entry(after, page, 'changed'));
    else if (!sameDrawing(drawOld(old), draw(page))) {
      out.push(entry(after, page, marked.has(page.id) ? 'changed' : 'derived'));
    }
  }
  for (const page of getOrderedPages(before)) {
    if (!after.pages.has(page.id)) out.push(entry(before, page, 'removed'));
  }
  return out;
}

/** Alle Seiten eines Stands als Erstausgabe. */
export function initialRevisionPages(state: DocumentState): RevisionPage[] {
  return getOrderedPages(state).map((page) => entry(state, page, 'initial'));
}

/** Übernimmt die Änderungstexte des Anwenders aus einer früher ermittelten Liste (je Seite). */
export function mergePageNotes(
  pages: readonly RevisionPage[],
  earlier: readonly RevisionPage[],
): RevisionPage[] {
  const notes = new Map(earlier.map((p) => [p.pageId, p.note]));
  return pages.map((p) => ({ ...p, note: notes.get(p.pageId) ?? p.note }));
}
