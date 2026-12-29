import type { DocumentState } from '../contracts/commands';
import type { SymbolInstanceObject } from '../contracts/device';
import { BuiltinIds } from '../contracts/document';
import type { EntityId, PageObject } from '../contracts/document';
import type { Box, Point } from '../contracts/geometry';
import type {
  PlacementPart,
  PlacementWiringLookup,
  PlacementWiringPlan,
  PlanPlacementWiring,
  PlannedAnchor,
  PlannedConnection,
  PotentialKey,
  WireCut,
  WireInsertion,
} from '../contracts/placementWiring';
import type { ProjectSymbol, SymbolDefinition } from '../contracts/symbol';
import type { WireDirection, WireEnd, WireObject } from '../contracts/wiring';
import { boxExpand } from '../geometry/box';
import { isElectricalPage } from '../rules/discipline';
import { layoutSymbolInstance } from '../symbols/layout';
import { transformSymbolDirection, transformSymbolPoint } from '../symbols/transform';
import { approximateTextMetrics } from '../text/metrics';
import { stateLookup } from './anchors';
import { connectorGraphicBounds } from './layout';
import { resolveOppositePins } from './oppositePins';
import { connectedPins } from './placementLookup';
import { viewWirePoints } from './routeRequest';

/**
 * Plan für „Symbol in eine Leitung setzen“ (ADR 0082) und „fluchtende Anschlüsse verbinden“ (ADR 0083).
 * Contract `PlanPlacementWiring`: rein, ändert nichts, lehnt nie ab. Vorschau und Befehl rufen dieselbe
 * Funktion auf. Im Zweifel bleibt ein Anschluss offen.
 */

/** Zuschlag der Suchfläche; danach wird exakt geprüft. */
const SearchPad = 200;
/** Suchlängen in Abgangsrichtung; die letzte reicht weiter als jede Seite. */
const Reaches = [4_000, 16_000, 64_000, 10_000_000] as const;

const same = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

/** Liegt `p` auf der (auch schrägen) Strecke a–b? */
function onSegment(p: Point, a: Point, b: Point): boolean {
  if ((b.x - a.x) * (p.y - a.y) !== (b.y - a.y) * (p.x - a.x)) return false;
  return (
    p.x >= Math.min(a.x, b.x) &&
    p.x <= Math.max(a.x, b.x) &&
    p.y >= Math.min(a.y, b.y) &&
    p.y <= Math.max(a.y, b.y)
  );
}

function onPolyline(p: Point, points: readonly Point[]): boolean {
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (a !== undefined && b !== undefined && onSegment(p, a, b)) return true;
  }
  return false;
}

