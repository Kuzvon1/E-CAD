import type { Command, DocumentState } from '../contracts/commands';
import type { SymbolInstanceObject } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import type { ChangeSet } from '../contracts/changes';
import type { EcadResult } from '../contracts/errors';
import type { Point } from '../contracts/geometry';
import type { CheckCloseWires, CloseWiresReason } from '../contracts/placementWiring';
import type { JunctionObject, WireEnd, WireObject } from '../contracts/wiring';
import { JunctionLimits, WireLimits } from '../contracts/wiring';
import { applyChangeSet } from '../model/changes';
import { ok } from '../result';
import { wirePoints } from '../wiring/layout';
import { sameWireEnd } from '../wiring/anchors';
import { resolveOppositePins } from '../wiring/oppositePins';
import { createStatePlacementWiringLookup } from '../wiring/placementLookup';
import { ChangeBuilder } from './builder';
import { failResult, isLayerLocked } from './helpers';
import { WireDraft, reconcileWires } from './wireSupport';

/**
 * `Löschen und Leitung schließen` (ADR 0082): entfernt Symbole und verbindet die Leitungen gegenüberliegender
 * Anschlüsse wieder. Lehnt ab, was nicht eindeutig ist, insbesondere jeden Kurzschluss zwischen Potenzialen.
 */

const same = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

const refuse = <T>(reason: CloseWiresReason): EcadResult<T> => failResult(`closeWires.${reason}`);

/** Ende der Leitung am Anschluss (`from`/`to`) oder `null`. */
function endAt(w: WireObject, objectId: EntityId, connectionId: string): 'from' | 'to' | null {
  for (const key of ['from', 'to'] as const) {
    const end = w[key];
    if (end.type === 'connection' && end.objectId === objectId) {
      if (end.connectionId === connectionId) return key;
    }
  }
  return null;
}

interface Side {
  readonly connectionId: string;
  readonly position: Point;
  readonly wires: readonly WireObject[];
}

const sideOf = (
  b: ChangeBuilder,
  symbol: SymbolInstanceObject,
  pin: { readonly connectionId: string; readonly position: Point },
): Side => ({
  ...pin,
  wires: b
    .attachedWires(symbol.id)
    .filter((w) => endAt(w, symbol.id, pin.connectionId) !== null)
    .sort((a, c) => (a.id < c.id ? -1 : 1)),
});

const farEnd = (w: WireObject, objectId: EntityId, connectionId: string): WireEnd =>
  endAt(w, objectId, connectionId) === 'from' ? w.to : w.from;

/** Linienzug mit Anker am Anfang und Ende, so gerichtet, dass er am Anschluss `pin` endet. */
function toward(
  state: DocumentState,
  w: WireObject,
  atFrom: boolean,
): { readonly points: Point[]; readonly far: WireEnd } {
  const points = wirePoints(state, w);
  return atFrom ? { points: points.reverse(), far: w.to } : { points, far: w.from };
}

/** Innere Punkte; kollineare nur an den Nahtstellen `seams` entfernt. */
function joinedVertices(points: readonly Point[], seams: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last === undefined || !same(last, p)) out.push(p);
  }
  for (const seam of seams) {
    const i = out.findIndex((p) => same(p, seam));
    const a = out[i - 1];
    const c = out[i + 1];
    if (a === undefined || c === undefined) continue;
    if ((seam.x - a.x) * (c.y - a.y) === (seam.y - a.y) * (c.x - a.x)) out.splice(i, 1);
  }
  return out.slice(1, -1);
}

/** Fehlender Wert vom anderen Teil; bei zwei Werten gilt der der ersten Leitung. */
function mergedAttributes(
  first: WireObject,
  second: WireObject,
  kept: WireObject,
): WireObject['attributes'] {
  const a = first.attributes;
  const b = second.attributes;
  const numbered =
    [a, b].find((x) => x.number !== '' && x.numberSource === 'manual') ??
    [a, b].find((x) => x.number !== '') ??
    kept.attributes;
  return {
    ...kept.attributes,
    crossSection: a.crossSection ?? b.crossSection,
    color: a.color ?? b.color,
    number: numbered.number,
    numberSource: numbered.numberSource,
  };
}

