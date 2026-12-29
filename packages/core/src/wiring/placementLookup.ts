import { computeConnectivity } from '../connectivity/compute';
import type { DocumentState } from '../contracts/commands';
import type { ConnectivityModel, Net } from '../contracts/connectivity';
import type { EntityId } from '../contracts/document';
import type {
  Conductor,
  PageAreaQuery,
  PlacementWiringLookup,
  PotentialKey,
} from '../contracts/placementWiring';
import type { SymbolDefinition } from '../contracts/symbol';
import { createPageQueries } from '../queries/pageQueries';
import { resolveBridgedConnections, resolvePotentialPaths } from '../rules/connectivityRules';
import { approximateTextMetrics } from '../text/metrics';

/**
 * Lesezugriff des Einsetz- und Verbindeplans (placementWiring.ts, M13). Gerechnet wird je Leiter, nicht je
 * Symbol und nicht je Netz: Alles, was Schaltglieder verbinden können, gleich in welcher Richtung, ist ein
 * Leiter (`Conductor`). So entsteht nie automatisch eine Verbindung, die bei geschlossenen Kontakten zwei
 * Potenziale kurzschlösse.
 */

/** Verbindungsmodell je Zugriff, damit der Befehl die Netze von vorher nicht ein zweites Mal rechnet. */
const models = new WeakMap<PlacementWiringLookup, () => ConnectivityModel>();

/** Netze zu `lookup.state`: aus dem Zugriff, sofern sein Modell zu diesem Stand gehört, sonst neu gerechnet. */
export function connectivityOfLookup(lookup: PlacementWiringLookup): ConnectivityModel {
  const known = models.get(lookup)?.();
  return known?.revision === lookup.state.revision ? known : computeConnectivity(lookup.state);
}

/** Alle Anschlüsse, die im Symbol über Brücken und Potenzialdurchgänge erreichbar sind (ungerichtet). */
export function connectedPins(definition: SymbolDefinition, connectionId: string): string[] {
  const links: (readonly string[])[] = [
    ...resolveBridgedConnections(definition),
    ...resolvePotentialPaths(definition),
  ];
  const seen = new Set<string>([connectionId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const group of links) {
      if (!group.some((id) => seen.has(id))) continue;
      for (const id of group) {
        if (!seen.has(id)) {
          seen.add(id);
          grew = true;
        }
      }
    }
  }
  return [...seen].sort();
}

/**
 * Zugriff aus den vorhandenen Abfragen der Oberfläche (`BoundPageQueries`) und dem Verbindungsmodell.
 * `connectivity` darf eine Funktion sein (`() => engine.get()`); sie wird erst bei der ersten Potenzialfrage
 * aufgerufen. Gilt nur für `state`: Nach jeder Änderung neu anlegen (billig).
 */
