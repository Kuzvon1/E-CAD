import { buildPageTree, type PageTreeNode } from '@ecad/core';
import type { DocumentState, EntityId } from '@ecad/core/contracts';

/** Seitenkennung (z. B. `=A1+S1/3`) je Seiten-ID, aus dem abgeleiteten Seitenbaum. */
export function pageLabelMap(state: DocumentState): ReadonlyMap<EntityId, string> {
  const labels = new Map<EntityId, string>();
  const visit = (node: PageTreeNode): void => {
    if (node.type === 'page') labels.set(node.pageId, node.designation);
    else for (const child of node.children) visit(child);
  };
  for (const root of buildPageTree(state).roots) visit(root);
  return labels;
}