/** Berührt oder kreuzt die Strecke c–d die achsparallele Strecke a–b? */
function touchesAxisSegment(a: Point, b: Point, c: Point, d: Point): boolean {
  const o = (p: Point, q: Point, r: Point): number =>
    Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const o1 = o(a, b, c);
  const o2 = o(a, b, d);
  const o3 = o(c, d, a);
  const o4 = o(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  return (
    (o1 === 0 && onSegment(c, a, b)) ||
    (o2 === 0 && onSegment(d, a, b)) ||
    (o3 === 0 && onSegment(a, c, d)) ||
    (o4 === 0 && onSegment(b, c, d))
  );
}

/** Liegt die Box auf dem offenen Inneren der achsparallelen Strecke a–b (Rand quer zählt mit)? */
function boxBetween(box: Box, a: Point, b: Point): boolean {
  if (a.x === b.x) {
    return (
      box.minX <= a.x &&
      box.maxX >= a.x &&
      box.maxY > Math.min(a.y, b.y) &&
      box.minY < Math.max(a.y, b.y)
    );
  }
  return (
    box.minY <= a.y &&
    box.maxY >= a.y &&
    box.maxX > Math.min(a.x, b.x) &&
    box.minX < Math.max(a.x, b.x)
  );
}

// --- Anschlüsse -------------------------------------------------------------------------------------

interface PartAnchor {
  readonly part: PlacementPart;
  readonly connectionId: string | null;
  readonly position: Point;
  readonly direction: WireDirection;
}

function partAnchors(part: PlacementPart): PartAnchor[] {
  if (part.kind !== 'symbol') {
    return [{ part, connectionId: null, position: part.position, direction: part.direction }];
  }
  return part.definition.connections.map((c) => ({
    part,
    connectionId: c.id,
    position: transformSymbolPoint(c.position, part.placement),
    direction: transformSymbolDirection(c.direction, part.placement),
  }));
}

const anchorKey = (a: PartAnchor): string => `${a.part.ref}\n${a.connectionId ?? ''}`;

const byPlace = (a: PartAnchor, b: PartAnchor): number =>
  a.position.y - b.position.y ||
  a.position.x - b.position.x ||
  (a.direction < b.direction ? -1 : a.direction > b.direction ? 1 : 0);

// --- Grafikflächen ----------------------------------------------------------------------------------

const symbolBoxes = new WeakMap<SymbolInstanceObject, { symbol: ProjectSymbol; box: Box }>();

function graphicBox(
  instance: Parameters<typeof layoutSymbolInstance>[0],
  symbol: ProjectSymbol | SymbolDefinition,
): Box {
  return layoutSymbolInstance(instance, symbol, {}, approximateTextMetrics).graphicBounds;
}

function objectBox(state: DocumentState, o: PageObject): Box | null {
  switch (o.kind) {
    case 'symbol': {
      const symbol = state.projectSymbols.get(o.symbolId);
      if (symbol === undefined) return null;
      let known = symbolBoxes.get(o);
      if (known?.symbol !== symbol) {
        known = { symbol, box: graphicBox(o, symbol) };
        symbolBoxes.set(o, known);
      }
      return known.box;
    }
    case 'potentialConnector':
      return connectorGraphicBounds(o, state.potentials.get(o.potentialId)?.type);
    case 'continuation':
      return connectorGraphicBounds(o);
    default:
      return null;
  }
}

function partBox(state: DocumentState, part: PlacementPart): Box {
  switch (part.kind) {
    case 'symbol':
      return graphicBox(
        { ...part.placement, connectionNames: {}, textPlacements: {} },
        part.definition,
      );
    case 'potentialConnector':
      return connectorGraphicBounds(
        { kind: part.kind, position: part.position, direction: part.direction },
        state.potentials.get(part.potential)?.type,
      );
    case 'continuation':
      return connectorGraphicBounds({
        kind: part.kind,
        position: part.position,
        direction: part.direction,
      });
  }
}

// --- Potenziale -------------------------------------------------------------------------------------

/** Knoten gleicher Leitfähigkeit mit den Potenzialen und deren Herkunft (Netz). */
class Groups {
  private readonly parent = new Map<string, string>();
  private readonly potentials = new Map<string, ReadonlySet<PotentialKey>>();
  private readonly origins = new Map<string, ReadonlySet<string>>();

  has(key: string): boolean {
    return this.parent.has(key);
  }

  add(key: string, potentials: Iterable<PotentialKey> = []): string {
    if (!this.parent.has(key)) {
      this.parent.set(key, key);
      const set = new Set(potentials);
      this.potentials.set(key, set);
      this.origins.set(key, new Set(set.size === 0 ? [] : [key]));
    }
    return key;
  }

  private find(key: string): string {
    let k = key;
    for (let p = this.parent.get(k); p !== undefined && p !== k; p = this.parent.get(k)) k = p;
    return k;
  }

  private merge(into: string, from: string): void {
    this.parent.set(from, into);
    this.potentials.set(
      into,
      new Set([...(this.potentials.get(into) ?? []), ...(this.potentials.get(from) ?? [])]),
    );
    this.origins.set(
      into,
      new Set([...(this.origins.get(into) ?? []), ...(this.origins.get(from) ?? [])]),
    );
  }

  /** Verbindet zwei Gruppen, wenn zusammen höchstens ein Potenzial vorkommt. */
  join(a: string, b: string): boolean {
    const x = this.find(a);
    const y = this.find(b);
    if (x === y) return true;
    const union = new Set([...(this.potentials.get(x) ?? []), ...(this.potentials.get(y) ?? [])]);
    if (union.size > 1) return false;
    this.merge(x, y);
    return true;
  }

  /**
   * Legt die Potenziale einer aufgetrennten Leitung auf einen Anschluss. Abgelehnt, wenn die Gruppe danach
   * Potenziale verschiedener Herkunft hätte, die zusammen mehr als eines sind.
   */
  feed(key: string, origin: string, potentials: ReadonlySet<PotentialKey>): boolean {
    if (potentials.size === 0) return true;
    const root = this.find(key);
    const union = new Set([...(this.potentials.get(root) ?? []), ...potentials]);
    const origins = new Set([...(this.origins.get(root) ?? []), origin]);
    if (union.size > 1 && origins.size > 1) return false;
    this.potentials.set(root, union);
    this.origins.set(root, origins);
    return true;
  }
}

/** Netz einer Leitung aus dem Zustand: Potenziale und eine stabile Kennung. */
function wireSource(
  lookup: PlacementWiringLookup,
  wire: WireObject,
): { readonly origin: string; readonly potentials: ReadonlySet<PotentialKey> } {
  const state = lookup.state;
  const seen = new Set<EntityId>([wire.id]);
  const queue = [wire];
  let potentials: ReadonlySet<PotentialKey> | null = null;
  // Die Warteschlange wächst beim Durchlaufen; `for-of` sieht die neuen Einträge.
  for (const w of queue) {
    for (const end of [w.from, w.to]) {
      if (end.type === 'connection') {
        potentials ??= lookup.potentialsOfPin(end.objectId, end.connectionId);
      } else if (end.type === 'connector') {
        potentials ??= lookup.potentialsOfConnector(end.objectId);
      } else if (end.type === 'junction') {
        for (const id of state.getAttachedWireIds(end.objectId)) {
          const next = state.pageObjects.get(id);
          if (next?.kind === 'wire' && !seen.has(id)) {
            seen.add(id);
            queue.push(next);
          }
        }
      }
    }
  }
  return { origin: `w:${[...seen].sort()[0] ?? wire.id}`, potentials: potentials ?? new Set() };
}

// --- Seite ------------------------------------------------------------------------------------------

interface Wire {
  readonly object: WireObject;
  readonly points: readonly Point[];
}

interface ExistingAnchor {
  readonly object: PageObject;
  readonly end: WireEnd;
  readonly position: Point;
  readonly direction: WireDirection;
}

const symbolAnchors = new WeakMap<
  SymbolInstanceObject,
  { symbol: ProjectSymbol; anchors: readonly ExistingAnchor[] }
>();

function anchorsOf(o: SymbolInstanceObject, symbol: ProjectSymbol): readonly ExistingAnchor[] {
  let known = symbolAnchors.get(o);
  if (known?.symbol !== symbol) {
    known = {
      symbol,
      anchors: symbol.definition.connections.map((c) => ({
        object: o,
        end: { type: 'connection', objectId: o.id, connectionId: c.id },
        position: transformSymbolPoint(c.position, o),
        direction: transformSymbolDirection(c.direction, o),
      })),
    };
    symbolAnchors.set(o, known);
  }
  return known.anchors;
}

interface Around {
  readonly wires: readonly Wire[];
  readonly junctions: readonly (PageObject & { readonly kind: 'junction' })[];
  readonly anchors: readonly ExistingAnchor[];
  readonly boxed: readonly { readonly id: EntityId; readonly box: () => Box | null }[];
}

/** Linienzüge je Zustand: die Vorschau fragt bei jeder Mausbewegung denselben Zustand. */
const wirePointsOfState = new WeakMap<DocumentState, Map<EntityId, readonly Point[]>>();

/** Berührt der Hüllkörper eines Segments die Fläche? */
function runsThrough(points: readonly Point[], box: Box): boolean {
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (a === undefined || b === undefined) continue;
    if (
      Math.min(a.x, b.x) <= box.maxX &&
      Math.max(a.x, b.x) >= box.minX &&
      Math.min(a.y, b.y) <= box.maxY &&
      Math.max(a.y, b.y) >= box.minY
    ) {
      return true;
    }
  }
  return false;
}

