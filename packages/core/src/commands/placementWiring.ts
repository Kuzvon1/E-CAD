import { computeConnectivity } from '../connectivity/compute';
import { computePartialNets } from '../connectivity/region';
import type { ChangeSet } from '../contracts/changes';
import type { Command, DocumentState } from '../contracts/commands';
import type { ConnectivityModel, Net } from '../contracts/connectivity';
import { BuiltinIds } from '../contracts/document';
import type { EntityId, PageObject } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type { Point } from '../contracts/geometry';
import type {
  FindWiringNotices,
  PlacementPart,
  PlacementWiringLookup,
  PlacementWiringPlan,
  PlannedAnchor,
  WireInsertion,
  WirePlacedObjectsInput,
  WiringNotice,
} from '../contracts/placementWiring';
import type { WireEnd, WireObject } from '../contracts/wiring';
import { DefaultWireAttributes } from '../contracts/wiring';
import { applyChangeSet } from '../model/changes';
import { ok } from '../result';
import { isElectricalPage } from '../rules/discipline';
import { connectivityOfLookup, createStatePlacementWiringLookup } from '../wiring/placementLookup';
import { planPlacementWiring } from '../wiring/placementPlan';
import { wirePoints } from '../wiring/layout';
import { ChangeBuilder } from './builder';
import { segmentIntersection } from './cables';
import { failResult, isLayerLocked } from './helpers';
import { applyWireNumbers, planWireNumbers } from './numbering';

/**
 * `wirePlacedObjects` (placementWiring.ts, ADR 0082/0083): plant mit `planPlacementWiring` und führt aus.
 * Nummern und Kabeladern werden beim Auftrennen nie verdoppelt.
 */

const same = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

/**
 * Gilt der Zugriff der Vorschau für diesen Befehl? Nur, wenn seit seinem Stand nichts dazugekommen ist als die
 * gesetzten Teile selbst: Eingefügte Leitungen, Knoten oder Leistendaten kennen seine Netze nicht (Einfügen,
 * Makro); dann rechnet der Befehl selbst.
 */
function usableLookup(
  input: WirePlacedObjectsInput,
  state: DocumentState,
): PlacementWiringLookup | null {
  const lookup = input.lookup;
  if (lookup === undefined) return null;
  if (lookup.state === state) return lookup;
  const before = lookup.state;
  if (before.revision !== state.revision - 1) return null;
  if (before.terminalBridges !== state.terminalBridges) return null;
  if (before.stripEntries !== state.stripEntries) return null;
  const parts = new Set(input.objectIds);
  if (input.objectIds.some((id) => before.pageObjects.has(id))) return null;
  for (const [id, o] of state.pageObjects) {
    if (before.pageObjects.get(id) === o) continue;
    // Mit Leistenzuordnung hängt ein gesetztes Symbol schon an einem Netz.
    if (!parts.has(id) || (o.kind === 'symbol' && o.stripAssignments !== undefined)) return null;
  }
  return lookup;
}

/** Teil zu einem gesetzten Objekt; `null`, wenn es schon eine Leitung trägt oder kein Teil ist. */
function partOf(state: DocumentState, o: PageObject): PlacementPart | null {
  if (state.getAttachedWireIds(o.id).length > 0) return null;
  switch (o.kind) {
    case 'symbol': {
      const definition = state.projectSymbols.get(o.symbolId)?.definition;
      if (definition === undefined) return null;
      const placement = { position: o.position, rotation: o.rotation, mirrored: o.mirrored };
      return { kind: 'symbol', ref: o.id, definition, placement };
    }
    case 'potentialConnector':
      return {
        kind: 'potentialConnector',
        ref: o.id,
        position: o.position,
        direction: o.direction,
        potential: o.potentialId,
      };
    case 'continuation':
      return {
        kind: 'continuation',
        ref: o.id,
        position: o.position,
        direction: o.direction,
        name: o.name.trim(),
      };
    default:
      return null;
  }
}

/** Teile einer aufgetrennten Leitung. */
interface SplitWire {
  readonly original: WireObject;
  /** IDs der verbleibenden Teile in Laufrichtung. */
  readonly pieceIds: readonly EntityId[];
}

