import { computeConnectivity } from '../connectivity/compute';
import type { DocumentState } from '../contracts/commands';
import type { ConnectivityModel, Net, PinRef } from '../contracts/connectivity';
import type { EntityId } from '../contracts/document';
import type {
  ConductingNet,
  Conductor,
  PageAreaQuery,
  PlacementWiringLookup,
  PotentialKey,
} from '../contracts/placementWiring';
import type { SymbolDefinition } from '../contracts/symbol';
import { createPageQueries } from '../queries/pageQueries';
import { resolveBridgedConnections, resolvePotentialPaths } from '../rules/connectivityRules';
import { isElectricalPage } from '../rules/discipline';
import { approximateTextMetrics } from '../text/metrics';
import { createStripJoinKey, stripSideOf } from '../connectivity/strip';

/**
 * Lesezugriff des Einsetz- und Verbindeplans (placementWiring.ts, M13): je Anschluss das Netz wie in der
 * Netzliste und dazu der Leiter, also alles, was Schaltglieder in irgendeiner Schaltstellung damit verbinden.
 * Auch Anschlüsse ohne Leitung gehören schon zu einem Netz (Brücken im Symbol, Leistenzuordnung und
 * Leistenbrücken): dafür dieselben Regeln wie in der Netzberechnung.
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
  /** Fertige Leiter je Netzknoten. */
  const conductors = new Map<string, Conductor>();
  let continuations: Map<string, EntityId> | null = null;
  let potentialNets: Map<PotentialKey, Net> | null = null;
  let stripPins: Map<string, PinRef[]> | null = null;
  const stripJoin = createStripJoinKey(state);

  const symbolOf = (objectId: EntityId) => {
    const o = state.pageObjects.get(objectId);
    if (o?.kind !== 'symbol') return null;
    const definition = state.projectSymbols.get(o.symbolId)?.definition;
    return definition === undefined ? null : { object: o, definition };
  };

  /** Ein Netz bzw. eine Gruppe unverdrahteter Anschlüsse. */
  interface Node {
    readonly key: string;
    readonly potentials: readonly PotentialKey[];
    /** Anschlüsse, von denen aus Durchgänge weiterführen. */
    readonly pins: readonly PinRef[];
  }

  const netNode = (n: Net): Node => ({
    key: `n:${String(n.index)}`,
    potentials: n.potentialIds,
    pins: n.pins,
  });

  /** Gleiche Leistenzuordnung bzw. Leistenbrücke wie in der Netzberechnung. */
  const joinKeys = (pin: PinRef): string | null => {
    const symbol = symbolOf(pin.objectId);
    const ref = symbol?.object.stripAssignments?.[pin.connectionId];
    if (symbol === null || ref === undefined) return null;
    const side = stripSideOf(symbol.definition, symbol.object.stripAssignments, pin.connectionId);
    return stripJoin(ref, side);
  };

  const pinsOfStrip = (key: string): readonly PinRef[] => {
    if (stripPins === null) {
      stripPins = new Map();
      for (const o of state.pageObjects.values()) {
        if (o.kind !== 'symbol' || o.stripAssignments === undefined) continue;
        if (!isElectricalPage(state, o.pageId)) continue;
        for (const connectionId of Object.keys(o.stripAssignments).sort()) {
          const pin = { objectId: o.id, connectionId };
          const k = joinKeys(pin);
          if (k === null) continue;
          const list = stripPins.get(k);
          if (list === undefined) stripPins.set(k, [pin]);
          else list.push(pin);
        }
      }
    }
    return stripPins.get(key) ?? [];
  };

  const pinNode = (objectId: EntityId, connectionId: string): Node => {
    const own = net().netOfPin(objectId, connectionId);
    if (own !== undefined) return netNode(own);
    // Ohne Netz: alles, was Brücken im Symbol und in der Leiste schon verbinden.
    const id = (p: PinRef): string => `${p.objectId}:${p.connectionId}`;
    const start = { objectId, connectionId };
    const seen = new Map<string, PinRef>([[id(start), start]]);
    const add = (p: PinRef): void => {
      if (!seen.has(id(p))) seen.set(id(p), p);
    };
    // Die Tabelle wächst beim Durchlaufen; `for-of` sieht die neuen Einträge.
    for (const pin of seen.values()) {
      const symbol = symbolOf(pin.objectId);
      if (symbol === null) continue;
      const group = resolveBridgedConnections(symbol.definition).find((g) =>
        g.includes(pin.connectionId),
      );
      for (const other of group ?? []) add({ objectId: pin.objectId, connectionId: other });
      const key = joinKeys(pin);
      if (key === null) continue;
      for (const other of pinsOfStrip(key)) {
        const netted = net().netOfPin(other.objectId, other.connectionId);
        if (netted !== undefined) return netNode(netted);
        add(other);
      }
    }
    return {
      key: `e:${[...seen.keys()].sort()[0] ?? id(start)}`,
      potentials: [],
      pins: [...seen.values()],
    };
  };

  const walk = (start: Node): Conductor => {
    const found = conductors.get(start.key);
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
    for (const key of seen) conductors.set(key, conductor);
    return conductor;
  };

  const conducting = (node: Node): ConductingNet => ({
    key: node.key,
    potentials: new Set(node.potentials),
    conductor: walk(node),
  });

  const alone = (key: string, potentials: ReadonlySet<PotentialKey>): ConductingNet => ({
    key,
    potentials,
    conductor: { key, potentials },
  });

  const ofObject = (objectId: EntityId): ConductingNet => {
    const own = net().netOfObject(objectId);
    if (own !== undefined) return conducting(netNode(own));
    const o = state.pageObjects.get(objectId);
    return alone(`o:${objectId}`, new Set(o?.kind === 'potentialConnector' ? [o.potentialId] : []));
  };

  const lookup: PlacementWiringLookup = {
    state,
    objectIdsInBox: (pageId, box) => areas.objectIdsInBox(pageId, box),
    netOfPin: (objectId, connectionId) => conducting(pinNode(objectId, connectionId)),
    netOfObject: ofObject,
    netOfContinuation(name) {
      if (continuations === null) {
        continuations = new Map();
        for (const o of state.pageObjects.values()) {
          if (o.kind === 'continuation' && net().netOfObject(o.id) !== undefined) {
            continuations.set(o.name.trim(), o.id);
          }
        }
      }
      const id = continuations.get(name.trim());
      return id === undefined ? alone(`c:${name.trim()}`, new Set()) : ofObject(id);
    },
    netOfPotential(potential) {
      if (potentialNets === null) {
        potentialNets = new Map();
        for (const n of net().nets) for (const id of n.potentialIds) potentialNets.set(id, n);
      }
      const own = potentialNets.get(potential);
      return own === undefined
        ? alone(`p:${potential}`, new Set([potential]))
        : conducting(netNode(own));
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
