import type { Command } from '../contracts/commands';
import type { SymbolRotation } from '../contracts/symbol';
import type { EntityId, PageObject, TextHAlign, TextVAlign } from '../contracts/document';
import type { TransformRequest } from '../contracts/editing';
import type { Point } from '../contracts/geometry';
import { Units } from '../contracts/geometry';
import { CrossReferencePlacementKeys } from '../contracts/crossReference';
import type { WireDirection, WireEnd, WireLabelPlacement, WireObject } from '../contracts/wiring';
import { mirrorOrientation, rotateOrientation } from '../images/geometry';
import { ok } from '../result';
import { ChangeBuilder } from './builder';
import { failResult, isLayerLocked, roundDeep } from './helpers';
import { reject } from './stripSupport';
import { WireDraft, reconcileWires } from './wireSupport';

type Operation = TransformRequest['operation'];

const FULL = Units.fullCircle;
const norm = (a: number): number => (((a % FULL) + FULL) % FULL) + 0;

/** Punkt um den Drehpunkt um 90° drehen (Bildschirm: im Uhrzeigersinn, (x, y) → (−y, x)). */
function rotatePoint90(p: Point, pivot: Point): Point {
  return { x: pivot.x - (p.y - pivot.y) + 0, y: pivot.y + (p.x - pivot.x) + 0 };
}

function mirrorPoint(p: Point, pivot: Point, axis: 'vertical' | 'horizontal'): Point {
  return axis === 'vertical'
    ? { x: 2 * pivot.x - p.x + 0, y: p.y }
    : { x: p.x, y: 2 * pivot.y - p.y + 0 };
}

const ROTATE_CW: Readonly<Record<WireDirection, WireDirection>> = {
  up: 'right',
  right: 'down',
  down: 'left',
  left: 'up',
};

function mirrorDirection(d: WireDirection, axis: 'vertical' | 'horizontal'): WireDirection {
  if (axis === 'vertical') return d === 'left' ? 'right' : d === 'right' ? 'left' : d;
  return d === 'up' ? 'down' : d === 'down' ? 'up' : d;
}

/** Leitung: Knickpunkte und freie Enden transformieren (verankerte Enden folgen ihrem Ziel). */
function mapWire(o: WireObject, f: (p: Point) => Point): WireObject {
  const end = (e: WireEnd): WireEnd => (e.type === 'free' ? { ...e, point: f(e.point) } : e);
  return { ...o, from: end(o.from), to: end(o.to), vertices: o.vertices.map(f) };
}

/** Versatz der Leitungsnummer bzw. des Verbindernamens (Seitenachsen) mitdrehen/-spiegeln (ADR 0084). */
function mapLabel<T extends { readonly label: WireLabelPlacement | null }>(
  o: T,
  f: (v: Point) => Point,
): T {
  return o.label === null ? o : { ...o, label: { ...o.label, offset: f(o.label.offset) } };
}

const swapH = (a: TextHAlign): TextHAlign => (a === 'left' ? 'right' : a === 'right' ? 'left' : a);
const swapV = (a: TextVAlign): TextVAlign => (a === 'top' ? 'bottom' : a === 'bottom' ? 'top' : a);

/** Versatz (Vektor in Seitenachsen) um 90° drehen. */
const turnOffset = (v: Point): Point => ({ x: -v.y + 0, y: v.x + 0 });

