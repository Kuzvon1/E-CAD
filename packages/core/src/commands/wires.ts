import type { ChangeSet } from '../contracts/changes';
import type { Command } from '../contracts/commands';
import { BuiltinIds } from '../contracts/document';
import type { EntityId, PageObject } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type { Coord, Point } from '../contracts/geometry';
import type { DrawWireInput, WireEndTarget, WirePatch } from '../contracts/wiringEditing';
import type {
  JunctionObject,
  JunctionStyle,
  WireAttributes,
  WireEnd,
  WireObject,
} from '../contracts/wiring';
import { DefaultWireAttributes, JunctionLimits, WireLimits } from '../contracts/wiring';
import { applyChangeSet } from '../model/changes';
import { ok } from '../result';
import { isElectricalPage } from '../rules/discipline';
import { simplifyRoute } from '../routing/simplify';
import { anchorKindMatches, resolveWireEnd, sameWireEnd } from '../wiring/anchors';
import { viewWirePoints } from '../wiring/routeRequest';
import { ChangeBuilder } from './builder';
import { failResult, isLayerLocked } from './helpers';
import { applyWireNumbers, planWireNumbers } from './numbering';
import { WireDraft, finishVertices, reconcileWires } from './wireSupport';

/**
 * Leitungsbefehle (wiringEditing.ts, ADR 0024): Ziehen mit Auto-Routing, Abzweig auf Leitung (Teilen +
 * Knoten), Attribute, Knickpunkte, Segment ziehen, Neu routen, Ende neu verbinden, Knotendarstellung.
 */

const eq = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;
const roundPoint = (p: Point): Point => ({ x: Math.round(p.x) + 0, y: Math.round(p.y) + 0 });

/** Laufende Teilungen innerhalb eines Commands: ursprüngliche Leitung → weitere Teile. */
type Splits = Map<EntityId, EntityId[]>;

interface DrawContext {
  readonly d: WireDraft;
  readonly generateId: () => EntityId;
  /** Leitungen, deren Geometrie der Command festgelegt hat. */
  readonly settled: Set<EntityId>;
  readonly splits: Splits;
}

function lookupWire(b: ChangeBuilder, id: EntityId): EcadResult<WireObject> {
  const o = b.object(id);
  if (o === undefined) return failResult('unknownObject', { id });
  if (o.kind !== 'wire') return failResult('wrongObjectKind', { id });
  if (isLayerLocked(b.state, o.layerId)) return failResult('layerLocked', { id });
  return ok(o);
}

/**
 * Abstand² und gerundeter Lotfußpunkt von `p` auf Segment a–b. Auf waagerechten/senkrechten Segmenten
 * wird der Fußpunkt entlang des Segments auf das Raster gelegt (innerhalb des Segments).
 */
function project(
  p: Point,
  a: Point,
  b: Point,
  grid: number,
): { readonly dist: number; readonly q: Point } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  const fx = a.x + t * dx;
  const fy = a.y + t * dy;
  const dist = (p.x - fx) ** 2 + (p.y - fy) ** 2;
  const snap = (v: number, lo: number, hi: number): number => {
    const g = Math.round(v / grid) * grid;
    return g >= lo && g <= hi ? g + 0 : Math.round(v) + 0;
  };
  if (dy === 0 && dx !== 0) {
    return { dist, q: { x: snap(fx, Math.min(a.x, b.x), Math.max(a.x, b.x)), y: a.y } };
  }
  if (dx === 0 && dy !== 0) {
    return { dist, q: { x: a.x, y: snap(fy, Math.min(a.y, b.y), Math.max(a.y, b.y)) } };
  }
  return { dist, q: roundPoint({ x: fx, y: fy }) };
}

function newJunction(
  ctx: DrawContext,
  pageId: EntityId,
  layerId: EntityId,
  position: Point,
): JunctionObject {
  const { b } = ctx.d;
  const junction: JunctionObject = {
    id: ctx.generateId(),
    pageId,
    layerId,
    z: b.topZ(pageId, layerId) + 1,
    kind: 'junction',
    position,
    style: b.state.settings.wires.junctionStyle,
  };
  b.putObject(junction);
  return junction;
}