/** Verbindet die beiden Seiten eines Paars im Entwurf. */
function closePair(
  b: ChangeBuilder,
  state: DocumentState,
  symbol: SymbolInstanceObject,
  first: Side,
  second: Side,
  generateId: () => EntityId,
  settled: Set<EntityId>,
): EcadResult<void> {
  const [many, single] = first.wires.length > 1 ? [first, second] : [second, first];
  if (single.wires.length > 1) return refuse('tooManyWires');
  const lone = single.wires[0];
  if (lone === undefined) return refuse('nothingToClose');
  const loneFar = farEnd(lone, symbol.id, single.connectionId);
  for (const w of many.wires) {
    if (w.id === lone.id || sameWireEnd(farEnd(w, symbol.id, many.connectionId), loneFar)) {
      return refuse('loop');
    }
  }
  const cores = new Set(
    [...first.wires, ...second.wires].flatMap((w) =>
      w.cableCoreId === undefined ? [] : [w.cableCoreId],
    ),
  );
  if (cores.size > 1) return refuse('differentCores');
  const current = applyChangeSet(state, b.build());
  if (!current.ok) return current;

  if (many.wires.length > 1) {
    if (many.wires.length + 1 > JunctionLimits.maxWires) return refuse('tooManyWires');
    const junction: JunctionObject = {
      id: generateId(),
      pageId: symbol.pageId,
      layerId: lone.layerId,
      z: b.topZ(symbol.pageId, lone.layerId) + 1,
      kind: 'junction',
      position: many.position,
      style: state.settings.wires.junctionStyle,
    };
    b.putObject(junction);
    const at: WireEnd = { type: 'junction', objectId: junction.id };
    for (const w of many.wires) {
      const key = endAt(w, symbol.id, many.connectionId);
      if (key === null) continue;
      b.putObject({ ...w, [key]: at });
      settled.add(w.id);
    }
    const atFrom = endAt(lone, symbol.id, single.connectionId) === 'from';
    const part = toward(current.value, lone, atFrom);
    const points = joinedVertices([...part.points, many.position], [single.position]);
    const vertices = atFrom ? points.reverse() : points;
    b.putObject({ ...lone, ...(atFrom ? { from: at } : { to: at }), vertices });
    settled.add(lone.id);
    return ok(undefined);
  }

  // Genau zwei Leitungen: die eine wird verlängert, die andere geht in ihr auf.
  const [upper] = first.wires;
  const [lower] = second.wires;
  if (upper === undefined || lower === undefined) return refuse('nothingToClose');
  const upperAtTo = endAt(upper, symbol.id, first.connectionId) === 'to';
  const lowerAtTo = endAt(lower, symbol.id, second.connectionId) === 'to';
  // Bevorzugt bleibt die Leitung, die am Symbol endet (so entsteht nach dem Einsetzen wieder die alte).
  const keepLower = lowerAtTo && !upperAtTo;
  const kept = keepLower ? lower : upper;
  const gone = keepLower ? upper : lower;
  const keptSide = keepLower ? second : first;
  const goneSide = keepLower ? first : second;
  const keptAtFrom = endAt(kept, symbol.id, keptSide.connectionId) === 'from';
  const head = toward(current.value, kept, keptAtFrom);
  const tail = toward(
    current.value,
    gone,
    endAt(gone, symbol.id, goneSide.connectionId) === 'from',
  );
  let points = [...head.points, ...tail.points.reverse()];
  if (keptAtFrom) points = points.reverse();
  const vertices = joinedVertices(points, [keptSide.position, goneSide.position]);
  if (vertices.length > WireLimits.maxVertices) return refuse('tooManyWires');
  const coreId = [...cores][0];
  const merged: WireObject = {
    ...kept,
    ...(keptAtFrom ? { from: tail.far } : { to: tail.far }),
    vertices,
    routing: upper.routing === 'manual' || lower.routing === 'manual' ? 'manual' : kept.routing,
    attributes: mergedAttributes(upper, lower, kept),
    ...(coreId === undefined ? {} : { cableCoreId: coreId }),
  };
  b.putObject(merged);
  b.removeObject(gone.id);
  settled.add(merged.id);
  return ok(undefined);
}

interface Planned {
  readonly changes: ChangeSet;
}

