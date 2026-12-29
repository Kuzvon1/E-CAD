import type { DocumentState } from '../contracts/commands';
import type { Net } from '../contracts/connectivity';
import type { EntityId } from '../contracts/document';
import type { WireEnd } from '../contracts/wiring';
import { resolveBridgedConnections } from '../rules/connectivityRules';
import { isElectricalPage } from '../rules/discipline';
import { createNaturalCompare } from './natural';
import { createStripJoinKey, stripSideOf } from './strip';

/**
 * Netze nur eines Teils des Projekts (M13): dieselben Zusammenschlüsse wie `computePageGraph` und der globale
 * Schritt von `computeConnectivity` (Leitungsenden, Brücken im Symbol, gleiches Potenzial, gleiche
 * Unterbrechungsstelle, gleiche Leistenzuordnung bzw. Brücke), aber ohne Namen und Sortierung und nur über die
 * genannten Anschlüsse. Kosten mit der Größe dieser Netze statt des Projekts. Ein Zufallstest vergleicht beide
 * Rechnungen.
 */
export interface PartialNets {
  /** Netz einer Leitung, eines Knotens oder Verbinders aus dem Ausschnitt. Ohne Namen und Anschlüsse. */
  netOfObject(objectId: EntityId): Net | undefined;
}

export interface NetMembers {
  readonly wireIds: Iterable<EntityId>;
  readonly connectorIds: Iterable<EntityId>;
  readonly pins: Iterable<{ readonly objectId: EntityId; readonly connectionId: string }>;
}

/**
 * `members` muss abgeschlossen sein: zu jedem enthaltenen Netz alle Leitungen, Verbinder und Anschlüsse.
 * Nicht (mehr) vorhandene Objekte werden übergangen.
 */
export function computePartialNets(state: DocumentState, members: NetMembers): PartialNets {
  // Knoten als Zahlen: bei zehntausenden Leitungen kosten zusammengesetzte Textschlüssel zu viel.
  const parent: number[] = [];
  const node = (): number => parent.push(parent.length) - 1;
  const find = (a: number): number => {
    let k = a;
    for (;;) {
      const up = parent[k] ?? k;
      if (up === k) return k;
      const above = parent[up] ?? up;
      parent[k] = above;
      k = above;
    }
  };
  const join = (a: number, b: number): void => {
    const x = find(a);
    const y = find(b);
    if (x !== y) parent[x] = y;
  };
  /** Knoten je Objekt (Leitung, Knoten, Verbinder) bzw. Sammelname (Potenzial, Bezeichnung, Leiste). */
  const named = new Map<string, number>();
  const nodeOf = (key: string): number => {
    let n = named.get(key);
    if (n === undefined) {
      n = node();
      named.set(key, n);
    }
    return n;
  };
  const electrical = new Map<EntityId, boolean>();
  const onElectrical = (pageId: EntityId): boolean => {
    let known = electrical.get(pageId);
    if (known === undefined) {
      known = isElectricalPage(state, pageId);
      electrical.set(pageId, known);
    }
    return known;
  };

  const stripJoin = createStripJoinKey(state);
  /** Knoten je Anschluss eines Symbols. */
  const pinNodes = new Map<EntityId, Map<string, number>>();
  const pinNode = (objectId: EntityId, connectionId: string): number | null => {
    let own = pinNodes.get(objectId);
    if (own === undefined) {
      own = new Map();
      pinNodes.set(objectId, own);
    }
    const known = own.get(connectionId);
    if (known !== undefined) return known;
    const o = state.pageObjects.get(objectId);
    if (o?.kind !== 'symbol' || !onElectrical(o.pageId)) return null;
    const definition = state.projectSymbols.get(o.symbolId)?.definition;
    if (definition === undefined) return null;
    const group = resolveBridgedConnections(definition).find((g) => g.includes(connectionId));
    const result = node();
    for (const id of group ?? [connectionId]) {
      let n = own.get(id);
      if (n === undefined) {
        n = node();
        own.set(id, n);
      }
      join(result, n);
      const ref = o.stripAssignments?.[id];
      if (ref === undefined) continue;
      const strip = stripJoin(ref, stripSideOf(definition, o.stripAssignments, id));
      if (strip !== null) join(n, nodeOf(strip));
    }
    own.set(connectionId, own.get(connectionId) ?? result);
    return result;
  };
  const connectors = new Set<EntityId>();
  const addConnector = (id: EntityId): void => {
    const o = state.pageObjects.get(id);
    if (o === undefined || !onElectrical(o.pageId)) return;
    if (connectors.has(id)) return;
    if (o.kind === 'potentialConnector') join(nodeOf(id), nodeOf(`P ${o.potentialId}`));
    else if (o.kind === 'continuation') join(nodeOf(id), nodeOf(`C ${o.name.trim()}`));
    else return;
    connectors.add(id);
  };
  const endNode = (end: WireEnd): number | null => {
    switch (end.type) {
      case 'free':
        return null;
      case 'connection':
        return pinNode(end.objectId, end.connectionId);
      case 'junction':
        return nodeOf(end.objectId);
      case 'connector':
        addConnector(end.objectId);
        return nodeOf(end.objectId);
    }
  };

  const wires = new Set<EntityId>();
  const junctions = new Set<EntityId>();
  for (const id of members.wireIds) {
    const w = state.pageObjects.get(id);
    if (w?.kind !== 'wire' || !onElectrical(w.pageId)) continue;
    wires.add(id);
    const own = nodeOf(id);
    for (const end of [w.from, w.to]) {
      const other = endNode(end);
      if (other !== null) join(own, other);
      if (end.type === 'junction') junctions.add(end.objectId);
    }
  }
  for (const id of members.connectorIds) addConnector(id);
  for (const pin of members.pins) pinNode(pin.objectId, pin.connectionId);

  interface Building {
    readonly wireIds: EntityId[];
    readonly potentialIds: Set<EntityId>;
  }
  const byRoot = new Map<number, Building>();
  const building = (id: EntityId): Building => {
    const root = find(nodeOf(id));
    let net = byRoot.get(root);
    if (net === undefined) {
      net = { wireIds: [], potentialIds: new Set() };
      byRoot.set(root, net);
    }
    return net;
  };
  for (const id of wires) building(id).wireIds.push(id);
  for (const id of connectors) {
    const o = state.pageObjects.get(id);
    const net = building(id);
    if (o?.kind === 'potentialConnector' && state.potentials.has(o.potentialId)) {
      net.potentialIds.add(o.potentialId);
    }
  }
  for (const id of junctions) building(id);

  const natural = createNaturalCompare();
  const name = (id: EntityId): string => state.potentials.get(id)?.name ?? '';
  const nets = new Map<number, Net>();
  return {
    netOfObject(objectId) {
      const own = named.get(objectId);
      if (own === undefined) return undefined;
      const root = find(own);
      const source = byRoot.get(root);
      if (source === undefined) return undefined;
      let net = nets.get(root);
      if (net === undefined) {
        net = {
          index: nets.size,
          name: '',
          nameSource: 'derived',
          pins: [],
          wireIds: source.wireIds,
          junctionIds: [],
          connectorIds: [],
          potentialIds: [...source.potentialIds].sort((a, b) => natural(name(a), name(b))),
          propagatedPotentialIds: [],
          pageIds: [],
        };
        nets.set(root, net);
      }
      return net;
    },
  };
}