/**
 * Teilt eine Leitung im Punkt `q` auf Segment `segment` (Index im Linienzug) und legt dort einen Knoten
 * an. Erster Teil behält ID und Beschriftung, der zweite bekommt eine neue ID (Attribute bleiben an beiden).
 */
function splitWire(
  ctx: DrawContext,
  root: EntityId,
  w: WireObject,
  pts: readonly Point[],
  segment: number,
  q: Point,
): WireEnd {
  const { b } = ctx.d;
  const a = pts[segment] ?? q;
  const c = pts[segment + 1] ?? q;
  // Knickpunkte vor und nach dem Teilungspunkt (Indizes im Linienzug, Endpunkte ausgenommen)
  let firstInner = pts.slice(1, segment + 1);
  let secondInner = pts.slice(segment + 1, -1);
  if (eq(q, a)) firstInner = pts.slice(1, segment);
  if (eq(q, c)) secondInner = pts.slice(segment + 2, -1);
  const junction = newJunction(ctx, w.pageId, w.layerId, q);
  const at: WireEnd = { type: 'junction', objectId: junction.id };
  const first: WireObject = { ...w, to: at, vertices: firstInner };
  const second: WireObject = {
    ...w,
    id: ctx.generateId(),
    from: at,
    vertices: secondInner,
    label: null,
    z: b.topZ(w.pageId, w.layerId) + 1,
  };
  b.putObject(first);
  b.putObject(second);
  ctx.settled.add(first.id).add(second.id);
  const parts = ctx.splits.get(root) ?? [];
  parts.push(second.id);
  ctx.splits.set(root, parts);
  return at;
}

/** Löst ein Zeichenziel zu einem Anker auf (teilt ggf. eine Leitung). */
function resolveTarget(
  ctx: DrawContext,
  pageId: EntityId,
  target: WireEndTarget,
  forbiddenWire?: EntityId,
): EcadResult<WireEnd> {
  const { b } = ctx.d;
  if (target.type === 'free') return ok({ type: 'free', point: roundPoint(target.point) });
  if (target.type !== 'onWire') {
    const o = b.object(target.objectId);
    if (o === undefined) return failResult('unknownObject', { id: target.objectId });
    if (o.pageId !== pageId) return failResult('wrongPage', { id: target.objectId });
    if (!anchorKindMatches(target, o)) return failResult('invalidAnchor', { id: target.objectId });
    if (resolveWireEnd(ctx.d.view, target) === null) {
      return failResult('unknownConnection', { id: target.objectId });
    }
    return ok(target);
  }
  const rootId = target.wireId;
  const root = b.object(rootId);
  if (root === undefined) return failResult('unknownObject', { id: rootId });
  if (root.kind !== 'wire') return failResult('wrongObjectKind', { id: rootId });
  if (root.pageId !== pageId) return failResult('wrongPage', { id: rootId });
  if (isLayerLocked(b.state, root.layerId)) return failResult('layerLocked', { id: rootId });
  const candidates = [rootId, ...(ctx.splits.get(rootId) ?? [])];
  if (forbiddenWire !== undefined && candidates.includes(forbiddenWire)) {
    return failResult('invalidAnchor', { id: rootId });
  }
  const p = roundPoint(target.point);
  let best: { w: WireObject; pts: Point[]; segment: number; q: Point; dist: number } | null = null;
  for (const id of candidates) {
    const w = b.object(id);
    if (w?.kind !== 'wire') continue;
    const pts = viewWirePoints(ctx.d.view, w);
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first === undefined || last === undefined) continue;
    // Punkt auf einem Leitungsende: dessen Anker verwenden (freies Ende → Knoten anlegen)
    for (const which of ['from', 'to'] as const) {
      const endPoint = which === 'from' ? first : last;
      if (!eq(endPoint, p)) continue;
      const end = w[which];
      if (end.type !== 'free') return ok(end);
      const junction = newJunction(ctx, w.pageId, w.layerId, p);
      const at: WireEnd = { type: 'junction', objectId: junction.id };
      b.putObject({ ...w, [which]: at });
      ctx.settled.add(w.id);
      return ok(at);
    }
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const c = pts[i + 1];
      if (a === undefined || c === undefined) continue;
      const r = project(p, a, c, ctx.d.grid(pageId));
      if (best === null || r.dist < best.dist) best = { w, pts, segment: i, q: r.q, dist: r.dist };
    }
  }
  if (best === null) return failResult('unknownObject', { id: rootId });
  // Lotfußpunkt fällt auf ein Leitungsende → dessen Anker
  const first = best.pts[0];
  const last = best.pts[best.pts.length - 1];
  if (first !== undefined && eq(best.q, first) && best.w.from.type !== 'free')
    return ok(best.w.from);
  if (last !== undefined && eq(best.q, last) && best.w.to.type !== 'free') return ok(best.w.to);
  if ((first !== undefined && eq(best.q, first)) || (last !== undefined && eq(best.q, last))) {
    return resolveTarget(ctx, pageId, { type: 'onWire', wireId: rootId, point: best.q });
  }
  return ok(splitWire(ctx, rootId, best.w, best.pts, best.segment, best.q));
}