/** Setzt die Teile einer Leitung ein; der erste behält die ID. */
function cutWire(
  b: ChangeBuilder,
  insertion: WireInsertion,
  generateId: () => EntityId,
): SplitWire | null {
  const w = b.object(insertion.wireId);
  if (w?.kind !== 'wire') return null;
  const points = wirePoints(b.state, w);
  const { cuts, pieces } = insertion;
  const pin = (ref: string, connectionId: string): WireEnd => ({
    type: 'connection',
    objectId: ref,
    connectionId,
  });
  const ends: (readonly [WireEnd, WireEnd])[] = [];
  for (let i = 0; i <= cuts.length; i++) {
    const before = cuts[i - 1];
    const after = cuts[i];
    const start = before === undefined ? points[0] : before.exit;
    const end = after === undefined ? points[points.length - 1] : after.enter;
    if (start === undefined || end === undefined || same(start, end)) continue;
    ends.push([
      before === undefined ? w.from : pin(before.ref, before.exitConnectionId),
      after === undefined ? w.to : pin(after.ref, after.enterConnectionId),
    ]);
  }
  const pieceIds: EntityId[] = [];
  ends.forEach(([from, to], i) => {
    const vertices = (pieces[i] ?? []).slice(1, -1);
    let piece: WireObject = { ...w, from, to, vertices };
    if (i > 0) {
      // Die Kabelader verteilt `releaseCores`.
      piece = {
        ...piece,
        id: generateId(),
        z: b.topZ(w.pageId, w.layerId) + 1,
        // Nur die Sichtbarkeit; die verschobene Lage gehört zum ersten Teil.
        label: w.label?.visible === false ? { offset: { x: 0, y: 0 }, visible: false } : null,
      };
    }
    b.putObject(piece);
    pieceIds.push(piece.id);
  });
  if (ends.length === 0) b.removeObject(w.id);
  return { original: w, pieceIds };
}

export function withoutCore(w: WireObject): WireObject {
  const next: { -readonly [K in keyof WireObject]: WireObject[K] } = { ...w };
  delete next.cableCoreId;
  return next;
}

/** Leitungen am Knoten an den Anschluss hängen, Knoten löschen. */
function absorbJunction(b: ChangeBuilder, junctionId: EntityId, pin: WireEnd): EntityId[] {
  const moved: EntityId[] = [];
  const swap = (end: WireEnd): WireEnd =>
    end.type === 'junction' && end.objectId === junctionId ? pin : end;
  for (const w of b.attachedWires(junctionId)) {
    b.putObject({ ...w, from: swap(w.from), to: swap(w.to) });
    moved.push(w.id);
  }
  b.removeObject(junctionId);
  return moved;
}

/** Wurzel je Element nach `keys` (gemeinsamer Schlüssel → gleiche Gruppe). */
function groupBy(
  ids: readonly EntityId[],
  keys: (id: EntityId) => readonly string[],
): (id: EntityId) => string {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    for (let p = parent.get(r); p !== undefined && p !== r; p = parent.get(r)) r = p;
    return r;
  };
  for (const id of ids) {
    for (const key of keys(id)) {
      const a = find(id);
      const c = find(key);
      if (a !== c) parent.set(a, c);
    }
  }
  return find;
}

/** Leitungskomponenten wie in `cable.coreUsedTwice`: über Knoten und gepaarte Unterbrechungsstellen. */
function wireComponents(state: DocumentState): (id: EntityId) => string {
  const ids = [...state.pageObjects.values()].filter((o) => o.kind === 'wire').map((o) => o.id);
  return groupBy(ids, (id) => {
    const w = state.pageObjects.get(id) as WireObject;
    const keys: string[] = [];
    for (const end of [w.from, w.to]) {
      if (end.type === 'junction') keys.push(`J${end.objectId}`);
      if (end.type !== 'connector') continue;
      const o = state.pageObjects.get(end.objectId);
      if (o?.kind === 'continuation') keys.push(`C${o.name.trim()}`);
    }
    return keys;
  });
}

/** Leitungskomponenten eines Zustands: Kennung je Leitung und ihre Leitungen. */
interface Components {
  of(wireId: EntityId): string;
  members(key: string): readonly EntityId[];
}

/** Volle Rechnung über alle Objekte (Bezug für Tests). */
function allComponents(state: DocumentState): Components {
  const of = wireComponents(state);
  let groups: Map<string, EntityId[]> | null = null;
  return {
    of,
    members(key) {
      if (groups === null) {
        groups = new Map();
        for (const o of state.pageObjects.values()) {
          if (o.kind !== 'wire') continue;
          const k = of(o.id);
          const list = groups.get(k);
          if (list === undefined) groups.set(k, [o.id]);
          else list.push(o.id);
        }
      }
      return groups.get(key) ?? [];
    },
  };
}