function planClose(
  state: DocumentState,
  objectIds: readonly EntityId[],
  generateId: () => EntityId,
): EcadResult<Planned> {
  const symbols: SymbolInstanceObject[] = [];
  for (const id of new Set(objectIds)) {
    const o = state.pageObjects.get(id);
    if (o === undefined) return failResult('unknownObject', { id });
    if (o.kind !== 'symbol') return refuse('notASymbol');
    if (isLayerLocked(state, o.layerId)) return refuse('locked');
    symbols.push(o);
  }
  symbols.sort(
    (a, b) => a.position.y - b.position.y || a.position.x - b.position.x || (a.id < b.id ? -1 : 1),
  );
  const pairsOf = (s: SymbolInstanceObject) => {
    const definition = state.projectSymbols.get(s.symbolId)?.definition;
    return definition === undefined ? [] : resolveOppositePins(definition, s);
  };
  let closable = 0;
  const b = new ChangeBuilder(state);
  for (const s of symbols) {
    const pairs = pairsOf(s);
    const paired = new Set(pairs.flatMap((p) => [p.first.connectionId, p.second.connectionId]));
    const pinsOfWire = new Set<EntityId>();
    for (const w of b.attachedWires(s.id)) {
      if (isLayerLocked(state, w.layerId)) return refuse('locked');
      for (const end of [w.from, w.to]) {
        if (end.type !== 'connection' || end.objectId !== s.id) continue;
        if (!paired.has(end.connectionId)) return refuse('otherPinsWired');
        if (pinsOfWire.has(w.id)) return refuse('loop');
        pinsOfWire.add(w.id);
      }
    }
    closable += pairs.filter(
      (p) => sideOf(b, s, p.first).wires.length > 0 && sideOf(b, s, p.second).wires.length > 0,
    ).length;
  }
  if (closable === 0) return refuse('nothingToClose');

  // Potenziale der Seiten ohne die Symbole. Unter zwei Potenzialen im Projekt kann nichts kurzgeschlossen
  // werden; dann entfällt die teure Netzberechnung (die Prüfung läuft auch für den Menüzustand).
  const mayShort = state.potentials.size > 1;
  const removal = new ChangeBuilder(state);
  for (const s of symbols) removal.removeObject(s.id);
  reconcileWires(new WireDraft(removal));
  const bare = applyChangeSet(state, removal.build());
  if (!bare.ok) return bare;
  // Der Zugriff rechnet erst bei der ersten Potenzialfrage.
  const lookup = createStatePlacementWiringLookup(bare.value);
  const potentialsOfWire = (stateNow: typeof lookup, w: WireObject): ReadonlySet<string> => {
    const out = new Set<string>();
    const seen = new Set<EntityId>([w.id]);
    const queue = [w.id];
    // Die Warteschlange wächst beim Durchlaufen; `for-of` sieht die neuen Einträge.
    for (const next of queue) {
      const wire = stateNow.state.pageObjects.get(next);
      if (wire?.kind !== 'wire') continue;
      for (const end of [wire.from, wire.to]) {
        if (end.type === 'connection') {
          for (const p of stateNow.potentialsOfPin(end.objectId, end.connectionId)) out.add(p);
        } else if (end.type === 'connector') {
          for (const p of stateNow.potentialsOfConnector(end.objectId)) out.add(p);
        } else if (end.type === 'junction') {
          for (const id of stateNow.state.getAttachedWireIds(end.objectId)) {
            if (!seen.has(id)) {
              seen.add(id);
              queue.push(id);
            }
          }
        }
      }
    }
    return out;
  };
  for (const s of mayShort ? symbols : []) {
    for (const p of pairsOf(s)) {
      const first = sideOf(b, s, p.first).wires;
      const second = sideOf(b, s, p.second).wires;
      if (first.length === 0 || second.length === 0) continue;
      const union = new Set<string>();
      for (const w of [...first, ...second]) {
        for (const id of potentialsOfWire(lookup, w)) union.add(id);
      }
      if (union.size > 1) return refuse('differentPotentials');
    }
  }

  const settled = new Set<EntityId>();
  for (const s of symbols) {
    for (const p of pairsOf(s)) {
      const first = sideOf(b, s, p.first);
      const second = sideOf(b, s, p.second);
      if (first.wires.length === 0 || second.wires.length === 0) continue;
      const closed = closePair(b, state, s, first, second, generateId, settled);
      if (!closed.ok) return closed;
    }
    // Übrige Enden an diesem Symbol werden frei wie beim normalen Löschen.
    b.removeObject(s.id);
  }
  reconcileWires(new WireDraft(b), { settled });
  const changes = b.build();

  // Gegenprobe über Ketten mehrerer Symbole: kein geschlossenes Netz mit zwei Potenzialen.
  if (!mayShort || closable === 1) return ok({ changes });
  const result = applyChangeSet(state, changes);
  if (!result.ok) return result;
  const final = createStatePlacementWiringLookup(result.value);
  for (const id of settled) {
    const w = result.value.pageObjects.get(id);
    if (w?.kind === 'wire' && potentialsOfWire(final, w).size > 1) {
      return refuse('differentPotentials');
    }
  }
  return ok({ changes });
}

/** Contract `CheckCloseWires` (für Menü und Befehl). */
export const checkCloseWires: CheckCloseWires = (state, objectIds) => {
  let n = 0;
  const planned = planClose(state, objectIds, () => `close-check-${String(n++)}`);
  return planned.ok ? ok(undefined) : planned;
};

/** `Löschen und Leitung schließen`. Ein Undo-Schritt. */
export function deleteAndCloseWires(objectIds: readonly EntityId[]): Command {
  return {
    labelKey: 'commands.deleteAndCloseWires',
    prepare({ state, generateId }) {
      const planned = planClose(state, objectIds, generateId);
      return planned.ok ? ok(planned.value.changes) : planned;
    },
  };
}
