/** Nachbarseiten in der Reihenfolge von `getOrderedPages` (wie der Seitenbaum), ohne Umlauf. */
import { getOrderedPages } from '@ecad/core';
import type { DocumentState, EntityId } from '@ecad/core/contracts';

interface Order {
  readonly structureNodes: DocumentState['structureNodes'];
  readonly ids: readonly EntityId[];
}

// Der Menüzustand fragt bei jeder Statusänderung: nur neu sortieren, wenn sich Seiten oder Struktur ändern.
const orders = new WeakMap<DocumentState['pages'], Order>();

export function adjacentPage(
  state: DocumentState | null,
  pageId: EntityId | null,
  direction: -1 | 1,
): EntityId | null {
  if (state === null || pageId === null) return null;
  let order = orders.get(state.pages);
  if (order?.structureNodes !== state.structureNodes) {
    order = {
      structureNodes: state.structureNodes,
      ids: getOrderedPages(state).map((page) => page.id),
    };
    orders.set(state.pages, order);
  }
  const index = order.ids.indexOf(pageId);
  return index < 0 ? null : (order.ids[index + direction] ?? null);
}