interface Scene {
  readonly state: DocumentState;
  around(box: Box): Around;
}

function createScene(
  lookup: PlacementWiringLookup,
  pageId: EntityId,
  ignored: ReadonlySet<EntityId>,
): Scene {
  const state = lookup.state;
  const view = stateLookup(state);
  let points = wirePointsOfState.get(state);
  if (points === undefined) {
    points = new Map();
    wirePointsOfState.set(state, points);
  }
  const cache = points;
  return {
    state,
    around(box) {
      const wires: Wire[] = [];
      const junctions: (PageObject & { readonly kind: 'junction' })[] = [];
      const anchors: ExistingAnchor[] = [];
      const boxed: { id: EntityId; box: () => Box | null }[] = [];
      const area = boxExpand(box, SearchPad);
      // Die Reihenfolge ist ohne Einfluss: jede Entscheidung verlangt Eindeutigkeit oder ein Minimum.
      for (const id of lookup.objectIdsInBox(pageId, area)) {
        if (ignored.has(id)) continue;
        const o = state.pageObjects.get(id);
        if (o?.pageId !== pageId) continue;
        switch (o.kind) {
          case 'wire': {
            let p = cache.get(id);
            if (p === undefined) {
              p = viewWirePoints(view, o);
              cache.set(id, p);
            }
            if (runsThrough(p, area)) wires.push({ object: o, points: p });
            break;
          }
          case 'junction':
            junctions.push(o);
            break;
          case 'symbol': {
            const symbol = state.projectSymbols.get(o.symbolId);
            if (symbol === undefined) break;
            for (const x of anchorsOf(o, symbol)) anchors.push(x);
            boxed.push({ id, box: () => objectBox(state, o) });
            break;
          }
          case 'potentialConnector':
          case 'continuation':
            anchors.push({
              object: o,
              end: { type: 'connector', objectId: o.id },
              position: o.position,
              direction: o.direction,
            });
            boxed.push({ id, box: () => objectBox(state, o) });
            break;
          default:
            break;
        }
      }
      return { wires, junctions, anchors, boxed };
    },
  };
}