/** Dieselben Komponenten, über die Indizes nur für die gefragten Leitungen gesucht. */
function indexedComponents(state: DocumentState): Components {
  const keys = new Map<EntityId, string>();
  const members = new Map<string, EntityId[]>();
  const neighbours = (w: WireObject): readonly EntityId[] => {
    const out: EntityId[] = [];
    for (const end of [w.from, w.to]) {
      if (end.type === 'junction') out.push(...state.getAttachedWireIds(end.objectId));
      if (end.type !== 'connector') continue;
      const o = state.pageObjects.get(end.objectId);
      if (o?.kind !== 'continuation') continue;
      for (const id of state.getContinuationIds(o.name)) out.push(...state.getAttachedWireIds(id));
    }
    return out;
  };
  return {
    of(wireId) {
      const known = keys.get(wireId);
      if (known !== undefined) return known;
      const seen = new Set<EntityId>([wireId]);
      // Die Menge wächst beim Durchlaufen; `for-of` sieht die neuen Einträge.
      for (const id of seen) {
        const w = state.pageObjects.get(id);
        if (w?.kind !== 'wire') continue;
        for (const next of neighbours(w)) seen.add(next);
      }
      for (const id of seen) keys.set(id, wireId);
      members.set(wireId, [...seen]);
      return wireId;
    },
    members: (key) => members.get(key) ?? [],
  };
}

/** Schneidet die Kabellinie dieses Kabels auf der Seite den Linienzug? */
function crossedByCable(state: DocumentState, wire: WireObject, coreId: EntityId): boolean {
  const core = state.cableCores.get(coreId);
  const cable = core === undefined ? undefined : state.cables.get(core.cableId);
  if (cable === undefined) return false;
  const points = wirePoints(state, wire);
  for (const id of state.getCableDefinitionIds(cable.deviceId)) {
    const line = state.pageObjects.get(id);
    if (line?.kind !== 'cableDefinition' || line.pageId !== wire.pageId) continue;
    for (let i = 0; i + 1 < points.length; i++) {
      const p = points[i];
      const q = points[i + 1];
      if (p === undefined || q === undefined) continue;
      if (segmentIntersection(line.start, line.end, p, q) !== null) return true;
    }
  }
  return false;
}

/**
 * Kabeladern nach dem Auftrennen: je Ader bleibt genau eine Leitungskomponente belegt, bevorzugt der Teil,
 * den die Kabellinie kreuzt. Betrachtet werden alle Komponenten, deren Leitungen sich geändert haben.
 */