export function createPlacementWiringLookup(
  state: DocumentState,
  areas: PageAreaQuery,
  connectivity: ConnectivityModel | (() => ConnectivityModel),
): PlacementWiringLookup {
  let model: ConnectivityModel | null = null;
  const net = (): ConnectivityModel =>
    (model ??= typeof connectivity === 'function' ? connectivity() : connectivity);
  /** Fertige Leiter je Knoten (Netz oder offener Anschluss). */
  const known = new Map<string, Conductor>();
  let continuations: Map<string, EntityId> | null = null;
  let potentialNets: Map<PotentialKey, Net> | null = null;

  const symbolOf = (objectId: EntityId) => {
    const o = state.pageObjects.get(objectId);
    if (o?.kind !== 'symbol') return null;
    const definition = state.projectSymbols.get(o.symbolId)?.definition;
    return definition === undefined ? null : { object: o, definition };
  };

  /** Knoten des Leitergraphen: ein Netz oder ein Anschluss ohne Netz (samt Brücken). */
  interface Node {
    readonly key: string;
    readonly potentials: readonly PotentialKey[];
    /** Anschlüsse, von denen aus Durchgänge weiterführen. */
    readonly pins: readonly { readonly objectId: EntityId; readonly connectionId: string }[];
  }

  const netNode = (n: Net): Node => ({
    key: `n:${String(n.index)}`,
    potentials: n.potentialIds,
    pins: n.pins,
  });

  const pinNode = (objectId: EntityId, connectionId: string): Node => {
    const own = net().netOfPin(objectId, connectionId);
    if (own !== undefined) return netNode(own);
    const symbol = symbolOf(objectId);
    const group =
      symbol === null
        ? undefined
        : resolveBridgedConnections(symbol.definition).find((g) => g.includes(connectionId));
    const ids = [...(group ?? [connectionId])].sort();
    const strip = ids
      .map((id) => symbol?.object.stripAssignments?.[id])
      .find((entry) => entry !== undefined);
    return {
      key: strip === undefined ? `e:${objectId}:${ids[0] ?? ''}` : `s:${strip.entryId}`,
      potentials: [],
      pins: ids.map((id) => ({ objectId, connectionId: id })),
    };
  };

  const walk = (start: Node): Conductor => {
    const found = known.get(start.key);
    if (found !== undefined) return found;
    const potentials = new Set<PotentialKey>();
    const seen = new Set<string>([start.key]);
    const queue: Node[] = [start];
    // Die Warteschlange wächst beim Durchlaufen; `for-of` sieht die neuen Einträge.
    for (const node of queue) {
      for (const p of node.potentials) potentials.add(p);
      for (const pin of node.pins) {
        const symbol = symbolOf(pin.objectId);
        if (symbol === null) continue;
        for (const [a, b] of resolvePotentialPaths(symbol.definition)) {
          const other = a === pin.connectionId ? b : b === pin.connectionId ? a : null;
          if (other === null) continue;
          const next = pinNode(pin.objectId, other);
          if (seen.has(next.key)) continue;
          seen.add(next.key);
          queue.push(next);
        }
      }
    }
    // Kennung unabhängig davon, an welcher Stelle die Suche begann.
    const conductor = { key: [...seen].sort()[0] ?? start.key, potentials };
    for (const key of seen) known.set(key, conductor);
    return conductor;
  };

  const ofObject = (objectId: EntityId): Conductor => {
    const own = net().netOfObject(objectId);
    if (own !== undefined) return walk(netNode(own));
    const o = state.pageObjects.get(objectId);
    return {
      key: `o:${objectId}`,
      potentials: new Set(o?.kind === 'potentialConnector' ? [o.potentialId] : []),
    };
  };

  const lookup: PlacementWiringLookup = {
    state,
    objectIdsInBox: (pageId, box) => areas.objectIdsInBox(pageId, box),
    conductorOfPin: (objectId, connectionId) => walk(pinNode(objectId, connectionId)),
    conductorOfObject: ofObject,
    conductorOfContinuation(name) {
      if (continuations === null) {
        continuations = new Map();
        for (const o of state.pageObjects.values()) {
          if (o.kind === 'continuation' && net().netOfObject(o.id) !== undefined) {
            continuations.set(o.name.trim(), o.id);
          }
        }
      }
      const id = continuations.get(name.trim());
      return id === undefined ? { key: `c:${name.trim()}`, potentials: new Set() } : ofObject(id);
    },
    conductorOfPotential(potential) {
      if (potentialNets === null) {
        potentialNets = new Map();
        for (const n of net().nets) for (const id of n.potentialIds) potentialNets.set(id, n);
      }
      const own = potentialNets.get(potential);
      return own === undefined
        ? { key: `p:${potential}`, potentials: new Set([potential]) }
        : walk(netNode(own));
    },
  };
  models.set(lookup, net);
  return lookup;
}

/** Zugriff nur aus dem Zustand (Befehl ohne Vorschau, Tests, Plugins): rechnet bei Bedarf vollständig. */
export function createStatePlacementWiringLookup(state: DocumentState): PlacementWiringLookup {
  let areas: PageAreaQuery | null = null;
  return createPlacementWiringLookup(
    state,
    {
      objectIdsInBox: (pageId, box) =>
        (areas ??= createPageQueries(state, approximateTextMetrics)).objectIdsInBox(pageId, box),
    },
    () => computeConnectivity(state),
  );
}
