import type { DocumentState } from '../contracts/commands';
import type { EntityId, Page, StructureNode } from '../contracts/document';
import { comparePageKeys, pageSortKey } from '../rules/designation';

/** Codes der Kette Wurzel → Knoten (leer für `null` oder unbekannte Knoten). */
export function structureChain(state: DocumentState, nodeId: EntityId | null): StructureNode[] {
  const chain: StructureNode[] = [];
  let cur = nodeId === null ? undefined : state.structureNodes.get(nodeId);
  const seen = new Set<EntityId>();
  while (cur !== undefined && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentId === null ? undefined : state.structureNodes.get(cur.parentId);
  }
  return chain;
}

export function pageKey(state: DocumentState, page: Page): string {
  return pageSortKey(
    structureChain(state, page.functionNodeId).map((n) => n.code),
    structureChain(state, page.locationNodeId).map((n) => n.code),
    page.number,
  );
}

const cache = new WeakMap<DocumentState, readonly Page[]>();

/**
 * Alle Seiten in Seitenbaum-Reihenfolge (`pageSortKey`: Funktionskette, Ortskette, Nummer; Seiten ohne
 * Struktur zuerst). Gleiche Reihenfolge wie die Traversierung von `buildPageTree` und Grundlage für
 * „Blatt x von y“. Ergebnis wird je Zustand zwischengespeichert.
 */
export function getOrderedPages(state: DocumentState): readonly Page[] {
  const known = cache.get(state);
  if (known !== undefined) return known;
  const keyed = [...state.pages.values()].map((p) => ({ p, k: pageKey(state, p) }));
  keyed.sort(
    (a, b) => comparePageKeys(a.k, b.k) || (a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0),
  );
  const result = keyed.map((x) => x.p);
  cache.set(state, result);
  return result;
}

/** Laufende Blattnummer (1-basiert) und Gesamtzahl. Unbekannte Seite → Index 0. */
export function getPageIndexInfo(
  state: DocumentState,
  pageId: EntityId,
): { readonly index: number; readonly count: number } {
  const pages = getOrderedPages(state);
  const i = pages.findIndex((p) => p.id === pageId);
  return { index: i + 1, count: pages.length };
}