/** Prüft die Belegung der Knoten an den Ankern einer Leitung (≤ `JunctionLimits.maxWires`). */
function checkJunctions(b: ChangeBuilder, w: WireObject): EcadResult<void> {
  for (const end of [w.from, w.to]) {
    if (end.type !== 'junction') continue;
    if (b.attachedWires(end.objectId).length > JunctionLimits.maxWires) {
      return failResult('junctionFull', { id: end.objectId });
    }
  }
  return ok(undefined);
}

function withNumberSource(
  base: WireAttributes,
  patch: Partial<WireAttributes> | undefined,
): WireAttributes {
  if (patch === undefined) return base;
  const merged = { ...base, ...patch };
  if (patch.number !== undefined && patch.numberSource === undefined) {
    return { ...merged, numberSource: patch.number === '' ? 'none' : 'manual' };
  }
  return merged;
}

function drawOne(ctx: DrawContext, input: DrawWireInput): EcadResult<WireObject> {
  const { d } = ctx;
  const { b } = d;
  const state = b.state;
  if (b.page(input.pageId) === undefined) return failResult('unknownPage', { id: input.pageId });
  const layerId = input.layerId ?? BuiltinIds.layers.wires;
  const layer = state.layers.get(layerId);
  if (layer === undefined) return failResult('unknownLayer', { id: layerId });
  if (layer.locked) return failResult('layerLocked', { id: layerId });
  const from = resolveTarget(ctx, input.pageId, input.from);
  if (!from.ok) return from;
  const to = resolveTarget(ctx, input.pageId, input.to);
  if (!to.ok) return to;
  if (sameWireEnd(from.value, to.value)) return failResult('sameAnchor');
  const start = d.endpoint(from.value);
  const end = d.endpoint(to.value);
  if (start === null || end === null) return failResult('unknownObject');
  const grid = d.grid(input.pageId);
  let inner: Point[];
  if (input.vertices !== undefined) {
    if (input.vertices.length > WireLimits.maxVertices) return failResult('tooManyVertices');
    const pts = simplifyRoute([start.point, ...input.vertices.map(roundPoint), end.point]);
    inner = pts.slice(1, -1);
  } else {
    if (eq(start.point, end.point)) return failResult('degenerateWire');
    inner = d.route(input.pageId, start, end, new Set()).slice(1, -1);
  }
  if (inner.length === 0 && eq(start.point, end.point)) return failResult('degenerateWire');
  const settings = state.settings.wires;
  const wire: WireObject = {
    id: ctx.generateId(),
    pageId: input.pageId,
    layerId,
    z: b.topZ(input.pageId, layerId) + 1,
    kind: 'wire',
    from: from.value,
    to: to.value,
    vertices: finishVertices(start.point, inner, end.point, grid, start.direction, true),
    routing: input.vertices !== undefined ? 'manual' : (input.routing ?? settings.defaultRouting),
    attributes: withNumberSource(
      {
        ...DefaultWireAttributes,
        // Querschnitt und Farbe haben nur elektrische Leitungen (M11).
        crossSection: isElectricalPage(state, input.pageId) ? settings.defaultCrossSection : null,
        color: isElectricalPage(state, input.pageId) ? settings.defaultColor : null,
      },
      input.attributes,
    ),
    stroke: { color: null, width: null, lineType: null },
    label: null,
  };
  b.putObject(wire);
  ctx.settled.add(wire.id);
  const full = checkJunctions(b, wire);
  if (!full.ok) return full;
  return ok(wire);
}

