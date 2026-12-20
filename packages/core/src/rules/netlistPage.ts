import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import { formatPageDesignation } from './designation';

/**
 * Seitenkennzeichnung für die Netzliste (Feld `page` in `NetlistNode`/`NetlistLink`/`NetlistWire`).
 * Gleiche Schreibweise wie im Seitenbaum und Schriftfeld (`formatPageDesignation`, Projekteinstellung
 * `designationStyle`): `=A1+S1/3`, ohne Struktur `/3`. Enthält keine IDs, ist je Projekt eindeutig
 * (Seitennummer eindeutig je Funktions-/Ortsknoten) und ändert sich bei reinem Verschieben nicht.
 * Unbekannte Seite → '' (nur in ungültigen Zuständen).
 */
export function formatPageDesignationForNetlist(
  state: Pick<DocumentState, 'pages' | 'structureNodes' | 'settings'>,
  pageId: EntityId,
): string {
  const page = state.pages.get(pageId);
  if (page === undefined) return '';
  const chain = (nodeId: EntityId | null): string[] => {
    const codes: string[] = [];
    const seen = new Set<EntityId>();
    let cur = nodeId === null ? undefined : state.structureNodes.get(nodeId);
    while (cur !== undefined && !seen.has(cur.id)) {
      seen.add(cur.id);
      codes.unshift(cur.code);
      cur = cur.parentId === null ? undefined : state.structureNodes.get(cur.parentId);
    }
    return codes;
  };
  return formatPageDesignation(
    chain(page.functionNodeId),
    chain(page.locationNodeId),
    page.number,
    state.settings.designationStyle,
  );
}