/** Einzelschritt: Drehung um 90° (Maßlinienabstand je Orientierung nachführen). */
function rotateObject90(o: PageObject, pivot: Point): PageObject {
  const p = (pt: Point): Point => rotatePoint90(pt, pivot);
  switch (o.kind) {
    case 'line':
      return { ...o, start: p(o.start), end: p(o.end) };
    case 'polyline':
      return { ...o, points: o.points.map(p) };
    case 'rectangle': {
      const a = p(o.origin);
      const c = p({ x: o.origin.x + o.width, y: o.origin.y + o.height });
      return {
        ...o,
        origin: { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y) },
        width: Math.abs(c.x - a.x),
        height: Math.abs(c.y - a.y),
      };
    }
    case 'image': {
      const a = p(o.origin);
      const c = p({ x: o.origin.x + o.width, y: o.origin.y + o.height });
      return {
        ...o,
        origin: { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y) },
        width: Math.abs(c.x - a.x),
        height: Math.abs(c.y - a.y),
        ...rotateOrientation(o),
      };
    }
    case 'circle':
      return { ...o, center: p(o.center) };
    case 'arc':
      return { ...o, center: p(o.center), startAngle: norm(o.startAngle + 90_000) };
    case 'text':
      return { ...o, position: p(o.position), rotation: norm(o.rotation + 90_000) };
    case 'dimension': {
      const base = { ...o, start: p(o.start), end: p(o.end) };
      if (o.orientation === 'horizontal') {
        return { ...base, orientation: 'vertical', offset: -o.offset + 0 };
      }
      if (o.orientation === 'vertical') return { ...base, orientation: 'horizontal' };
      return base;
    }
    case 'symbol': {
      return {
        ...o,
        position: p(o.position),
        rotation: ((o.rotation + 90_000) % FULL) as SymbolRotation,
        textPlacements: mapPlacements(o.textPlacements, turnOffset),
      };
    }
    case 'wire':
      return mapLabel(mapWire(o, p), turnOffset);
    case 'junction':
      return { ...o, position: p(o.position) };
    case 'potentialConnector':
    case 'continuation': {
      const turned = { ...o, position: p(o.position), direction: ROTATE_CW[o.direction] };
      return mapLabel(turned, turnOffset);
    }
    case 'cableDefinition':
      return { ...o, start: p(o.start), end: p(o.end) };
    case 'cabinetView':
      return o; // `transformObjects` lehnt Ansichten ab (ADR 0047)
  }
}

/**
 * Leitungen, die `reconcileWires` als Ganzes mitnimmt (beide Enden an ausgewählten Objekten, selbst nicht
 * ausgewählt): Ihre Nummer dreht und spiegelt wie bei ausgewählten Leitungen mit.
 */
function turnCarriedLabels(b: ChangeBuilder, ids: ReadonlySet<EntityId>, op: Operation): void {
  const map = (v: Point): Point => transformPoint(v, { x: 0, y: 0 }, op);
  const wireIds = new Set([...ids].flatMap((id) => b.state.getAttachedWireIds(id)));
  for (const wid of [...wireIds].sort()) {
    const w = b.object(wid);
    if (w?.kind !== 'wire' || ids.has(wid) || w.label === null) continue;
    if (w.from.type === 'free' || w.to.type === 'free') continue;
    if (ids.has(w.from.objectId) && ids.has(w.to.objectId)) b.putObject(mapLabel(w, map));
  }
}

/**
 * Textlagen mitdrehen/-spiegeln. Ausnahme (M4 Review N9, Entscheidung architect): der Versatz des
 * Kontaktspiegels (`contactMirror`) bleibt unverändert, weil der Spiegel immer aufrecht unter der
 * Spule steht (Seitenachsen); der Querverweistext (`crossReference`) dreht wie die Platzhalter mit.
 */
function mapPlacements(
  placements: Readonly<Record<string, { readonly offset: Point; readonly visible: boolean }>>,
  f: (v: Point) => Point,
): Record<string, { offset: Point; visible: boolean }> {
  const out: Record<string, { offset: Point; visible: boolean }> = {};
  for (const [k, v] of Object.entries(placements)) {
    out[k] =
      k === CrossReferencePlacementKeys.contactMirror ? { ...v } : { ...v, offset: f(v.offset) };
  }
  return out;
}

