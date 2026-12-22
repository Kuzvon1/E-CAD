import { buildPageTree, PdfBookmarkLimits } from '@ecad/core';
import type {
  BuildProjectBookmarks,
  EntityId,
  PageTreeNode,
  PageTreeStructure,
  PageTreeUnassigned,
  PdfBookmark,
} from '@ecad/core';
import { reportText } from './catalog';

/** Höchstlänge eines Titels, wie sie io beim PDF-Export prüft. */
const MaxTitleLength = 500;

type Group = PageTreeStructure | PageTreeUnassigned;

function clip(title: string): string {
  if (title.length <= MaxTitleLength) return title;
  const cut = title.slice(0, MaxTitleLength);
  // Kein halbes Ersatzzeichenpaar stehen lassen.
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

const joinTitle = (head: string, tail: string): string =>
  clip(tail === '' ? head : `${head} ${tail}`);

/** Alle Seiten unter den Knoten, in Baumreihenfolge. */
function leaves(nodes: readonly PageTreeNode[]): PageTreeNode[] {
  return nodes.flatMap((n) => (n.type === 'page' ? [n] : leaves(n.children)));
}

const countOf = (bookmarks: readonly PdfBookmark[]): number =>
  bookmarks.reduce((sum, b) => sum + 1 + countOf(b.children ?? []), 0);

/**
 * `BuildProjectBookmarks` (ADR 0051): Berichte vorn (je Bericht ein Eintrag auf seiner ersten Seite), der
 * Seitenbaum, Berichte hinten. `pageIndex` = Position in `order.entries`. Wird der Baum tiefer als
 * `PdfBookmarkLimits.maxDepth` oder größer als `maxTotal`, stehen die Seiten der untersten Ebene direkt
 * unter dem letzten noch zulässigen Strukturknoten; keine Seite geht verloren.
 */
export const buildProjectBookmarks: BuildProjectBookmarks = (state, order, options) => {
  const pageIndex = new Map<EntityId, number>();
  const front: PdfBookmark[] = [];
  const back: PdfBookmark[] = [];
  const reports = new Set<EntityId>();
  order.entries.forEach((entry, i) => {
    const { ref } = entry;
    if (ref.type === 'page') {
      pageIndex.set(ref.pageId, i);
    } else if (!reports.has(ref.definitionId)) {
      reports.add(ref.definitionId);
      (pageIndex.size === 0 ? front : back).push({
        title: clip(options.reportTitle(ref.definitionId)),
        pageIndex: i,
      });
    }
  });

  const tree = buildPageTree(state).roots;
  const build = (nodes: readonly PageTreeNode[], depth: number, max: number): PdfBookmark[] =>
    nodes.flatMap((node): PdfBookmark[] => {
      if (node.type === 'page') {
        const index = pageIndex.get(node.pageId);
        if (index === undefined) return [];
        return [{ title: joinTitle(String(node.number), node.title), pageIndex: index }];
      }
      // Auf der letzten Ebene ist kein Platz mehr für Kinder: Knoten auflösen.
      if (depth >= max) return build(leaves(node.children), depth, max);
      const children = build(
        depth + 1 >= max ? leaves(node.children) : node.children,
        depth + 1,
        max,
      );
      const first = children[0];
      if (first === undefined) return [];
      return [{ title: groupTitle(node), pageIndex: first.pageIndex, children }];
    });
  const groupTitle = (node: Group): string =>
    node.type === 'unassigned'
      ? reportText(options.language, 'groups.noGroup')
      : joinTitle(node.designation, node.description);

  const reportCount = front.length + back.length;
  let max: number = PdfBookmarkLimits.maxDepth;
  let pages = build(tree, 1, max);
  while (max > 1 && reportCount + countOf(pages) > PdfBookmarkLimits.maxTotal) {
    max -= 1;
    pages = build(tree, 1, max);
  }
  return [...front, ...pages, ...back];
};