const isOpen = (state: DocumentState, layerId: EntityId): boolean => {
  const layer = state.layers.get(layerId);
  return layer !== undefined && layer.visible && !layer.locked;
};

// --- Einsetzen --------------------------------------------------------------------------------------

/** Länge entlang des Linienzugs bis zum Punkt `p` auf Segment `segment`. */
function lengthAt(points: readonly Point[], segment: number, p: Point): number {
  let length = 0;
  for (let i = 0; i < segment; i++) {
    const a = points[i] ?? p;
    const b = points[i + 1] ?? p;
    length += Math.hypot(b.x - a.x, b.y - a.y);
  }
  const a = points[segment] ?? p;
  return length + Math.hypot(p.x - a.x, p.y - a.y);
}

interface Candidate {
  readonly wire: Wire;
  readonly cut: WireCut;
  readonly from: number;
  readonly to: number;
  readonly absorbed: readonly EntityId[];
}

/** Die eine Leitung, in die ein Pol zwischen `p` und `q` gesetzt werden kann, sonst `null`. */
function findCut(
  scene: Scene,
  occupied: (p: Point) => boolean,
  ref: string,
  p: { readonly connectionId: string; readonly position: Point },
  q: { readonly connectionId: string; readonly position: Point },
): Candidate | null {
  const { state } = scene;
  const a = p.position;
  const b = q.position;
  const around = scene.around({
    minX: Math.min(a.x, b.x),
    minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x),
    maxY: Math.max(a.y, b.y),
  });
  if (occupied(a) || occupied(b)) return null;
  if (around.anchors.some((x) => same(x.position, a) || same(x.position, b))) return null;
  const touching = (at: Point): Wire[] => around.wires.filter((w) => onPolyline(at, w.points));
  const absorbed: EntityId[] = [];
  const through = new Set<Wire>();
  for (const w of touching(a)) if (touching(b).includes(w)) through.add(w);
  if (through.size !== 1) return null;
  const [wire] = [...through];
  if (wire === undefined || !isOpen(state, wire.object.layerId)) return null;
  for (const at of [a, b]) {
    const here = touching(at);
    const junctions = around.junctions.filter((j) => same(j.position, at));
    const junction = junctions[0];
    if (junction === undefined) {
      if (here.length !== 1) return null;
      // Ein Ende genau am Anschluss muss frei sein.
      const first = wire.points[0];
      const last = wire.points[wire.points.length - 1];
      if (first !== undefined && same(first, at) && wire.object.from.type !== 'free') return null;
      if (last !== undefined && same(last, at) && wire.object.to.type !== 'free') return null;
      continue;
    }
    if (junctions.length !== 1 || !isOpen(state, junction.layerId)) return null;
    const attached = new Set(state.getAttachedWireIds(junction.id));
    // Alle Leitungen an dieser Stelle gehören zum Knoten und enden dort.
    for (const w of here) {
      const ends = [w.points[0], w.points[w.points.length - 1]].filter(
        (e) => e !== undefined && same(e, at),
      );
      if (!attached.has(w.object.id) || ends.length === 0) return null;
      if (!isOpen(state, w.object.layerId)) return null;
    }
    if (here.length !== attached.size) return null;
    absorbed.push(junction.id);
  }
  const pts = wire.points;
  let segment = -1;
  for (let i = 0; i + 1 < pts.length; i++) {
    const s = pts[i];
    const t = pts[i + 1];
    if (s !== undefined && t !== undefined && onSegment(a, s, t) && onSegment(b, s, t)) {
      segment = i;
      break;
    }
  }
  if (segment < 0) return null;
  const la = lengthAt(pts, segment, a);
  const lb = lengthAt(pts, segment, b);
  const [enter, exit] = la < lb ? [p, q] : [q, p];
  return {
    wire,
    cut: {
      ref,
      enterConnectionId: enter.connectionId,
      exitConnectionId: exit.connectionId,
      enter: enter.position,
      exit: exit.position,
      segment,
    },
    from: Math.min(la, lb),
    to: Math.max(la, lb),
    absorbed,
  };
}