/**
 * „Nummerieren beim Zeichnen“ (`WireNumberingSettings.numberOnDraw`, ADR 0021): die neuen Leitungen
 * (einschließlich bei Abzweigen neu entstandener Teile ohne Nummer) werden im selben ChangeSet wie `numberWires({ scope: wires, overwrite: 'none' })` nummeriert – auf dem
 * Zustand NACH dem Zeichnen, damit eine Leitung, die ein nummeriertes Netz verlängert, dessen Nummer
 * übernimmt. Leitungen mit vorgegebener (manueller) Nummer bleiben unverändert.
 */
function numberOnDraw(b: ChangeBuilder): EcadResult<ChangeSet> {
  const cs = b.build();
  // Neue Leitungen inkl. abgeteilter Teile (die tragen ggf. die Nummer der geteilten Leitung).
  const drawn: EntityId[] = [];
  for (const c of cs.changes) {
    if (c.kind === 'pageObject' && c.before === null && c.after?.kind === 'wire') drawn.push(c.id);
  }
  const next = applyChangeSet(b.state, cs);
  if (!next.ok) return next;
  const plan = planWireNumbers(next.value, {
    scope: { type: 'wires', wireIds: drawn },
    overwrite: 'none',
  });
  if (!plan.ok) return plan;
  if (plan.value.size === 0) return ok(cs);
  applyWireNumbers(b, plan.value);
  return ok(b.build());
}

function drawCommand(inputs: readonly DrawWireInput[], labelKey: string): Command {
  return {
    labelKey,
    prepare({ state, generateId }) {
      const b = new ChangeBuilder(state);
      const ctx: DrawContext = {
        d: new WireDraft(b),
        generateId,
        settled: new Set(),
        splits: new Map(),
      };
      for (const input of inputs) {
        const r = drawOne(ctx, input);
        if (!r.ok) return r;
      }
      reconcileWires(ctx.d, { settled: ctx.settled });
      if (!state.settings.wires.numbering.numberOnDraw) return ok(b.build());
      return numberOnDraw(b);
    },
  };
}

/** Zieht eine Leitung (Auto-Routing ohne `vertices`, Abzweig bei `onWire`). Ein Undo-Schritt. */
export function drawWire(input: DrawWireInput): Command {
  return drawCommand([input], 'commands.drawWire');
}

/** Mehrere Leitungen in einem Schritt (z. B. drei Phasen parallel). */
export function drawWires(inputs: readonly DrawWireInput[]): Command {
  return drawCommand(inputs, inputs.length === 1 ? 'commands.drawWire' : 'commands.drawWires');
}

/** Ändert Attribute, Stil, Beschriftung, Layer oder Routing-Modus (Wechsel auf `auto` routet neu). */
export function updateWires(wireIds: readonly EntityId[], patch: WirePatch): Command {
  return {
    labelKey: 'commands.updateWires',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      const d = new WireDraft(b);
      if (patch.layerId !== undefined) {
        const layer = state.layers.get(patch.layerId);
        if (layer === undefined) return failResult('unknownLayer', { id: patch.layerId });
        if (layer.locked) return failResult('layerLocked', { id: patch.layerId });
      }
      for (const id of new Set(wireIds)) {
        const r = lookupWire(b, id);
        if (!r.ok) return r;
        const w = r.value;
        let next: WireObject = {
          ...w,
          attributes: withNumberSource(w.attributes, patch.attributes),
          ...(patch.stroke === undefined ? {} : { stroke: patch.stroke }),
          ...(patch.label === undefined ? {} : { label: patch.label }),
          ...(patch.layerId === undefined ? {} : { layerId: patch.layerId }),
          ...(patch.routing === undefined ? {} : { routing: patch.routing }),
        };
        if (
          patch.attributes?.crossSection !== undefined &&
          patch.attributes.crossSection !== null
        ) {
          next = {
            ...next,
            attributes: {
              ...next.attributes,
              crossSection: Math.round(patch.attributes.crossSection),
            },
          };
        }
        if (patch.routing === 'auto' && w.routing !== 'auto') {
          const routed = routeVertices(d, next);
          if (routed !== null) next = { ...next, vertices: routed };
        }
        b.putObject(next);
      }
      return ok(b.build());
    },
  };
}

