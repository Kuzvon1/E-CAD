import type { DocumentState } from '../contracts/commands';
import type { ObjectCrossReferences } from '../contracts/crossReference';
import type { EntityId } from '../contracts/document';
import { formatPathReference } from '../rules/pagePaths';
import {
  buildDeviceGroup,
  createPageContext,
  displayOf,
  groupOf,
  indexAdd,
  rebuildGroup,
} from './model';
import type { GroupIndex, ModelData, PageContext } from './model';

const contexts = new WeakMap<DocumentState, PageContext>();

function contextOf(state: DocumentState): PageContext {
  let ctx = contexts.get(state);
  if (ctx === undefined) {
    ctx = createPageContext(state);
    contexts.set(state, ctx);
  }
  return ctx;
}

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
  const g = groupOf(state, o);
  if (g === null) return null;
  const ctx = contextOf(state);
  const index: GroupIndex = { devices: new Map(), continuations: new Map(), potentials: new Map() };
  if (g.type === 'device') {
    for (const id of state.getDeviceObjectIds(g.key)) indexAdd(index, g, id);
  } else {
    for (const other of state.pageObjects.values()) {
      const og = groupOf(state, other);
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

/**
 * Zieltexte der Darstellungen anderer Fachrichtungen (`DeviceCrossReference.others`), gesehen von der
 * elektrischen Haupt-, sonst ersten elektrischen Darstellung; für alle anderen Objekte leer. Eigenschaftenfenster
 * nennt sie dort, am Blatt erscheinen sie nicht (ADR 0066).
 */
export function otherRepresentationTargets(state: DocumentState, objectId: EntityId): string[] {
  const o = state.pageObjects.get(objectId);
  if (o?.kind !== 'symbol' || o.deviceId === null) return [];
  const ctx = contextOf(state);
  const group = buildDeviceGroup(ctx, o.deviceId, state.getDeviceObjectIds(o.deviceId))?.group;
  if (group?.others === undefined) return [];
  if ((group.main ?? group.secondaries[0])?.location.objectId !== objectId) return [];
  return group.others.map((r) =>
    formatPathReference(state, { pageId: r.location.pageId, path: r.location.path }, o.pageId),
  );
}