/** Verbleibende Teile eines Linienzugs nach den Schnitten; leere fehlen. */
function piecesOf(points: readonly Point[], cuts: readonly WireCut[]): Point[][] {
  const out: Point[][] = [];
  let start = points[0];
  let next = 1;
  if (start === undefined) return out;
  for (const cut of cuts) {
    const inner = points.slice(next, cut.segment + 1).filter((p) => !same(p, cut.enter));
    if (!same(start, cut.enter)) out.push([start, ...inner, cut.enter]);
    start = cut.exit;
    next = cut.segment + 1;
    const after = points[next];
    if (after !== undefined && same(after, cut.exit)) next += 1;
  }
  const last = points[points.length - 1];
  if (last !== undefined && !same(start, last)) out.push([start, ...points.slice(next)]);
  return out;
}

// --- Plan -------------------------------------------------------------------------------------------

/** Gruppen der Anschlüsse eines gesetzten Teils. */
function partNode(groups: Groups, lookup: PlacementWiringLookup, a: PartAnchor): string {
  const part = a.part;
  switch (part.kind) {
    case 'symbol': {
      const pins = connectedPins(part.definition, a.connectionId ?? '');
      return groups.add(`P:${part.ref}:${pins[0] ?? ''}`);
    }
    case 'potentialConnector':
      return groups.add(`p:${part.potential}`, [part.potential]);
    case 'continuation': {
      const key = `c:${part.name.trim()}`;
      return groups.has(key)
        ? key
        : groups.add(key, lookup.potentialsOfContinuation(part.name.trim()));
    }
  }
}

