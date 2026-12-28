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

/**
 * Zwischenstand je Zustand: Eine Mehrfachauswahl fragt viele Objekte desselben Zustands ab. Seitenkontext,
 * Index der Verbinder (ein Durchlauf über alle Objekte) und berechnete Gruppen entstehen nur einmal.
 */
interface StateQueries {
  readonly ctx: PageContext;
  connectors: GroupIndex | null;
  readonly data: ModelData;
  readonly built: Set<string>;
}

const cache = new WeakMap<DocumentState, StateQueries>();

function queriesOf(state: DocumentState): StateQueries {
  let queries = cache.get(state);
  if (queries === undefined) {
    queries = {
      ctx: createPageContext(state),
      connectors: null,
      data: {
        devices: new Map(),
        continuations: new Map(),
        potentialConnectors: new Map(),
        locations: new Map(),
        refs: new Map(),
      },
      built: new Set(),
    };
    cache.set(state, queries);
  }
  return queries;
}

/** Unterbrechungsstellen und Potenzialverbinder aller Seiten. */
function connectorIndex(state: DocumentState): GroupIndex {
  const index: GroupIndex = { devices: new Map(), continuations: new Map(), potentials: new Map() };
  for (const object of state.pageObjects.values()) {
    const g = groupOf(state, object);
    if (g !== null && g.type !== 'device') indexAdd(index, g, object.id);
  }
  return index;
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
  const queries = queriesOf(state);
  const key = `${g.type}\u0000${g.key}`;
  if (!queries.built.has(key)) {
    let index: GroupIndex;
    if (g.type === 'device') {
      index = { devices: new Map(), continuations: new Map(), potentials: new Map() };
      for (const id of state.getDeviceObjectIds(g.key)) indexAdd(index, g, id);
    } else {
      index = queries.connectors ??= connectorIndex(state);
    }
    rebuildGroup(queries.ctx, queries.data, index, g);
    queries.built.add(key);
  }
  return queries.data.locations.has(objectId)
    ? displayOf(queries.ctx, queries.data, objectId)
    : null;
}

/**
 * Zieltexte der Darstellungen anderer Fachrichtungen (`DeviceCrossReference.others`), gesehen von der
 * elektrischen Haupt-, sonst ersten elektrischen Darstellung; für alle anderen Objekte leer. Eigenschaftenfenster
 * nennt sie dort, am Blatt erscheinen sie nicht (ADR 0066).
 */
export function otherRepresentationTargets(state: DocumentState, objectId: EntityId): string[] {
  const o = state.pageObjects.get(objectId);
  if (o?.kind !== 'symbol' || o.deviceId === null) return [];
  const { ctx } = queriesOf(state);
  const group = buildDeviceGroup(ctx, o.deviceId, state.getDeviceObjectIds(o.deviceId))?.group;
  if (group?.others === undefined) return [];
  if ((group.main ?? group.secondaries[0])?.location.objectId !== objectId) return [];
  return group.others.map((r) =>
    formatPathReference(state, { pageId: r.location.pageId, path: r.location.path }, o.pageId),
  );
}