/** Leitung mit neu gerouteten Knickpunkten (unverändert, wenn ein Anker fehlt). */
export function rerouteInDraft(d: WireDraft, w: WireObject): WireObject {
  const vertices = routeVertices(d, w);
  return vertices === null ? w : { ...w, vertices };
}

/** Neu geroutete Knickpunkte einer Leitung im Entwurf (`null`, wenn ein Anker fehlt). */
function routeVertices(d: WireDraft, w: WireObject): Point[] | null {
  const start = d.endpoint(w.from);
  const end = d.endpoint(w.to);
  if (start === null || end === null) return null;
  const pts = eq(start.point, end.point)
    ? [start.point, end.point]
    : d.route(w.pageId, start, end, new Set([w.id]));
  return finishVertices(
    start.point,
    pts.slice(1, -1),
    end.point,
    d.grid(w.pageId),
    start.direction,
    true,
  );
}

/**
 * Verschiebt ein Segment senkrecht zu seiner Richtung um `offset` (gerundet). Endsegmente bekommen einen
 * zusätzlichen Knick (Stummel um ein Rasterfeld bzw. die halbe Segmentlänge am verankerten Ende).
 * Setzt `routing: 'manual'`.
 */
export function moveWireSegment(wireId: EntityId, segmentIndex: number, offset: Coord): Command {
  return {
    labelKey: 'commands.moveWireSegment',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      const d = new WireDraft(b);
      const r = lookupWire(b, wireId);
      if (!r.ok) return r;
      const w = r.value;
      const off = Math.round(offset) + 0;
      if (!Number.isFinite(off)) return failResult('invalidOffset');
      const pts = viewWirePoints(d.view, w);
      const n = pts.length;
      if (!Number.isSafeInteger(segmentIndex) || segmentIndex < 0 || segmentIndex > n - 2) {
        return failResult('invalidSegment', { index: segmentIndex });
      }
      const a = pts[segmentIndex];
      const c = pts[segmentIndex + 1];
      if (a === undefined || c === undefined) return failResult('invalidSegment');
      const horizontal = a.y === c.y && a.x !== c.x;
      const vertical = a.x === c.x && a.y !== c.y;
      if (!horizontal && !vertical) return failResult('invalidSegment', { index: segmentIndex });
      if (off === 0) return ok({ changes: [] });
      const shift = (p: Point): Point =>
        horizontal ? { x: p.x, y: p.y + off } : { x: p.x + off, y: p.y };
      const grid = d.grid(w.pageId);
      const len = Math.abs(c.x - a.x) + Math.abs(c.y - a.y);
      const step = Math.max(1, Math.min(grid, Math.floor(len / 2)));
      const toward = (p: Point, q: Point): Point => ({
        x: p.x + Math.sign(q.x - p.x) * step,
        y: p.y + Math.sign(q.y - p.y) * step,
      });
      const head = segmentIndex === 0 ? [a, toward(a, c), shift(toward(a, c))] : [shift(a)];
      const tail = segmentIndex + 1 === n - 1 ? [shift(toward(c, a)), toward(c, a), c] : [shift(c)];
      const next = [
        ...pts.slice(0, segmentIndex),
        ...head,
        ...tail,
        ...pts.slice(segmentIndex + 2),
      ];
      const start = d.endpoint(w.from);
      const first = next[0];
      const last = next[next.length - 1];
      if (start === null || first === undefined || last === undefined) {
        return failResult('invalidSegment');
      }
      b.putObject({
        ...w,
        routing: 'manual',
        vertices: finishVertices(first, next.slice(1, -1), last, grid, start.direction, true),
      });
      return ok(b.build());
    },
  };
}