/** Gruppe eines vorhandenen Anschlusses; Potenziale erst bei Bedarf. */
function existingNode(groups: Groups, lookup: PlacementWiringLookup, x: ExistingAnchor): string {
  const o = x.object;
  if (o.kind === 'continuation') {
    const key = `c:${o.name.trim()}`;
    return groups.has(key) ? key : groups.add(key, lookup.potentialsOfContinuation(o.name.trim()));
  }
  if (o.kind !== 'symbol' || x.end.type !== 'connection') {
    const potentials = lookup.potentialsOfConnector(o.id);
    const only = [...potentials];
    return groups.add(only.length === 1 ? `p:${only[0] ?? ''}` : `o:${o.id}`, potentials);
  }
  const definition = lookup.state.projectSymbols.get(o.symbolId)?.definition;
  const cid = x.end.connectionId;
  const pins = definition === undefined ? [cid] : connectedPins(definition, cid);
  const strip = pins.map((id) => o.stripAssignments?.[id]).find((s) => s !== undefined);
  const key = strip === undefined ? `e:${o.id}:${pins[0] ?? cid}` : `s:${strip.entryId}`;
  if (groups.has(key)) return key;
  const potentials = new Set<PotentialKey>();
  for (const id of pins) for (const p of lookup.potentialsOfPin(o.id, id)) potentials.add(p);
  return groups.add(key, potentials);
}