function releaseCores(
  b: ChangeBuilder,
  before: DocumentState,
  splits: readonly SplitWire[],
  touched: ReadonlySet<EntityId>,
  componentsOf: (state: DocumentState) => Components,
): EcadResult<void> {
  if (before.cableCores.size === 0) return ok(undefined);
  const next = applyChangeSet(b.state, b.build());
  if (!next.ok) return next;
  const after = next.value;
  const preferred = new Map<EntityId, EntityId>();
  for (const { original, pieceIds } of splits) {
    const coreId = original.cableCoreId;
    if (coreId === undefined) continue;
    const crossed = pieceIds.filter((id) => {
      const piece = after.pageObjects.get(id);
      return piece?.kind === 'wire' && crossedByCable(after, piece, coreId);
    });
    const chosen = crossed.length === 1 ? crossed[0] : pieceIds[0];
    if (chosen !== undefined && !preferred.has(coreId)) preferred.set(coreId, chosen);
    for (const id of pieceIds) {
      const piece = b.object(id);
      if (id !== chosen && piece?.kind === 'wire') b.putObject(withoutCore(piece));
    }
  }
  const pre = componentsOf(before);
  const post = componentsOf(after);
  const affected = new Set(
    [...touched]
      .filter((id) => before.pageObjects.get(id)?.kind === 'wire')
      .map((id) => pre.of(id)),
  );
  const pieces = new Map(splits.map((s) => [s.original.id, s.pieceIds] as const));
  /** Je (ursprüngliche Komponente, Ader) die früheren Leitungen und die Leitungen, die sie noch tragen. */
  const carriers = new Map<string, { coreId: EntityId; sources: EntityId[]; ids: EntityId[] }>();
  for (const component of affected) {
    for (const id of pre.members(component)) {
      const o = before.pageObjects.get(id);
      if (o?.kind !== 'wire' || o.cableCoreId === undefined) continue;
      const key = `${component}\n${o.cableCoreId}`;
      const entry = carriers.get(key) ?? { coreId: o.cableCoreId, sources: [], ids: [] };
      carriers.set(key, entry);
      entry.sources.push(id);
    }
  }
  // Bei mehreren Komponenten entscheidet unter Gleichen die Reihenfolge der Seitenobjekte.
  const wanted = new Set([...carriers.values()].flatMap((c) => c.sources));
  const rank = new Map<EntityId, number>();
  if (wanted.size > 1) {
    for (const id of before.pageObjects.keys()) if (wanted.has(id)) rank.set(id, rank.size);
  }
  for (const entry of carriers.values()) {
    entry.sources.sort((a, c) => (rank.get(a) ?? 0) - (rank.get(c) ?? 0));
    for (const source of entry.sources) {
      for (const id of pieces.get(source) ?? [source]) {
        const w = b.object(id);
        if (w?.kind === 'wire' && w.cableCoreId === entry.coreId) entry.ids.push(id);
      }
    }
  }
  for (const { coreId, ids } of carriers.values()) {
    if (ids.length < 2) continue;
    const locked = ids.filter((id) => {
      const w = b.object(id);
      return w !== undefined && isLayerLocked(b.state, w.layerId);
    });
    const chosen = locked[0] ?? preferred.get(coreId);
    const keep = post.of(chosen !== undefined && ids.includes(chosen) ? chosen : (ids[0] ?? ''));
    for (const id of ids) {
      const w = b.object(id);
      // Gesperrte Leitungen bleiben unverändert.
      if (w?.kind === 'wire' && post.of(id) !== keep && !locked.includes(id)) {
        b.putObject(withoutCore(w));
      }
    }
  }
  return ok(undefined);
}

function clearNumber(b: ChangeBuilder, id: EntityId): void {
  const w = b.object(id);
  if (w?.kind !== 'wire' || w.attributes.number === '' || isLayerLocked(b.state, w.layerId)) return;
  b.putObject({ ...w, attributes: { ...w.attributes, number: '', numberSource: 'none' } });
}

/** Koordinate für den Vergleich als Text. */
const pad = (v: number): string => String(v + 10_000_000).padStart(9, '0');

/** Netze vor und nach dem Verdrahten. */
interface Nets {
  before(): ConnectivityModel;
  /** Netze eines Zwischenstands; von den Modellen wird nur `netOfObject` gebraucht. */
  after(state: DocumentState): ConnectivityModel;
}

/** Was sich gegenüber dem Stand vor dem Befehl geändert hat. */
interface Changed {
  readonly parts: readonly EntityId[];
  readonly splits: readonly SplitWire[];
  readonly moved: readonly EntityId[];
  readonly added: readonly EntityId[];
}

/**
 * Die Netze, die der Befehl berührt, neu gerechnet: ausgehend von den früheren Netzen der aufgetrennten,
 * umgehängten und neu angeschlossenen Anschlüsse samt allem Neuen. Alle anderen Netze bleiben, wie sie waren.
 */