/** Ersetzt die Knickpunkte (gerundet, doppelte/kollineare entfernt). Setzt `routing: 'manual'`. */
export function setWireVertices(wireId: EntityId, vertices: readonly Point[]): Command {
  return {
    labelKey: 'commands.setWireVertices',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      const d = new WireDraft(b);
      const r = lookupWire(b, wireId);
      if (!r.ok) return r;
      const w = r.value;
      if (vertices.length > WireLimits.maxVertices) return failResult('tooManyVertices');
      if (vertices.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
        return failResult('invalidOffset');
      }
      const start = d.endpoint(w.from);
      const end = d.endpoint(w.to);
      if (start === null || end === null) return failResult('unknownObject', { id: wireId });
      const pts = simplifyRoute([start.point, ...vertices.map(roundPoint), end.point]);
      if (pts.length <= 2 && eq(start.point, end.point)) return failResult('degenerateWire');
      b.putObject({
        ...w,
        routing: 'manual',
        vertices: finishVertices(
          start.point,
          pts.slice(1, -1),
          end.point,
          d.grid(w.pageId),
          start.direction,
          true,
        ),
      });
      return ok(b.build());
    },
  };
}

/** Routet Leitungen neu und setzt `routing: 'auto'`. */
export function rerouteWires(wireIds: readonly EntityId[]): Command {
  return {
    labelKey: 'commands.rerouteWires',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      const d = new WireDraft(b);
      for (const id of [...new Set(wireIds)].sort()) {
        const r = lookupWire(b, id);
        if (!r.ok) return r;
        const vertices = routeVertices(d, r.value);
        if (vertices === null) return failResult('unknownObject', { id });
        b.putObject({ ...r.value, routing: 'auto', vertices });
      }
      return ok(b.build());
    },
  };
}

/** Verankert ein Leitungsende neu (auch auf einer anderen Leitung → Abzweig). */
export function reconnectWireEnd(
  wireId: EntityId,
  end: 'from' | 'to',
  target: WireEndTarget,
): Command {
  return {
    labelKey: 'commands.reconnectWireEnd',
    prepare({ state, generateId }) {
      const b = new ChangeBuilder(state);
      const ctx: DrawContext = {
        d: new WireDraft(b),
        generateId,
        settled: new Set(),
        splits: new Map(),
      };
      const r = lookupWire(b, wireId);
      if (!r.ok) return r;
      const t = resolveTarget(ctx, r.value.pageId, target, wireId);
      if (!t.ok) return t;
      const w = b.object(wireId);
      if (w?.kind !== 'wire') return failResult('unknownObject', { id: wireId });
      const other = end === 'from' ? w.to : w.from;
      if (sameWireEnd(t.value, other)) return failResult('sameAnchor');
      const next: WireObject = { ...w, [end]: t.value };
      b.putObject(next);
      const full = checkJunctions(b, next);
      if (!full.ok) return full;
      reconcileWires(ctx.d, { settled: ctx.settled });
      return ok(b.build());
    },
  };
}

/** Darstellung eines Knotens. */
export function updateJunction(
  junctionId: EntityId,
  patch: { readonly style: JunctionStyle },
): Command {
  return {
    labelKey: 'commands.updateJunction',
    prepare({ state }) {
      const o: PageObject | undefined = state.pageObjects.get(junctionId);
      if (o === undefined) return failResult('unknownObject', { id: junctionId });
      if (o.kind !== 'junction') return failResult('wrongObjectKind', { id: junctionId });
      if (isLayerLocked(state, o.layerId)) return failResult('layerLocked', { id: junctionId });
      if (o.style === patch.style) return ok({ changes: [] });
      return ok({
        changes: [{ kind: 'pageObject', id: o.id, before: o, after: { ...o, ...patch } }],
      });
    },
  };
}
