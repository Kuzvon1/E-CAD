import type { EntityChange } from '../contracts/changes';
import type { Command } from '../contracts/commands';
import type { EntityId, StructureAspect, StructureNode } from '../contracts/document';
import { StructureLimits } from '../contracts/document';
import { validateStructureCode } from '../rules/designation';
import { ok } from '../result';
import { failResult, lookupNode } from './helpers';
import { reject } from './stripSupport';
import type { EcadResult } from '../contracts/errors';

function checkCode(code: string, aspect: StructureAspect): EcadResult<void> | null {
  const v = validateStructureCode(code, aspect);
  if (v.ok) return null;
  return failResult('invalidStructureCode', {
    codeReason: v.reason,
    ruleMessageKey: v.messageKey,
    field: 'structureNode.code',
  });
}

function nextSortOrder(
  nodes: Iterable<StructureNode>,
  aspect: StructureAspect,
  parentId: EntityId | null,
  except?: EntityId,
): number {
  let max = 0;
  for (const n of nodes) {
    if (n.aspect === aspect && n.parentId === parentId && n.id !== except && n.sortOrder > max)
      max = n.sortOrder;
  }
  return max + 10;
}

export interface NewStructureNode {
  readonly aspect: StructureAspect;
  readonly parentId?: EntityId | null;
  readonly code: string;
  readonly description?: string;
  readonly sortOrder?: number;
}

/** Legt einen Strukturknoten an. Der Code wird normativ geprüft (rules), nicht automatisch korrigiert. */
export function createStructureNode(input: NewStructureNode): Command {
  return {
    labelKey: 'commands.createStructureNode',
    prepare({ state, generateId }) {
      const bad = checkCode(input.code, input.aspect);
      if (bad !== null && !bad.ok) return bad;
      const parentId = input.parentId ?? null;
      const node: StructureNode = {
        id: generateId(),
        aspect: input.aspect,
        parentId,
        code: input.code,
        description: input.description ?? '',
        sortOrder:
          input.sortOrder ?? nextSortOrder(state.structureNodes.values(), input.aspect, parentId),
      };
      return ok({ changes: [{ kind: 'structureNode', id: node.id, before: null, after: node }] });
    },
  };
}

export interface StructureNodePatch {
  readonly code?: string;
  readonly description?: string;
  readonly sortOrder?: number;
}

export function updateStructureNode(id: EntityId, patch: StructureNodePatch): Command {
  return {
    labelKey: 'commands.updateStructureNode',
    prepare({ state }) {
      const r = lookupNode(state, id);
      if (!r.ok) return r;
      if (patch.code !== undefined) {
        const bad = checkCode(patch.code, r.value.aspect);
        if (bad !== null && !bad.ok) return bad;
      }
      const after: StructureNode = {
        ...r.value,
        ...(patch.code === undefined ? {} : { code: patch.code }),
        ...(patch.description === undefined ? {} : { description: patch.description }),
        ...(patch.sortOrder === undefined ? {} : { sortOrder: Math.round(patch.sortOrder) }),
      };
      return ok({ changes: [{ kind: 'structureNode', id, before: r.value, after }] });
    },
  };
}

/** Löscht einen Knoten – nur ohne Kinder (`hasChildren`) und ohne Seitenverweise (`usedByPages`). */
export function deleteStructureNode(id: EntityId): Command {
  return {
    labelKey: 'commands.deleteStructureNode',
    prepare({ state }) {
      const r = lookupNode(state, id);
      if (!r.ok) return r;
      for (const n of state.structureNodes.values()) {
        if (n.parentId === id) return failResult('hasChildren', { id });
      }
      for (const p of state.pages.values()) {
        if (p.functionNodeId === id || p.locationNodeId === id)
          return failResult('usedByPages', { id });
      }
      if (state.getCabinetByLocation(id) !== undefined) {
        return reject('commandErrors.cabinet.locationUsed', { id });
      }
      return ok({ changes: [{ kind: 'structureNode', id, before: r.value, after: null }] });
    },
  };
}

function subtreeDepth(
  state: { structureNodes: ReadonlyMap<EntityId, StructureNode> },
  id: EntityId,
): number {
  let best = 1;
  for (const n of state.structureNodes.values()) {
    if (n.parentId === id) best = Math.max(best, 1 + subtreeDepth(state, n.id));
  }
  return best;
}

/** Hängt einen Knoten unter einen anderen desselben Aspekts (oder an die Wurzel). Zyklus, Aspekt, Tiefe, doppelter Code → Fehler. */
export function moveStructureNode(
  id: EntityId,
  newParentId: EntityId | null,
  sortOrder?: number,
): Command {
  return {
    labelKey: 'commands.moveStructureNode',
    prepare({ state }) {
      const r = lookupNode(state, id);
      if (!r.ok) return r;
      if (newParentId !== null) {
        const p = lookupNode(state, newParentId);
        if (!p.ok) return p;
        // Zyklus: Ziel darf nicht im Teilbaum von `id` liegen
        for (
          let cur: StructureNode | undefined = p.value;
          cur !== undefined;
          cur = cur.parentId === null ? undefined : state.structureNodes.get(cur.parentId)
        ) {
          if (cur.id === id) return failResult('cycle', { id });
        }
        if (p.value.aspect !== r.value.aspect) return failResult('aspectMismatch', { id });
        let depth = 1;
        for (
          let cur: StructureNode | undefined = p.value;
          cur?.parentId !== null && cur?.parentId !== undefined;
          cur = state.structureNodes.get(cur.parentId)
        )
          depth++;
        if (depth + subtreeDepth(state, id) > StructureLimits.maxDepth)
          return failResult('maxDepth', { id });
      } else if (r.value.parentId === null && sortOrder === undefined) {
        return ok({ changes: [] });
      }
      const after: StructureNode = {
        ...r.value,
        parentId: newParentId,
        sortOrder:
          sortOrder === undefined
            ? nextSortOrder(state.structureNodes.values(), r.value.aspect, newParentId, id)
            : Math.round(sortOrder),
      };
      const changes: EntityChange[] = [{ kind: 'structureNode', id, before: r.value, after }];
      return ok({ changes });
    },
  };
}