function touchedNets(
  after: DocumentState,
  before: ConnectivityModel,
  changed: Changed,
): ConnectivityModel['netOfObject'] {
  const nets = new Set<Net>();
  const wires = new Set<EntityId>([...changed.added, ...changed.moved]);
  const connectors = new Set<EntityId>();
  const pins: { objectId: EntityId; connectionId: string }[] = [];
  const take = (net: Net | undefined): void => {
    if (net !== undefined) nets.add(net);
  };
  const pin = (objectId: EntityId, connectionId: string): void => {
    pins.push({ objectId, connectionId });
    take(before.netOfPin(objectId, connectionId));
  };
  const object = (id: EntityId): void => {
    take(before.netOfObject(id));
    const o = after.pageObjects.get(id);
    switch (o?.kind) {
      case 'symbol':
        for (const c of after.projectSymbols.get(o.symbolId)?.definition.connections ?? []) {
          pin(id, c.id);
        }
        break;
      // Neu gesetzte Verbinder gehören zum Netz ihres Potenzials bzw. ihrer Bezeichnung.
      case 'potentialConnector':
        connectors.add(id);
        for (const other of after.getPotentialConnectorIds(o.potentialId)) {
          take(before.netOfObject(other));
        }
        break;
      case 'continuation':
        connectors.add(id);
        for (const other of after.getContinuationIds(o.name)) take(before.netOfObject(other));
        break;
      default:
        break;
    }
  };
  for (const id of changed.parts) object(id);
  for (const split of changed.splits) {
    take(before.netOfObject(split.original.id));
    for (const id of split.pieceIds) wires.add(id);
  }
  for (const id of wires) {
    take(before.netOfObject(id));
    const w = after.pageObjects.get(id);
    if (w?.kind !== 'wire') continue;
    for (const end of [w.from, w.to]) {
      if (end.type === 'connection') pin(end.objectId, end.connectionId);
      else if (end.type !== 'free') object(end.objectId);
    }
  }
  const touched = new Set<EntityId>();
  for (const net of nets) {
    for (const id of net.wireIds) wires.add(id);
    for (const id of net.connectorIds) connectors.add(id);
    for (const p of net.pins) pins.push(p);
    for (const list of [net.wireIds, net.junctionIds, net.connectorIds]) {
      for (const id of list) touched.add(id);
    }
  }
  const local = computePartialNets(after, { wireIds: wires, connectorIds: connectors, pins });
  return (id) => local.netOfObject(id) ?? (touched.has(id) ? undefined : before.netOfObject(id));
}

/** Kurzform: nur die berührten Netze neu rechnen; `full`: alles (Bezug für Tests). */
function createNets(
  state: DocumentState,
  lookup: PlacementWiringLookup,
  changed: Changed,
  full: boolean,
): Nets {
  let known: ConnectivityModel | null = null;
  const before = (): ConnectivityModel =>
    (known ??= full ? computeConnectivity(state) : connectivityOfLookup(lookup));
  return {
    before,
    after(next) {
      if (full) return computeConnectivity(next);
      const old = before();
      return { ...old, netOfObject: touchedNets(next, old, changed) };
    },
  };
}

/**
 * Nummern nach dem Auftrennen (ADR 0082). `perWire`: nur der erste Teil behält sie. `perNet`: Zerfällt ein
 * Netz, behält je Nummer genau eines der neuen Netze sie, gleich welche Leitung des Netzes sie trug. Eine
 * Leitung auf gesperrtem Layer behält ihre Nummer immer. Liefert die Leitungen, die sie verloren haben.
 */