/** Contract `PlanPlacementWiring`. */
export const planPlacementWiring: PlanPlacementWiring = (lookup, request): PlacementWiringPlan => {
  const { pageId, options } = request;
  const state = lookup.state;
  const ignored = new Set<EntityId>(request.ignoreIds);
  for (const part of request.parts) ignored.add(part.ref);
  const scene = createScene(lookup, pageId, ignored);
  const anchors = request.parts.flatMap(partAnchors).sort(byPlace);
  const groups = new Groups();
  /** Anschlüsse der gesetzten Teile, an denen schon etwas anliegt. */
  const used = new Set<string>();
  const occupiedByPart = (at: Point, ref: string): boolean =>
    anchors.some((x) => x.part.ref !== ref && same(x.position, at));

  // 1. Einsetzen.
  const byWire = new Map<EntityId, Candidate[]>();
  if (options.insertIntoWires) {
    for (const part of request.parts) {
      if (part.kind !== 'symbol') continue;
      for (const pair of resolveOppositePins(part.definition, part.placement)) {
        const found = findCut(
          scene,
          (at) => occupiedByPart(at, part.ref),
          part.ref,
          pair.first,
          pair.second,
        );
        if (found === null) continue;
        const list = byWire.get(found.wire.object.id);
        if (list === undefined) byWire.set(found.wire.object.id, [found]);
        else list.push(found);
      }
    }
  }
  const insertions: WireInsertion[] = [];
  /** Aufgetrennte Leitungen: an ihre Stelle treten die verbleibenden Teile. */
  const replaced = new Map<EntityId, readonly (readonly Point[])[]>();
  const absorbed = new Set<EntityId>();
  const ordered = [...byWire.values()].sort((a, b) => {
    const p = a[0]?.wire.points[0];
    const q = b[0]?.wire.points[0];
    return (
      (p?.y ?? 0) - (q?.y ?? 0) ||
      (p?.x ?? 0) - (q?.x ?? 0) ||
      ((a[0]?.wire.object.id ?? '') < (b[0]?.wire.object.id ?? '') ? -1 : 1)
    );
  });
  for (const list of ordered) {
    const wire = list[0]?.wire;
    if (wire === undefined) continue;
    const source = wireSource(lookup, wire.object);
    const cuts: WireCut[] = [];
    const junctions: EntityId[] = [];
    let end = -1;
    for (const c of [...list].sort((a, b) => a.from - b.from || a.to - b.to)) {
      // Schnitte dürfen sich nicht berühren: dazwischen bliebe eine Leitung der Länge 0.
      if (c.from <= end) continue;
      const pins = [c.cut.enterConnectionId, c.cut.exitConnectionId];
      const nodes = anchors.filter(
        (a) => a.part.ref === c.cut.ref && pins.includes(a.connectionId ?? ''),
      );
      const fed = nodes.every((a) =>
        groups.feed(partNode(groups, lookup, a), source.origin, source.potentials),
      );
      if (!fed) continue;
      for (const a of nodes) used.add(anchorKey(a));
      cuts.push(c.cut);
      junctions.push(...c.absorbed);
      end = c.to;
    }
    if (cuts.length === 0) continue;
    const pieces = piecesOf(wire.points, cuts);
    replaced.set(wire.object.id, pieces);
    for (const id of junctions) absorbed.add(id);
    insertions.push({ wireId: wire.object.id, cuts, pieces, absorbedJunctionIds: junctions });
  }

  // 2. Verbinden.
  const connections: PlannedConnection[] = [];
  const wireLayer = state.layers.get(BuiltinIds.layers.wires);
  if (
    options.autoConnect &&
    isElectricalPage(state, pageId) &&
    wireLayer?.visible === true &&
    !wireLayer.locked
  ) {
    const boxes = new Map<string, Box>();
    const boxOfPart = (part: PlacementPart): Box => {
      let box = boxes.get(part.ref);
      if (box === undefined) {
        box = partBox(state, part);
        boxes.set(part.ref, box);
      }
      return box;
    };
    const planned: (readonly [Point, Point])[] = [];
    const segmentsBlocked = (a: Point, b: Point, around: Around): boolean => {
      for (const w of around.wires) {
        for (const pts of replaced.get(w.object.id) ?? [w.points]) {
          for (let i = 0; i + 1 < pts.length; i++) {
            const c = pts[i];
            const d = pts[i + 1];
            if (c !== undefined && d !== undefined && touchesAxisSegment(a, b, c, d)) return true;
          }
        }
      }
      return planned.some(([c, d]) => touchesAxisSegment(a, b, c, d));
    };
    const junctionOn = (a: Point, b: Point, around: Around): boolean =>
      around.junctions.some((j) => !absorbed.has(j.id) && onSegment(j.position, a, b));
    const unwired = (x: ExistingAnchor): boolean =>
      !state.getAttachedWireIds(x.object.id).some((id) => {
        const w = state.pageObjects.get(id);
        if (w?.kind !== 'wire') return false;
        return [w.from, w.to].some(
          (e) =>
            e.type !== 'free' &&
            e.objectId === x.object.id &&
            (e.type !== 'connection' ||
              (x.end.type === 'connection' && x.end.connectionId === e.connectionId)),
        );
      });
    /** Liegt am Anschluss selbst schon etwas? */
    const clear = (at: Point, around: Around, own: string): boolean =>
      !segmentsBlocked(at, at, around) &&
      !junctionOn(at, at, around) &&
      !anchors.some((x) => anchorKey(x) !== own && same(x.position, at));

    for (const a of anchors) {
      if (used.has(anchorKey(a))) continue;
      const from = a.position;
      const step = {
        up: { x: 0, y: -1 },
        down: { x: 0, y: 1 },
        left: { x: -1, y: 0 },
        right: { x: 1, y: 0 },
      }[a.direction];
      const opposite = { up: 'down', down: 'up', left: 'right', right: 'left' }[a.direction];
      /** Abstand in Abgangsrichtung, `null` wenn nicht in der Flucht davor. */
      const ahead = (p: Point): number | null => {
        const dx = p.x - from.x;
        const dy = p.y - from.y;
        const along = dx * step.x + dy * step.y;
        return along > 0 && dx * step.y - dy * step.x === 0 ? along : null;
      };
      // Schrittweise weiter suchen: der nächste Anschluss liegt meist nahe.
      let around: Around | null = null;
      let distance = Infinity;
      for (const reach of Reaches) {
        around = scene.around({
          minX: Math.min(from.x, from.x + step.x * reach),
          minY: Math.min(from.y, from.y + step.y * reach),
          maxX: Math.max(from.x, from.x + step.x * reach),
          maxY: Math.max(from.y, from.y + step.y * reach),
        });
        if (around.anchors.some((x) => same(x.position, from))) break;
        if (!clear(from, around, anchorKey(a))) break;
        for (const list of [around.anchors, anchors]) {
          for (const x of list) {
            const d = ahead(x.position);
            if (d !== null && d < distance) distance = d;
          }
        }
        if (distance <= reach) break;
        distance = Infinity;
      }
      if (around === null || distance === Infinity) continue;
      const to = { x: from.x + step.x * distance, y: from.y + step.y * distance };
      const foreign = around.anchors.filter((x) => same(x.position, to));
      const own = anchors.filter((x) => same(x.position, to));
      if (foreign.length + own.length !== 1) continue;
      const partner = own[0];
      const existing = foreign[0];
      if (partner !== undefined) {
        if (partner.part.ref === a.part.ref || used.has(anchorKey(partner))) continue;
        if (partner.direction !== opposite) continue;
      } else if (existing !== undefined) {
        if (existing.direction !== opposite || !unwired(existing)) continue;
        if (state.layers.get(existing.object.layerId)?.visible !== true) continue;
      }
      if (segmentsBlocked(from, to, around) || junctionOn(from, to, around)) continue;
      const between = around.boxed.some(({ id, box }) => {
        if (id === existing?.object.id) return false;
        const b = box();
        return b !== null && boxBetween(b, from, to);
      });
      if (between) continue;
      const partBetween = request.parts.some(
        (part) =>
          part.ref !== a.part.ref &&
          part.ref !== partner?.part.ref &&
          boxBetween(boxOfPart(part), from, to),
      );
      if (partBetween) continue;
      const node = partNode(groups, lookup, a);
      const other =
        partner !== undefined
          ? partNode(groups, lookup, partner)
          : existing !== undefined
            ? existingNode(groups, lookup, existing)
            : null;
      if (other === null || !groups.join(node, other)) continue;
      used.add(anchorKey(a));
      if (partner !== undefined) used.add(anchorKey(partner));
      const mine: PlannedAnchor = {
        type: 'part',
        ref: a.part.ref,
        connectionId: a.connectionId,
      };
      let theirs: PlannedAnchor;
      if (partner !== undefined) {
        theirs = { type: 'part', ref: partner.part.ref, connectionId: partner.connectionId };
      } else if (existing !== undefined) {
        theirs = { type: 'existing', end: existing.end };
      } else {
        continue;
      }
      const forward = from.y < to.y || (from.y === to.y && from.x < to.x);
      const points: [Point, Point] = forward ? [from, to] : [to, from];
      planned.push(points);
      connections.push({
        from: forward ? mine : theirs,
        to: forward ? theirs : mine,
        points,
      });
    }
  }
  return { insertions, connections };
};
