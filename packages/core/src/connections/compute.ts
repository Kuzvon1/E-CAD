import type { DocumentState } from '../contracts/commands';
import type {
  ComputeConnections,
  ConnectionEndpoint,
  DerivedConnection,
  DerivedConnectionModel,
} from '../contracts/connections';
import type { ConnectivityModel } from '../contracts/connectivity';
import type { EntityId } from '../contracts/document';
import type { StripPinRef } from '../contracts/terminals';
import type { CrossSection, WireColor, WireEnd, WireObject } from '../contracts/wiring';
import { compareStrings, createNaturalCompare } from '../connectivity/natural';
import type { NaturalCompare } from '../connectivity/natural';
import { createFirstRepresentation, stripPinKey } from '../connectivity/strip';
import { isElectricalPage } from '../rules/discipline';
import { getOrderedPages } from '../titleblock/pageOrder';
import { createEndpointKeyer } from './endpointKey';

/**
 * Punkt-zu-Punkt-Verbindungen (Contract connections.ts, ADR 0030). Rein, deterministisch, auf Anforderung.
 *
 * Ablauf:
 * 1. Leitungskomponenten: Union-Find über Leitungen, verbunden nur über Knoten und gepaarte
 *    Unterbrechungsstellen (gleiche getrimmte Bezeichnung mindestens zweimal im Projekt). Symbolanschlüsse,
 *    Potenzialverbinder, ungepaarte Unterbrechungsstellen und freie Enden sind Endpunkte.
 * 2. Je Komponente ein Graph: Durchgangsknoten (Knoten, gepaarte Unterbrechungsstelle) und Endpunkte
 *    (gleicher Endpunkt in einer Komponente = ein Knoten). Tiefensuche ab dem kleinsten Endpunkt; Nachbarn
 *    nach dem kleinsten Endpunkt, der über sie (ohne schon besuchte Knoten) erreichbar ist. Endpunkte sind
 *    keine Durchgänge. Leitungen zu schon besuchten Knoten schließen einen Kreis (`meshWireIds`).
 * 3. Aufeinanderfolgende Endpunkte der Vorordnung bilden je eine Verbindung; ihre Leitungen = Pfad im
 *    Suchbaum.
 * 4. Brücken: je benachbartem Paar (Leistenreihenfolge) eine Verbindung `bridge`.
 *
 * IDs entscheiden nur bei völligem Gleichstand (z. B. zwei parallele Leitungen zwischen denselben
 * Endpunkten).
 */