function releaseNumbers(
  b: ChangeBuilder,
  before: DocumentState,
  splits: readonly SplitWire[],
  moved: readonly EntityId[],
  nets: Nets,
): EcadResult<EntityId[]> {
  const electrical = splits.filter((s) => isElectricalPage(before, s.original.pageId));
  const cleared: EntityId[] = [];
  const clear = (id: EntityId): void => {
    clearNumber(b, id);
    cleared.push(id);
  };
  if (electrical.length === 0) return ok(cleared);
  if (before.settings.wires.numbering.mode === 'perWire') {
    for (const s of electrical) {
      if (s.original.attributes.number !== '') s.pieceIds.slice(1).forEach(clear);
    }
    return ok(cleared);
  }
  const numbered = [...before.pageObjects.values()].some(
    (o) => o.kind === 'wire' && o.attributes.number !== '',
  );
  if (!numbered) return ok(cleared);
  const next = applyChangeSet(b.state, b.build());
  if (!next.ok) return next;
  const after = next.value;
  const model = nets.after(after);
  const carriers = new Map<string, Set<Net | undefined>>();
  for (const o of after.pageObjects.values()) {
    if (o.kind !== 'wire' || o.attributes.number === '') continue;
    if (!isElectricalPage(after, o.pageId)) continue;
    const nets = carriers.get(o.attributes.number) ?? new Set<Net | undefined>();
    carriers.set(o.attributes.number, nets.add(model.netOfObject(o.id)));
  }
  // Nur wenn eine Nummer der betroffenen Netze in mehreren liegt, braucht es das Netz von vorher.
  const affected = new Set(
    [...electrical.flatMap((s) => s.pieceIds), ...moved].map((id) => model.netOfObject(id)),
  );
  const suspicious = [...carriers.values()].some(
    (nets) => nets.size > 1 && [...nets].some((n) => affected.has(n)),
  );
  if (!suspicious) return ok(cleared);
  const original = nets.before();
  const pieces = new Map(splits.map((s) => [s.original.id, s.pieceIds] as const));
  const done = new Set<Net>();
  for (const split of electrical) {
    const net = original.netOfObject(split.original.id);
    if (net === undefined || done.has(net)) continue;
    done.add(net);
    /** Je Nummer die Leitungen des früheren Netzes nach neuem Netz. */
    const byNumber = new Map<string, Map<Net | undefined, WireObject[]>>();
    for (const id of net.wireIds.flatMap((w) => pieces.get(w) ?? [w])) {
      const w = after.pageObjects.get(id);
      if (w?.kind !== 'wire' || w.attributes.number === '') continue;
      const groups = byNumber.get(w.attributes.number) ?? new Map<Net | undefined, WireObject[]>();
      byNumber.set(w.attributes.number, groups);
      const key = model.netOfObject(id);
      const list = groups.get(key);
      if (list === undefined) groups.set(key, [w]);
      else list.push(w);
    }
    const firstPiece = split.pieceIds[0];
    for (const [number, groups] of byNumber) {
      if (groups.size < 2) continue;
      const rank = (key: Net | undefined, list: readonly WireObject[]): readonly number[] => [
        list.some((w) => isLayerLocked(after, w.layerId)) ? 1 : 0,
        key?.potentialIds.some((id) => after.potentials.get(id)?.name === number) === true ? 1 : 0,
        list.length,
        list.some((w) => w.id === firstPiece) ? 1 : 0,
      ];
      // Unter Gleichen entscheidet die Lage, damit beide Netzrechnungen dasselbe wählen.
      const place = (list: readonly WireObject[]): string =>
        list
          .flatMap((w) => wirePoints(after, w).map((p) => `${w.pageId} ${pad(p.y)} ${pad(p.x)}`))
          .sort()[0] ?? '';
      const ordered = [...groups.entries()].sort(([ka, a], [kb, c]) => {
        const x = rank(ka, a);
        const y = rank(kb, c);
        const at = x.findIndex((v, i) => v !== y[i]);
        if (at >= 0) return (y[at] ?? 0) - (x[at] ?? 0);
        const p = place(a);
        const q = place(c);
        return p < q ? -1 : p > q ? 1 : 0;
      });
      for (const [, list] of ordered.slice(1)) {
        for (const w of list) if (!isLayerLocked(after, w.layerId)) clear(w.id);
      }
    }
  }
  return ok(cleared);
}

/** Leitungen nummerieren wie beim Zeichnen; geht das nicht eindeutig, bleiben sie ohne Nummer. */
function numberNewWires(
  b: ChangeBuilder,
  wireIds: readonly EntityId[],
  nets: Nets,
): EcadResult<void> {
  if (!b.state.settings.wires.numbering.numberOnDraw) return ok(undefined);
  const ids = wireIds.filter((id) => {
    const w = b.object(id);
    return w?.kind === 'wire' && b.state.layers.get(w.layerId)?.locked !== true;
  });
  if (ids.length === 0) return ok(undefined);
  const next = applyChangeSet(b.state, b.build());
  if (!next.ok) return next;
  const plan = planWireNumbers(
    next.value,
    { scope: { type: 'wires', wireIds: ids }, overwrite: 'none' },
    nets.after(next.value),
  );
  // Das Setzen scheitert nie an der Nummerierung (z. B. belegter Potenzialname).
  if (plan.ok) applyWireNumbers(b, plan.value);
  return ok(undefined);
}

function endOf(state: DocumentState, anchor: PlannedAnchor): WireEnd {
  if (anchor.type === 'existing') return anchor.end;
  if (anchor.connectionId === null) return { type: 'connector', objectId: anchor.ref };
  const o = state.pageObjects.get(anchor.ref);
  return o?.kind === 'symbol'
    ? { type: 'connection', objectId: anchor.ref, connectionId: anchor.connectionId }
    : { type: 'connector', objectId: anchor.ref };
}

