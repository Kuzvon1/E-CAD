import type { DocumentState } from '../contracts/commands';
import type { ObjectCrossReferences } from '../contracts/crossReference';
import type { EntityId } from '../contracts/document';
import { createPageContext, displayOf, groupOf, indexAdd, rebuildGroup } from './model';
import type { GroupIndex, ModelData, PageContext } from './model';

const contexts = new WeakMap<DocumentState, PageContext>();

/**
 * Anzeige eines einzelnen Objekts ohne vollständiges Modell (z. B. Eigenschaftenfenster): berechnet nur
 * die Gruppe des Objekts. Ergebnis gleich `computeCrossReferences(state).getObjectReferences(id)`.
 */
export function computeObjectCrossReferences(
  state: DocumentState,
  objectId: EntityId,
): ObjectCrossReferences | null {
  const o = state.pageObjects.get(objectId);
  if (o === undefined) return null;
  const g = groupOf(o);
  if (g === null) return null;
  let ctx = contexts.get(state);
  if (ctx === undefined) {
    ctx = createPageContext(state);
    contexts.set(state, ctx);
  }
  const index: GroupIndex = { devices: new Map(), continuations: new Map(), potentials: new Map() };
  if (g.type === 'device') {
    for (const id of state.getDeviceObjectIds(g.key)) indexAdd(index, g, id);
  } else {
    for (const other of state.pageObjects.values()) {
      const og = groupOf(other);
      if (og?.type === g.type && og.key === g.key) indexAdd(index, og, other.id);
    }
  }
  const data: ModelData = {
    devices: new Map(),
    continuations: new Map(),
    potentialConnectors: new Map(),
    locations: new Map(),
    refs: new Map(),
  };
  rebuildGroup(ctx, data, index, g);
  return data.locations.has(objectId) ? displayOf(ctx, data, objectId) : null;
}
