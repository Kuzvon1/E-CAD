import { computeConnectivity } from '../connectivity/compute';
import type { ChangeSet } from '../contracts/changes';
import type { Command, DocumentState } from '../contracts/commands';
import type { ConnectivityModel, Net } from '../contracts/connectivity';
import type { SymbolInstanceObject } from '../contracts/device';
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
import { createStatePlacementWiringLookup } from '../wiring/placementLookup';
import { planPlacementWiring } from '../wiring/placementPlan';
import { wirePoints } from '../wiring/layout';
import { ChangeBuilder } from './builder';
import { segmentIntersection } from './cables';
import { failResult } from './helpers';
import { applyWireNumbers, planWireNumbers } from './numbering';

/**
 * `wirePlacedObjects` (placementWiring.ts, ADR 0082/0083): plant mit `planPlacementWiring` und führt aus.
 * Nummern und Kabeladern werden beim Auftrennen nie verdoppelt.
 */

const same = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

/** Gilt der Zugriff der Vorschau für diesen Befehl? */
function usableLookup(
  input: WirePlacedObjectsInput,
  state: DocumentState,
): PlacementWiringLookup | null {
  const lookup = input.lookup;
  if (lookup === undefined) return null;
  if (lookup.state === state) return lookup;
  const before =
    lookup.state.revision === state.revision - 1 &&
    input.objectIds.every((id) => !lookup.state.pageObjects.has(id));
  return before ? lookup : null;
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

/**
 * Klemmen mit Leistenzuordnung hängen schon vor dem Verdrahten an einem Netz, das der Plan der Vorschau nicht
 * kennt: Schnitte und Verbindungen, die dort ein zweites Potenzial brächten, entfallen.
 */
function withoutStripConflicts(
  state: DocumentState,
  lookup: PlacementWiringLookup,
  plan: PlacementWiringPlan,
): PlacementWiringPlan {
  const strip = (id: string): SymbolInstanceObject | null => {
    const o = state.pageObjects.get(id);
    return o?.kind === 'symbol' && o.stripAssignments !== undefined ? o : null;
  };
  const involved =
    plan.insertions.some((i) => i.cuts.some((c) => strip(c.ref) !== null)) ||
    plan.connections.some((c) =>
      [c.from, c.to].some((a) => a.type === 'part' && strip(a.ref) !== null),
    );
  if (!involved) return plan;
  const current = createStatePlacementWiringLookup(state);
  const wireEnds = (w: PageObject | undefined): ReadonlySet<string> => {
    const out = new Set<string>();
    if (w?.kind !== 'wire') return out;
    for (const end of [w.from, w.to]) {
      if (end.type === 'connection') {
        for (const p of lookup.potentialsOfPin(end.objectId, end.connectionId)) out.add(p);
      } else if (end.type === 'connector') {
        for (const p of lookup.potentialsOfConnector(end.objectId)) out.add(p);
      }
    }
    return out;
  };
  const anchor = (a: PlannedAnchor): ReadonlySet<string> => {
    if (a.type === 'part') {
      return a.connectionId === null ? new Set() : current.potentialsOfPin(a.ref, a.connectionId);
    }
    if (a.end.type === 'connection') {
      return current.potentialsOfPin(a.end.objectId, a.end.connectionId);
    }
    return a.end.type === 'connector' ? current.potentialsOfConnector(a.end.objectId) : new Set();
  };
  const fits = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
    new Set([...a, ...b]).size <= 1;
  return {
    insertions: plan.insertions.filter((i) =>
      i.cuts.every((c) => {
        if (strip(c.ref) === null) return true;
        const wire = wireEnds(state.pageObjects.get(i.wireId));
        return [c.enterConnectionId, c.exitConnectionId].every((id) => {
          const own = current.potentialsOfPin(c.ref, id);
          return own.size === 0 || fits(own, wire);
        });
      }),
    ),
    connections: plan.connections.filter(
      (c) =>
        ![c.from, c.to].some((a) => a.type === 'part' && strip(a.ref) !== null) ||
        fits(anchor(c.from), anchor(c.to)),
    ),
  };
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
): EcadResult<void> {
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
  const pre = wireComponents(before);
  const post = wireComponents(after);
  const affected = new Set([...touched].filter((id) => before.pageObjects.has(id)).map(pre));
  const pieces = new Map(splits.map((s) => [s.original.id, s.pieceIds] as const));
  /** Je (ursprüngliche Komponente, Ader) die Leitungen nach dem Umbau, die sie noch tragen. */
  const carriers = new Map<string, { coreId: EntityId; ids: EntityId[] }>();
  for (const o of before.pageObjects.values()) {
    if (o.kind !== 'wire' || o.cableCoreId === undefined) continue;
    const component = pre(o.id);
    if (!affected.has(component)) continue;
    const key = `${component}\n${o.cableCoreId}`;
    const entry = carriers.get(key) ?? { coreId: o.cableCoreId, ids: [] };
    carriers.set(key, entry);
    for (const id of pieces.get(o.id) ?? [o.id]) {
      const w = b.object(id);
      if (w?.kind === 'wire' && w.cableCoreId === o.cableCoreId) entry.ids.push(id);
    }
  }
  for (const { coreId, ids } of carriers.values()) {
    if (ids.length < 2) continue;
    const chosen = preferred.get(coreId);
    const keep = post(chosen !== undefined && ids.includes(chosen) ? chosen : (ids[0] as EntityId));
    for (const id of ids) {
      const w = b.object(id);
      if (w?.kind === 'wire' && post(id) !== keep) b.putObject(withoutCore(w));
    }
  }
  return ok(undefined);
}

function clearNumber(b: ChangeBuilder, id: EntityId): void {
  const w = b.object(id);
  if (w?.kind !== 'wire' || w.attributes.number === '') return;
  b.putObject({ ...w, attributes: { ...w.attributes, number: '', numberSource: 'none' } });
}

/**
 * Nummern nach dem Auftrennen (ADR 0082). `perWire`: nur der erste Teil behält sie. `perNet`: Zerfällt ein
 * Netz, behält genau eines die Nummer. Liefert die Leitungen, die sie verloren haben.
 */
function releaseNumbers(
  b: ChangeBuilder,
  before: DocumentState,
  splits: readonly SplitWire[],
): EcadResult<EntityId[]> {
  const numbered = splits.filter(
    (s) =>
      s.original.attributes.number !== '' && isElectricalPage(before, s.original.pageId),
  );
  const cleared: EntityId[] = [];
  if (numbered.length === 0) return ok(cleared);
  if (before.settings.wires.numbering.mode === 'perWire') {
    for (const s of numbered) {
      for (const id of s.pieceIds.slice(1)) {
        clearNumber(b, id);
        cleared.push(id);
      }
    }
    return ok(cleared);
  }
  const next = applyChangeSet(b.state, b.build());
  if (!next.ok) return next;
  const after = next.value;
  const model = computeConnectivity(after);
  let original: ConnectivityModel | null = null;
  const pieces = new Map(splits.map((s) => [s.original.id, s.pieceIds] as const));
  const done = new Set<string>();
  for (const split of numbered) {
    const number = split.original.attributes.number;
    const carriers = [...after.pageObjects.values()].filter(
      (o): o is WireObject =>
        o.kind === 'wire' && o.attributes.number === number && isElectricalPage(after, o.pageId),
    );
    // Alle noch in einem Netz: nichts zu tun (auch ohne das Netz vorher zu rechnen).
    if (new Set(carriers.map((w) => model.netOfObject(w.id))).size <= 1) continue;
    original ??= computeConnectivity(before);
    const net = original.netOfObject(split.original.id);
    if (net === undefined || done.has(`${String(net.index)}\n${number}`)) continue;
    done.add(`${String(net.index)}\n${number}`);
    const members = net.wireIds.flatMap((id) => pieces.get(id) ?? [id]);
    const groups = new Map<Net | undefined, WireObject[]>();
    for (const id of members) {
      const w = after.pageObjects.get(id);
      if (w?.kind !== 'wire' || w.attributes.number !== number) continue;
      const key = model.netOfObject(id);
      const list = groups.get(key);
      if (list === undefined) groups.set(key, [w]);
      else list.push(w);
    }
    if (groups.size < 2) continue;
    const firstPiece = split.pieceIds[0];
    const rank = (key: Net | undefined, list: readonly WireObject[]): [number, number, number] => [
      key?.potentialIds.some((id) => after.potentials.get(id)?.name === number) === true ? 1 : 0,
      list.length,
      list.some((w) => w.id === firstPiece) ? 1 : 0,
    ];
    const ordered = [...groups.entries()].sort(([ka, a], [kb, c]) => {
      const x = rank(ka, a);
      const y = rank(kb, c);
      return y[0] - x[0] || y[1] - x[1] || y[2] - x[2] || (ka?.index ?? 0) - (kb?.index ?? 0);
    });
    for (const [, list] of ordered.slice(1)) {
      for (const w of list) {
        clearNumber(b, w.id);
        cleared.push(w.id);
      }
    }
  }
  return ok(cleared);
}

/** Leitungen nummerieren wie beim Zeichnen; geht das nicht eindeutig, bleiben sie ohne Nummer. */
function numberNewWires(b: ChangeBuilder, wireIds: readonly EntityId[]): EcadResult<void> {
  if (!b.state.settings.wires.numbering.numberOnDraw) return ok(undefined);
  const ids = wireIds.filter((id) => {
    const w = b.object(id);
    return w?.kind === 'wire' && b.state.layers.get(w.layerId)?.locked !== true;
  });
  if (ids.length === 0) return ok(undefined);
  const next = applyChangeSet(b.state, b.build());
  if (!next.ok) return next;
  const plan = planWireNumbers(next.value, {
    scope: { type: 'wires', wireIds: ids },
    overwrite: 'none',
  });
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
export function wirePlacedObjects(input: WirePlacedObjectsInput): Command {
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
        const planned = planPlacementWiring(lookup, {
          pageId,
          parts,
          options: { insertIntoWires: input.insertIntoWires, autoConnect: input.autoConnect },
          ...(input.ignoreIds === undefined ? {} : { ignoreIds: input.ignoreIds }),
        });
        const plan = withoutStripConflicts(state, lookup, planned);
        const result = applyPlan(b, pageId, plan, generateId);
        splits.push(...result.splits);
        moved.push(...result.moved);
        added.push(...result.added);
      }
      const newPieces = splits.flatMap((s) => s.pieceIds.filter((id) => id !== s.original.id));
      let cleared: EntityId[] = [];
      if (splits.length > 0) {
        const touched = new Set([...splits.map((s) => s.original.id), ...moved]);
        const cores = releaseCores(b, state, splits, touched);
        if (!cores.ok) return cores;
        const numbers = releaseNumbers(b, state, splits);
        if (!numbers.ok) return numbers;
        cleared = numbers.value;
      }
      const numbering = numberNewWires(b, [...new Set([...added, ...newPieces, ...cleared])]);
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
    const cut = [...changedWires, ...removedWires].map(
      (w) => [w, wirePoints(before, w)] as const,
    );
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
    for (const removed of removedWires) {
      const points = wirePoints(before, removed);
      const merged = changedWires
        .map((w) => after.pageObjects.get(w.id))
        .find(
          (w): w is WireObject =>
            w?.kind === 'wire' && liesOn(points.slice(), wirePoints(after, w)),
        );
      if (merged === undefined) continue;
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