/** Führt einen Plan im Entwurf aus (ohne Nummern und Adern). */
function applyPlan(
  b: ChangeBuilder,
  pageId: EntityId,
  plan: PlacementWiringPlan,
  generateId: () => EntityId,
): { splits: SplitWire[]; moved: EntityId[]; added: EntityId[] } {
  const splits: SplitWire[] = [];
  for (const insertion of plan.insertions) {
    const split = cutWire(b, insertion, generateId);
    if (split !== null) splits.push(split);
  }
  const moved: EntityId[] = [];
  for (const insertion of plan.insertions) {
    for (const junctionId of insertion.absorbedJunctionIds) {
      const junction = b.object(junctionId);
      if (junction?.kind !== 'junction') continue;
      for (const cut of insertion.cuts) {
        const connectionId = same(cut.enter, junction.position)
          ? cut.enterConnectionId
          : same(cut.exit, junction.position)
            ? cut.exitConnectionId
            : null;
        if (connectionId === null) continue;
        const pin: WireEnd = { type: 'connection', objectId: cut.ref, connectionId };
        moved.push(...absorbJunction(b, junctionId, pin));
        break;
      }
    }
  }
  const added: EntityId[] = [];
  const state = b.state;
  const layerId = BuiltinIds.layers.wires;
  const settings = state.settings.wires;
  const electrical = isElectricalPage(state, pageId);
  for (const connection of plan.connections) {
    const wire: WireObject = {
      id: generateId(),
      pageId,
      layerId,
      z: b.topZ(pageId, layerId) + 1,
      kind: 'wire',
      from: endOf(state, connection.from),
      to: endOf(state, connection.to),
      vertices: [],
      routing: settings.defaultRouting,
      attributes: {
        ...DefaultWireAttributes,
        crossSection: electrical ? settings.defaultCrossSection : null,
        color: electrical ? settings.defaultColor : null,
      },
      stroke: { color: null, width: null, lineType: null },
      label: null,
    };
    b.putObject(wire);
    added.push(wire.id);
  }
  return { splits, moved, added };
}

/** Plant und führt Einsetzen und Verbinden für eben gesetzte Objekte aus. Ein Undo-Schritt. */
export function wirePlacedObjects(
  input: WirePlacedObjectsInput,
  /** Nur für Tests: Netze und Adern voll über das Projekt rechnen; das Ergebnis muss dasselbe sein. */
  reference: { readonly full?: boolean } = {},
): Command {
  const full = reference.full === true;
  return {
    labelKey: 'commands.wirePlacedObjects',
    prepare({ state, generateId }) {
      if (!input.insertIntoWires && !input.autoConnect) return ok({ changes: [] });
      const byPage = new Map<EntityId, PlacementPart[]>();
      for (const id of new Set(input.objectIds)) {
        const o = state.pageObjects.get(id);
        if (o === undefined) return failResult('unknownObject', { id });
        const part = partOf(state, o);
        if (part === null) continue;
        const list = byPage.get(o.pageId);
        if (list === undefined) byPage.set(o.pageId, [part]);
        else list.push(part);
      }
      if (byPage.size === 0) return ok({ changes: [] });
      const lookup = usableLookup(input, state) ?? createStatePlacementWiringLookup(state);
      const b = new ChangeBuilder(state);
      const splits: SplitWire[] = [];
      const moved: EntityId[] = [];
      const added: EntityId[] = [];
      for (const [pageId, parts] of byPage) {
        const plan = planPlacementWiring(lookup, {
          pageId,
          parts,
          options: { insertIntoWires: input.insertIntoWires, autoConnect: input.autoConnect },
          ...(input.ignoreIds === undefined ? {} : { ignoreIds: input.ignoreIds }),
        });
        const result = applyPlan(b, pageId, plan, generateId);
        splits.push(...result.splits);
        moved.push(...result.moved);
        added.push(...result.added);
      }
      const newPieces = splits.flatMap((s) => s.pieceIds.filter((id) => id !== s.original.id));
      let cleared: EntityId[] = [];
      // Die Netze von vorher gehören zum Stand des Zugriffs; Nummern und Potenziale sind dort dieselben.
      const nets = createNets(
        state,
        lookup,
        { parts: [...input.objectIds], splits, moved, added },
        full,
      );
      if (splits.length > 0) {
        const touched = new Set([...splits.map((s) => s.original.id), ...moved]);
        const components = full ? allComponents : indexedComponents;
        const cores = releaseCores(b, state, splits, touched, components);
        if (!cores.ok) return cores;
        const numbers = releaseNumbers(b, state, splits, moved, nets);
        if (!numbers.ok) return numbers;
        cleared = numbers.value;
      }
      const numbering = numberNewWires(b, [...new Set([...added, ...newPieces, ...cleared])], nets);
      if (!numbering.ok) return numbering;
      return ok(b.build());
    },
  };
}