class UnionFind {
  private readonly parent: Int32Array;
  constructor(n: number) {
    this.parent = new Int32Array(n);
    for (let i = 0; i < n; i++) this.parent[i] = i;
  }
  find(a: number): number {
    let r = a;
    while (this.parent[r] !== r) r = this.parent[r] ?? r;
    let c = a;
    while (this.parent[c] !== r) {
      const next = this.parent[c] ?? r;
      this.parent[c] = r;
      c = next;
    }
    return r;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

/** Ende einer Leitung: Durchgangsknoten (`pass`) oder Endpunkt mit Identität. */
type EndInfo =
  | { readonly type: 'pass'; readonly key: string }
  | { readonly type: 'endpoint'; readonly id: string; readonly endpoint: ConnectionEndpoint };

interface Vertex {
  readonly endpoint: ConnectionEndpoint | null;
  /** Sortierschlüssel (nur Endpunkte). */
  readonly key: string;
  /** Kanten: [Leitungsindex in der Komponente, Nachbar]. */
  readonly edges: [number, number][];
}

interface Draft {
  readonly from: ConnectionEndpoint;
  readonly to: ConnectionEndpoint;
  readonly fromKey: string;
  readonly toKey: string;
  readonly wires: readonly WireObject[];
  readonly kind: 'wire' | 'bridge';
  readonly bridgeId: EntityId | null;
  readonly pageIds: readonly EntityId[];
  readonly netIndex: number;
  /** Sortierung: Brücken nach (Leiste, Ebene, Position). */
  readonly bridgeSort: readonly [string, number, number] | null;
}

/** Element an Position `i` (Indizes stammen aus derselben Berechnung; Fehlen ist ein Programmfehler). */
function at<T>(xs: readonly T[], i: number): T {
  const x = xs[i];
  if (x === undefined) throw new Error(`computeConnections: Index ${String(i)}`);
  return x;
}

const isLate = (e: ConnectionEndpoint): boolean => e.type === 'potential' || e.type === 'open';

function endpointOfVertex(v: Vertex): ConnectionEndpoint {
  if (v.endpoint === null) throw new Error('computeConnections: Durchgangsknoten als Endpunkt');
  return v.endpoint;
}

/** Richtung nach ADR 0030: `from` = kleinerer Schlüssel; Potenzialverbinder und offene Enden immer `to`. */
function orient(
  a: { e: ConnectionEndpoint; key: string; id: string },
  b: { e: ConnectionEndpoint; key: string; id: string },
  nat: NaturalCompare,
): boolean {
  const la = isLate(a.e);
  const lb = isLate(b.e);
  if (la !== lb) return lb; // a zuerst, wenn b spät ist
  const c = nat(a.key, b.key) || compareStrings(a.id, b.id);
  return c <= 0;
}

function endpointIdentity(e: ConnectionEndpoint): string {
  switch (e.type) {
    case 'pin':
      return `P\n${e.pin.objectId}\n${e.pin.connectionId}`;
    case 'stripPin':
      return `S\n${e.entryId}\n${String(e.level)}`;
    case 'potential':
      return `V\n${e.connectorId}`;
    case 'open':
      return `O\n${e.objectId}`;
  }
}

/**
 * `computeConnections` in Schritten (ADR 0076): gibt zwischen Seiten, Komponenten und Brücken die Kontrolle
 * ab, damit die Berichtsberechnung die Oberfläche nicht anhält. Ergebnis wie am Stück.
 */
export function* computeConnectionsSteps(
  state: DocumentState,
  connectivity: ConnectivityModel,
): Generator<undefined, DerivedConnectionModel, undefined> {
  const nat = createNaturalCompare();
  const keyOf = createEndpointKeyer(state);
  const pages = getOrderedPages(state);
  const pageRank = new Map<EntityId, number>();
  pages.forEach((p, i) => pageRank.set(p.id, i));

  // Leitungen in Seitenbaum-Reihenfolge; Unterbrechungsstellen je Bezeichnung zählen.
  const wires: WireObject[] = [];
  const continuationCount = new Map<string, number>();
  for (const p of pages) {
    yield;
    // M11 (ADR 0066): Linien anderer Fachrichtungen sind keine Verbindungen.
    if (!isElectricalPage(state, p.id)) continue;
    for (const id of state.getPageObjectIds(p.id)) {
      const o = state.pageObjects.get(id);
      if (o?.kind === 'wire') wires.push(o);
      else if (o?.kind === 'continuation') {
        const name = o.name.trim();
        continuationCount.set(name, (continuationCount.get(name) ?? 0) + 1);
      }
    }
  }

  const endInfo = (w: WireObject, end: WireEnd, index: 0 | 1): EndInfo => {
    const open = (): EndInfo => ({
      type: 'endpoint',
      id: `F\n${w.id}\n${String(index)}`,
      endpoint: { type: 'open', objectId: w.id },
    });
    switch (end.type) {
      case 'free':
        return open();
      case 'connection': {
        const o = state.pageObjects.get(end.objectId);
        if (o?.kind !== 'symbol') return open();
        const endpoint: ConnectionEndpoint = {
          type: 'pin',
          pin: { objectId: end.objectId, connectionId: end.connectionId },
        };
        return { type: 'endpoint', id: endpointIdentity(endpoint), endpoint };
      }
      case 'junction':
        return state.pageObjects.get(end.objectId)?.kind === 'junction'
          ? { type: 'pass', key: `J\n${end.objectId}` }
          : open();
      case 'connector': {
        const o = state.pageObjects.get(end.objectId);
        if (o?.kind === 'potentialConnector') {
          const endpoint: ConnectionEndpoint = {
            type: 'potential',
            connectorId: o.id,
            potentialId: o.potentialId,
          };
          return { type: 'endpoint', id: endpointIdentity(endpoint), endpoint };
        }
        if (o?.kind === 'continuation') {
          const name = o.name.trim();
          if ((continuationCount.get(name) ?? 0) >= 2) return { type: 'pass', key: `C\n${name}` };
          const endpoint: ConnectionEndpoint = { type: 'open', objectId: o.id };
          return { type: 'endpoint', id: endpointIdentity(endpoint), endpoint };
        }
        return open();
      }
    }
  };

  // 1. Komponenten.
  const ends: (readonly [EndInfo, EndInfo])[] = wires.map((w) => [
    endInfo(w, w.from, 0),
    endInfo(w, w.to, 1),
  ]);
  yield;
  const uf = new UnionFind(wires.length);
  const firstOfPass = new Map<string, number>();
  ends.forEach((pair, i) => {
    for (const e of pair) {
      if (e.type !== 'pass') continue;
      const f = firstOfPass.get(e.key);
      if (f === undefined) firstOfPass.set(e.key, i);
      else uf.union(f, i);
    }
  });
  const components = new Map<number, number[]>();
  for (let i = 0; i < wires.length; i++) {
    const r = uf.find(i);
    const list = components.get(r);
    if (list === undefined) components.set(r, [i]);
    else list.push(i);
  }

  const drafts: Draft[] = [];
  const meshWireIds: EntityId[] = [];
  const danglingComponents: EntityId[][] = [];
  const keyCache = new Map<string, string>();
  const cachedKey = (id: string, e: ConnectionEndpoint): string => {
    let k = keyCache.get(id);
    if (k === undefined) {
      k = keyOf(e);
      keyCache.set(id, k);
    }
    return k;
  };

  const netOf = (wireId: EntityId): number => connectivity.netOfObject(wireId)?.index ?? -1;
  const pagesOf = (ws: readonly WireObject[]): EntityId[] => {
    const out: EntityId[] = [];
    for (const w of ws) if (!out.includes(w.pageId)) out.push(w.pageId);
    if (out.length > 1) out.sort((a, b) => (pageRank.get(a) ?? 0) - (pageRank.get(b) ?? 0));
    return out;
  };

  for (const members of components.values()) {
    yield;
    // 2. Graph der Komponente.
    const vertexOf = new Map<string, number>();
    const vertices: Vertex[] = [];
    const vertex = (e: EndInfo): number => {
      const id = e.type === 'pass' ? e.key : e.id;
      let v = vertexOf.get(id);
      if (v === undefined) {
        v = vertices.length;
        vertexOf.set(id, v);
        vertices.push(
          e.type === 'pass'
            ? { endpoint: null, key: '', edges: [] }
            : { endpoint: e.endpoint, key: cachedKey(e.id, e.endpoint), edges: [] },
        );
      }
      return v;
    };
    const vertexIds: string[] = [];
    members.forEach((wi, local) => {
      const pair = ends[wi];
      if (pair === undefined) return;
      const a = vertex(pair[0]);
      const b = vertex(pair[1]);
      vertices[a]?.edges.push([local, b]);
      if (a !== b) vertices[b]?.edges.push([local, a]);
    });
    for (const [id, v] of vertexOf) vertexIds[v] = id;
    const wireAt = (local: number): WireObject => at(wires, at(members, local));
    const compareVertices = (a: number, b: number): number =>
      nat(vertices[a]?.key ?? '', vertices[b]?.key ?? '') ||
      compareStrings(vertexIds[a] ?? '', vertexIds[b] ?? '');

    let root = -1;
    for (let v = 0; v < vertices.length; v++) {
      if ((vertices[v]?.endpoint ?? null) === null) continue;
      if (root < 0 || compareVertices(v, root) < 0) root = v;
    }
    const endpointCount = vertices.reduce((n, v) => n + (v.endpoint === null ? 0 : 1), 0);
    if (endpointCount < 2) {
      danglingComponents.push(members.map((i) => wires[i]?.id ?? '').sort(compareStrings));
      if (root < 0) continue;
    }

    // Tiefensuche.
    const visited = new Uint8Array(vertices.length);
    const usedEdge = new Uint8Array(members.length);
    const parentEdge = new Int32Array(vertices.length).fill(-1);
    const parent = new Int32Array(vertices.length).fill(-1);
    const depth = new Int32Array(vertices.length);
    const order: number[] = [];
    /** Kleinster Endpunkt, der über `start` ohne besuchte Knoten und ohne `from` erreichbar ist. */
    const reachMin = (start: number, from: number): number => {
      if (vertices[start]?.endpoint !== null) return start;
      let best = -1;
      const seen = new Set<number>([start, from]);
      const stack = [start];
      for (let v = stack.pop(); v !== undefined; v = stack.pop()) {
        const vx = vertices[v];
        if (vx === undefined) continue;
        if (vx.endpoint !== null) {
          if (best < 0 || compareVertices(v, best) < 0) best = v;
          continue;
        }
        for (const [, n] of vx.edges) {
          if (seen.has(n) || visited[n] === 1) continue;
          seen.add(n);
          stack.push(n);
        }
      }
      return best;
    };
    /** Kanten eines Knotens zu unbesuchten Nachbarn in Schlüsselreihenfolge. */
    const sortedEdges = (v: number): [number, number][] => {
      const edges = (vertices[v]?.edges ?? []).filter(([e, n]) => usedEdge[e] === 0 && n !== v);
      if (edges.length < 2) return edges;
      const keyed = edges.map((edge) => ({ edge, min: reachMin(edge[1], v) }));
      keyed.sort(
        (a, b) =>
          (a.min < 0 ? (b.min < 0 ? 0 : 1) : b.min < 0 ? -1 : compareVertices(a.min, b.min)) ||
          compareStrings(wireAt(a.edge[0]).id, wireAt(b.edge[0]).id),
      );
      return keyed.map((k) => k.edge);
    };

    interface Frame {
      readonly v: number;
      readonly edges: [number, number][];
      i: number;
    }
    visited[root] = 1;
    order.push(root);
    const stack: Frame[] = [{ v: root, edges: sortedEdges(root), i: 0 }];
    let rootExpanded = false;
    while (stack.length > 0) {
      const f = at(stack, stack.length - 1);
      if (f.i >= f.edges.length) {
        stack.pop();
        continue;
      }
      const edge = at(f.edges, f.i++);
      const [e, n] = edge;
      if (usedEdge[e] === 1) continue;
      if (f.v === root && rootExpanded) continue; // Endpunkte sind keine Durchgänge
      usedEdge[e] = 1;
      if (visited[n] === 1) {
        meshWireIds.push(wireAt(e).id);
        continue;
      }
      if (f.v === root) rootExpanded = true;
      visited[n] = 1;
      parent[n] = f.v;
      parentEdge[n] = e;
      depth[n] = (depth[f.v] ?? 0) + 1;
      order.push(n);
      if (vertices[n]?.endpoint === null) stack.push({ v: n, edges: sortedEdges(n), i: 0 });
    }
    // Selbstschleifen und nicht genutzte Leitungen (z. B. weitere Leitungen am Startpunkt) schließen Kreise.
    for (let e = 0; e < members.length; e++) {
      if (usedEdge[e] === 0) meshWireIds.push(wireAt(e).id);
    }

    // 3. Verbindungen.
    const sequence = order.filter((v) => vertices[v]?.endpoint !== null);
    for (let s = 0; s + 1 < sequence.length; s++) {
      const a = at(sequence, s);
      const b = at(sequence, s + 1);
      const up: number[] = [];
      const down: number[] = [];
      let x = a;
      let y = b;
      while ((depth[x] ?? 0) > (depth[y] ?? 0)) {
        up.push(parentEdge[x] ?? 0);
        x = parent[x] ?? 0;
      }
      while ((depth[y] ?? 0) > (depth[x] ?? 0)) {
        down.push(parentEdge[y] ?? 0);
        y = parent[y] ?? 0;
      }
      while (x !== y) {
        up.push(parentEdge[x] ?? 0);
        x = parent[x] ?? 0;
        down.push(parentEdge[y] ?? 0);
        y = parent[y] ?? 0;
      }
      const path = [...up, ...down.reverse()].map(wireAt);
      const va = at(vertices, a);
      const vb = at(vertices, b);
      const ea = { e: endpointOfVertex(va), key: va.key, id: vertexIds[a] ?? '' };
      const eb = { e: endpointOfVertex(vb), key: vb.key, id: vertexIds[b] ?? '' };
      const forward = orient(ea, eb, nat);
      const [from, to] = forward ? [ea, eb] : [eb, ea];
      const ordered = forward ? path : [...path].reverse();
      drafts.push({
        from: from.e,
        to: to.e,
        fromKey: from.key,
        toKey: to.key,
        wires: ordered,
        kind: 'wire',
        bridgeId: null,
        pageIds: pagesOf(ordered),
        netIndex: ordered[0] === undefined ? -1 : netOf(ordered[0].id),
        bridgeSort: null,
      });
    }
  }

  // 4. Brücken.
  const firstRep = createFirstRepresentation(state, pageRank);
  const stripKeys = new Map<EntityId, string>();
  for (const bridge of [...state.terminalBridges.values()].sort((a, b) =>
    compareStrings(a.id, b.id),
  )) {
    yield;
    const strip = state.terminalStrips.get(bridge.stripId);
    if (strip === undefined) continue;
    const positions = new Map<EntityId, number>();
    state.getStripEntryIds(strip.id).forEach((id, i) => positions.set(id, i));
    const entries = bridge.entryIds
      .filter((id) => positions.has(id))
      .sort((a, b) => (positions.get(a) ?? 0) - (positions.get(b) ?? 0));
    let stripKey = stripKeys.get(strip.id);
    if (stripKey === undefined) {
      stripKey = keyOf({ type: 'stripPin', entryId: entries[0] ?? '', level: bridge.level });
      stripKey = stripKey.slice(0, Math.max(0, stripKey.lastIndexOf(':')));
      stripKeys.set(strip.id, stripKey);
    }
    const endpointOf = (entryId: EntityId) => {
      const ref: StripPinRef = { entryId, level: bridge.level };
      const rep = firstRep(ref);
      const e: ConnectionEndpoint =
        rep === undefined
          ? { type: 'stripPin', entryId, level: bridge.level }
          : { type: 'pin', pin: rep.pin };
      const id = endpointIdentity(e);
      return { e, id, key: cachedKey(id, e), ref };
    };
    for (let i = 0; i + 1 < entries.length; i++) {
      const a = endpointOf(at(entries, i));
      const b = endpointOf(at(entries, i + 1));
      const forward = orient(a, b, nat);
      const [from, to] = forward ? [a, b] : [b, a];
      const pageIds: EntityId[] = [];
      for (const ref of [from.ref, to.ref]) {
        for (const u of state.getStripEntryUsage(ref.entryId)) {
          if (u.level !== ref.level) continue;
          const o = state.pageObjects.get(u.objectId);
          if (o !== undefined && !pageIds.includes(o.pageId)) pageIds.push(o.pageId);
        }
      }
      pageIds.sort((x, y) => (pageRank.get(x) ?? 0) - (pageRank.get(y) ?? 0));
      let netIndex = -1;
      for (const ep of [from.e, to.e]) {
        if (netIndex < 0 && ep.type === 'pin') {
          netIndex = connectivity.netOfPin(ep.pin.objectId, ep.pin.connectionId)?.index ?? -1;
        }
      }
      drafts.push({
        from: from.e,
        to: to.e,
        fromKey: from.key,
        toKey: to.key,
        wires: [],
        kind: 'bridge',
        bridgeId: bridge.id,
        pageIds,
        netIndex,
        bridgeSort: [stripKey, bridge.level, positions.get(at(entries, i)) ?? 0],
      });
    }
  }

  // Sortierung: Leitungsverbindungen nach (Seite der ersten Leitung, von, nach), dann Brücken.
  const firstRank = (d: Draft): number =>
    d.wires[0] === undefined ? Number.MAX_SAFE_INTEGER : (pageRank.get(d.wires[0].pageId) ?? 0);
  // Je Seite sortieren und dazwischen abgeben (ADR 0076): dieselbe Reihenfolge wie in einem Stück.
  const wireDrafts = new Map<number, Draft[]>();
  const bridgeDrafts: { readonly draft: Draft; readonly sort: NonNullable<Draft['bridgeSort']> }[] =
    [];
  for (const draft of drafts) {
    if (draft.bridgeSort !== null) {
      bridgeDrafts.push({ draft, sort: draft.bridgeSort });
      continue;
    }
    const rank = firstRank(draft);
    const list = wireDrafts.get(rank);
    if (list === undefined) wireDrafts.set(rank, [draft]);
    else list.push(draft);
  }
  const sorted: Draft[] = [];
  for (const rank of [...wireDrafts.keys()].sort((x, y) => x - y)) {
    yield;
    const list = wireDrafts.get(rank) ?? [];
    list.sort(
      (x, y) =>
        nat(x.fromKey, y.fromKey) ||
        nat(x.toKey, y.toKey) ||
        compareStrings(x.wires[0]?.id ?? '', y.wires[0]?.id ?? ''),
    );
    for (const draft of list) sorted.push(draft);
  }
  yield;
  bridgeDrafts.sort(
    (x, y) =>
      nat(x.sort[0], y.sort[0]) ||
      x.sort[1] - y.sort[1] ||
      x.sort[2] - y.sort[2] ||
      compareStrings(x.draft.bridgeId ?? '', y.draft.bridgeId ?? ''),
  );
  for (const { draft } of bridgeDrafts) sorted.push(draft);

  yield;
  // Attribute und Adern.
  const coreConflicts: { connectionIndex: number; coreIds: EntityId[] }[] = [];
  const connections: DerivedConnection[] = sorted.map((d, index) => {
    let number = '';
    let color: WireColor | null = null;
    let crossSection: CrossSection | null = null;
    const coreIds: EntityId[] = [];
    for (const w of d.wires) {
      if (number === '' && w.attributes.number !== '') number = w.attributes.number;
      color ??= w.attributes.color;
      crossSection ??= w.attributes.crossSection;
      const core = w.cableCoreId;
      if (core !== undefined && !coreIds.includes(core)) coreIds.push(core);
    }
    const cableCoreId = coreIds[0] ?? null;
    if (coreIds.length > 1) coreConflicts.push({ connectionIndex: index, coreIds });
    if (cableCoreId !== null) {
      const core = state.cableCores.get(cableCoreId);
      color ??= core?.color ?? null;
      crossSection ??= core?.crossSection ?? null;
    }
    return {
      index,
      kind: d.kind,
      from: d.from,
      to: d.to,
      wireIds: d.wires.map((w) => w.id),
      bridgeId: d.bridgeId,
      number,
      color,
      crossSection,
      cableCoreId,
      netIndex: d.netIndex,
      pageIds: d.pageIds,
    };
  });

  return createModel(
    state,
    connectivity,
    connections,
    coreConflicts,
    meshWireIds,
    danglingComponents,
  );
}

/** Contract `ComputeConnections`. */
export const computeConnections: ComputeConnections = (state, connectivity) => {
  const steps = computeConnectionsSteps(state, connectivity);
  for (;;) {
    const next = steps.next();
    if (next.done === true) return next.value;
  }
};

function createModel(
  state: DocumentState,
  connectivity: ConnectivityModel,
  connections: readonly DerivedConnection[],
  coreConflicts: DerivedConnectionModel['coreConflicts'],
  meshWireIds: EntityId[],
  danglingComponents: (readonly EntityId[])[],
): DerivedConnectionModel {
  let byPin: Map<string, number[]> | null = null;
  let byStripPin: Map<string, number[]> | null = null;
  let byCore: Map<EntityId, number[]> | null = null;
  const add = <K>(map: Map<K, number[]>, key: K, index: number): void => {
    const list = map.get(key);
    if (list === undefined) map.set(key, [index]);
    else if (list[list.length - 1] !== index) list.push(index);
  };
  const pinKey = (objectId: EntityId, connectionId: string): string =>
    `${objectId}\n${connectionId}`;
  const EMPTY: readonly number[] = [];
  danglingComponents.sort((a, b) => compareStrings(a[0] ?? '', b[0] ?? ''));
  meshWireIds.sort(compareStrings);
  return {
    revision: connectivity.revision,
    connections,
    connectionsOfPin(objectId, connectionId) {
      if (byPin === null) {
        byPin = new Map();
        for (const c of connections) {
          for (const e of [c.from, c.to]) {
            if (e.type === 'pin') add(byPin, pinKey(e.pin.objectId, e.pin.connectionId), c.index);
          }
        }
      }
      return byPin.get(pinKey(objectId, connectionId)) ?? EMPTY;
    },
    connectionsOfStripPin(entryId, level) {
      if (byStripPin === null) {
        byStripPin = new Map();
        for (const c of connections) {
          for (const e of [c.from, c.to]) {
            if (e.type === 'stripPin') {
              add(byStripPin, stripPinKey({ entryId: e.entryId, level: e.level }), c.index);
            } else if (e.type === 'pin') {
              const o = state.pageObjects.get(e.pin.objectId);
              const ref =
                o?.kind === 'symbol' ? o.stripAssignments?.[e.pin.connectionId] : undefined;
              if (ref !== undefined) add(byStripPin, stripPinKey(ref), c.index);
            }
          }
        }
      }
      return byStripPin.get(stripPinKey({ entryId, level })) ?? EMPTY;
    },
    connectionsOfCore(coreId) {
      if (byCore === null) {
        byCore = new Map();
        for (const c of connections) {
          for (const id of c.wireIds) {
            const w = state.pageObjects.get(id);
            if (w?.kind === 'wire' && w.cableCoreId !== undefined)
              add(byCore, w.cableCoreId, c.index);
          }
        }
      }
      return byCore.get(coreId) ?? EMPTY;
    },
    coreConflicts,
    meshWireIds,
    danglingComponents,
  };
}
