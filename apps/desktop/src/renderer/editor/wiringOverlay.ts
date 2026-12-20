import { getAnchorCandidates, wirePoints } from '@ecad/core';
import type {
  ConnectivityModel,
  DocumentState,
  EntityId,
  Net,
  Vec2,
  WireEndTarget,
} from '@ecad/core/contracts';

/**
 * Abgeleitete Overlay-Inhalte der Leitungen (nur Bildschirm): offene Enden, Anschlussmarken im
 * Leitungswerkzeug, Netz-Hervorhebung. Je Zustand und Seite zwischengespeichert (Zustände sind
 * unveränderlich), damit Mausbewegungen nichts neu berechnen.
 */

const cache = new WeakMap<DocumentState, Map<string, readonly Vec2[]>>();

function cached(
  state: DocumentState,
  key: string,
  compute: () => readonly Vec2[],
): readonly Vec2[] {
  let perState = cache.get(state);
  if (perState === undefined) {
    perState = new Map();
    cache.set(state, perState);
  }
  let value = perState.get(key);
  if (value === undefined) {
    value = compute();
    perState.set(key, value);
  }
  return value;
}

/** Freie Leitungsenden einer Seite (offene Enden, Regel `wire.openEnd`). */
export function openEndPoints(state: DocumentState, pageId: EntityId): readonly Vec2[] {
  return cached(state, `open:${pageId}`, () => {
    const out: Vec2[] = [];
    for (const id of state.getPageObjectIds(pageId)) {
      const o = state.pageObjects.get(id);
      if (o?.kind !== 'wire') continue;
      if (o.from.type !== 'free' && o.to.type !== 'free') continue;
      const pts = wirePoints(state, o);
      const first = pts[0];
      const last = pts[pts.length - 1];
      if (o.from.type === 'free' && first !== undefined) out.push(first);
      if (o.to.type === 'free' && last !== undefined) out.push(last);
    }
    return out;
  });
}

/** Alle Symbolanschlüsse einer Seite (Anschlussmarken im Leitungswerkzeug). */
export function connectionPoints(state: DocumentState, pageId: EntityId): readonly Vec2[] {
  return cached(state, `pins:${pageId}`, () => {
    const out: Vec2[] = [];
    for (const id of state.getPageObjectIds(pageId)) {
      const o = state.pageObjects.get(id);
      if (o?.kind !== 'symbol') continue;
      for (const c of getAnchorCandidates(state, id)) out.push(c.position);
    }
    return out;
  });
}

/** Ausgangspunkt einer Netz-Hervorhebung: Leitung/Knoten/Verbinder oder ein Symbolanschluss. */
export interface NetSeed {
  readonly objectId: EntityId;
  readonly connectionId?: string | undefined;
}

/** Ausgangspunkt aus einem gefangenen Leitungsziel; `null` bei freiem Punkt. */
export function seedOfTarget(target: WireEndTarget): NetSeed | null {
  switch (target.type) {
    case 'free':
      return null;
    case 'onWire':
      return { objectId: target.wireId };
    case 'connection':
      return { objectId: target.objectId, connectionId: target.connectionId };
    default:
      return { objectId: target.objectId };
  }
}

export function netOfSeed(model: ConnectivityModel, seed: NetSeed): Net | undefined {
  return seed.connectionId === undefined
    ? model.netOfObject(seed.objectId)
    : model.netOfPin(seed.objectId, seed.connectionId);
}

export interface NetHighlightOverlay {
  readonly objectIds: ReadonlySet<EntityId>;
  readonly points: readonly Vec2[];
}

/** Objekte und Anschlusspunkte eines Netzes auf einer Seite (Overlay `netHighlight`). */
export function netHighlightOnPage(
  state: DocumentState,
  net: Net,
  pageId: EntityId,
): NetHighlightOverlay {
  const objectIds = new Set<EntityId>();
  const onPage = (id: EntityId): boolean => state.pageObjects.get(id)?.pageId === pageId;
  for (const id of [...net.wireIds, ...net.junctionIds, ...net.connectorIds]) {
    if (onPage(id)) objectIds.add(id);
  }
  const points: Vec2[] = [];
  for (const pin of net.pins) {
    if (!onPage(pin.objectId)) continue;
    objectIds.add(pin.objectId);
    const candidate = getAnchorCandidates(state, pin.objectId).find(
      (c) => c.end.type === 'connection' && c.end.connectionId === pin.connectionId,
    );
    if (candidate !== undefined) points.push(candidate.position);
  }
  for (const id of net.connectorIds) {
    const o = state.pageObjects.get(id);
    if (o?.pageId === pageId && 'position' in o) points.push(o.position);
  }
  return { objectIds, points };
}

/** Namen der Potenziale eines Netzes (direkt und weitergegeben), für die Statusleiste. */
export function netPotentialNames(state: DocumentState, net: Net): string[] {
  const names: string[] = [];
  for (const id of [...net.potentialIds, ...net.propagatedPotentialIds]) {
    const name = state.potentials.get(id)?.name;
    if (name !== undefined && !names.includes(name)) names.push(name);
  }
  return names;
}