/** Liegt jeder Punkt des Teils auf dem Linienzug der ursprünglichen Leitung? */
function liesOn(points: readonly Point[], original: readonly Point[]): boolean {
  return points.every((p) =>
    original.some((a, i) => {
      const c = original[i + 1];
      if (c === undefined) return false;
      return (
        (c.x - a.x) * (p.y - a.y) === (c.y - a.y) * (p.x - a.x) &&
        p.x >= Math.min(a.x, c.x) &&
        p.x <= Math.max(a.x, c.x) &&
        p.y >= Math.min(a.y, c.y) &&
        p.y <= Math.max(a.y, c.y)
      );
    }),
  );
}

/** Contract `FindWiringNotices`. */
export const findWiringNotices: FindWiringNotices = (
  before: DocumentState,
  changes: ChangeSet,
): readonly WiringNotice[] => {
  const applied = applyChangeSet(before, changes);
  if (!applied.ok) return [];
  const after = applied.value;
  const changedWires: WireObject[] = [];
  const newWires: WireObject[] = [];
  const removedWires: WireObject[] = [];
  let symbolRemoved = false;
  for (const c of changes.changes) {
    if (c.kind !== 'pageObject') continue;
    if (c.before?.kind === 'symbol' && c.after === null) symbolRemoved = true;
    if (c.before?.kind === 'wire') {
      if (c.after === null) removedWires.push(c.before);
      else changedWires.push(c.before);
    } else if (c.after?.kind === 'wire') newWires.push(c.after);
  }
  let numberCleared = 0;
  let coreReleased = 0;
  let attributesDiffered = 0;
  const count = (original: WireObject, result: WireObject): void => {
    const number = original.attributes.number;
    if (number !== '' && result.attributes.number !== number) numberCleared++;
    if (original.cableCoreId !== undefined && result.cableCoreId === undefined) coreReleased++;
  };
  if (!symbolRemoved) {
    for (const original of changedWires) {
      const result = after.pageObjects.get(original.id);
      if (result?.kind === 'wire') count(original, result);
    }
    const cut = [...changedWires, ...removedWires].map((w) => [w, wirePoints(before, w)] as const);
    const replaced = new Set<EntityId>();
    for (const w of newWires) {
      const points = wirePoints(after, w);
      const source = cut.find(([o, p]) => o.pageId === w.pageId && liesOn(points, p));
      if (source === undefined) continue;
      replaced.add(source[0].id);
      count(source[0], w);
    }
    // Ganz durch das Symbol ersetzte Leitungen: Nummer und Ader sind weg.
    for (const removed of removedWires) {
      if (replaced.has(removed.id)) continue;
      if (removed.attributes.number !== '') numberCleared++;
      if (removed.cableCoreId !== undefined) coreReleased++;
    }
  } else {
    const lost = (original: WireObject, result: WireObject): void => {
      const number = original.attributes.number;
      if (number !== '' && result.attributes.number !== number) numberCleared++;
    };
    for (const original of changedWires) {
      const result = after.pageObjects.get(original.id);
      if (result?.kind === 'wire') lost(original, result);
    }
    for (const removed of removedWires) {
      const points = wirePoints(before, removed);
      const merged = changedWires
        .map((w) => after.pageObjects.get(w.id))
        .find(
          (w): w is WireObject =>
            w?.kind === 'wire' && liesOn(points.slice(), wirePoints(after, w)),
        );
      if (merged === undefined) continue;
      lost(removed, merged);
      const own = changedWires.find((w) => w.id === merged.id);
      const differs = (
        a: string | number | null | undefined,
        c: string | number | null | undefined,
      ): boolean => a !== null && c !== null && a !== c;
      if (
        own !== undefined &&
        (differs(own.attributes.crossSection, removed.attributes.crossSection) ||
          differs(own.attributes.color, removed.attributes.color))
      ) {
        attributesDiffered++;
      }
    }
  }
  const out: WiringNotice[] = [];
  if (numberCleared > 0) out.push({ kind: 'numberCleared', count: numberCleared });
  if (coreReleased > 0) out.push({ kind: 'coreReleased', count: coreReleased });
  if (attributesDiffered > 0) out.push({ kind: 'attributesDiffered', count: attributesDiffered });
  return out;
};