function mirrorObject(o: PageObject, pivot: Point, axis: 'vertical' | 'horizontal'): PageObject {
  const p = (pt: Point): Point => mirrorPoint(pt, pivot, axis);
  const vertical = axis === 'vertical';
  const flip = (v: Point): Point => (vertical ? { x: -v.x + 0, y: v.y } : { x: v.x, y: -v.y + 0 });
  switch (o.kind) {
    case 'line':
      return { ...o, start: p(o.start), end: p(o.end) };
    case 'polyline':
      return { ...o, points: o.points.map(p) };
    case 'rectangle': {
      const a = p(o.origin);
      const c = p({ x: o.origin.x + o.width, y: o.origin.y + o.height });
      return {
        ...o,
        origin: { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y) },
        width: Math.abs(c.x - a.x),
        height: Math.abs(c.y - a.y),
      };
    }
    case 'image': {
      const a = p(o.origin);
      const c = p({ x: o.origin.x + o.width, y: o.origin.y + o.height });
      return {
        ...o,
        origin: { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y) },
        ...mirrorOrientation(o, axis),
      };
    }
    case 'circle':
      return { ...o, center: p(o.center) };
    case 'arc': {
      // Spiegelbild der überstrichenen Menge, Laufrichtung (Vorzeichen des Sweeps) bleibt erhalten
      const start = vertical ? 180_000 - o.startAngle - o.sweepAngle : -o.startAngle - o.sweepAngle;
      return { ...o, center: p(o.center), startAngle: norm(start) };
    }
    case 'text':
      // Schrift wird nie spiegelverkehrt: Leserichtung bleibt ein Spiegelbild der alten, die
      // Ausrichtung entlang der Spiegelachse wird getauscht.
      return {
        ...o,
        position: p(o.position),
        rotation: norm(-o.rotation),
        hAlign: vertical ? swapH(o.hAlign) : o.hAlign,
        vAlign: vertical ? o.vAlign : swapV(o.vAlign),
      };
    case 'dimension': {
      const base = { ...o, start: p(o.start), end: p(o.end) };
      if (o.orientation === 'aligned') return { ...base, offset: -o.offset + 0 };
      // waagerechte Maßlinie: y gespiegelt → Vorzeichen bei Spiegelung an der waagerechten Achse;
      // senkrechte Maßlinie: x gespiegelt → Vorzeichen bei Spiegelung an der senkrechten Achse
      const flips = o.orientation === 'horizontal' ? !vertical : vertical;
      return flips ? { ...base, offset: -o.offset + 0 } : base;
    }
    case 'symbol': {
      // Spiegeln an der senkrechten Achse: Drehung −r; an der waagerechten Achse: 180° − r
      // (My = R180 ∘ Mx); in beiden Fällen wechselt `mirrored`.
      const rotation = norm((vertical ? 0 : 180_000) - o.rotation) as SymbolRotation;
      return {
        ...o,
        position: p(o.position),
        rotation,
        mirrored: !o.mirrored,
        textPlacements: mapPlacements(o.textPlacements, flip),
      };
    }
    case 'wire':
      return mapLabel(mapWire(o, p), flip);
    case 'junction':
      return { ...o, position: p(o.position) };
    case 'potentialConnector':
    case 'continuation': {
      const direction = mirrorDirection(o.direction, axis);
      return mapLabel({ ...o, position: p(o.position), direction }, flip);
    }
    case 'cableDefinition':
      return { ...o, start: p(o.start), end: p(o.end) };
    case 'cabinetView':
      return o; // `transformObjects` lehnt Ansichten ab (ADR 0047)
  }
}

/** Reine Transformation eines Objekts (Drehpunkt in Seitenkoordinaten, ganzzahlig). */
export function transformPageObject(o: PageObject, pivot: Point, op: Operation): PageObject {
  if (op.type === 'mirror') return mirrorObject(o, pivot, op.axis);
  let cur = o;
  for (let i = 0; i < op.quarterTurns; i++) cur = rotateObject90(cur, pivot);
  return cur;
}

/** Reine Transformation eines Punkts (wie `transformPageObject`). */
export function transformPoint(p: Point, pivot: Point, op: Operation): Point {
  if (op.type === 'mirror') return mirrorPoint(p, pivot, op.axis);
  let cur = p;
  for (let i = 0; i < op.quarterTurns; i++) cur = rotatePoint90(cur, pivot);
  return cur;
}

/** Drehen/Spiegeln mehrerer Objekte um einen Drehpunkt (ein Undo-Schritt). */
export function transformObjects(request: TransformRequest): Command {
  return {
    labelKey:
      request.operation.type === 'rotate' ? 'commands.rotateObjects' : 'commands.mirrorObjects',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      const pivot = roundDeep(request.pivot);
      if (!Number.isFinite(pivot.x) || !Number.isFinite(pivot.y)) return failResult('invalidPivot');
      const ids = new Set(request.objectIds);
      for (const id of ids) {
        const o = b.object(id);
        if (o === undefined) return failResult('unknownObject', { id });
        if (isLayerLocked(state, o.layerId)) return failResult('layerLocked', { id });
        // Eine Ansicht ist immer aufrecht (ADR 0047)
        if (o.kind === 'cabinetView') {
          return reject('commandErrors.cabinet.notTransformable', { id });
        }
        const turned = transformPageObject(o, pivot, request.operation);
        // Eine Leitung, die an nicht gewählten Objekten hängt, bleibt liegen: auch ihre Beschriftung (M13 N2).
        const stays =
          o.kind === 'wire' &&
          [o.from, o.to].some((e) => e.type !== 'free' && !ids.has(e.objectId));
        b.putObject(stays && turned.kind === 'wire' ? { ...turned, label: o.label } : turned);
      }
      // Pflicht 1 (wiringEditing.ts): Leitungen mitführen
      reconcileWires(new WireDraft(b), {
        whole: { ids, map: (p) => transformPoint(p, pivot, request.operation) },
      });
      turnCarriedLabels(b, ids, request.operation);
      return ok(b.build());
    },
  };
}
