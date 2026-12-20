import type { EntityId, PageObject } from '../contracts/document';
import type { Point } from '../contracts/geometry';
import type { RouteEndpoint } from '../contracts/routing';
import type { WireDirection, WireEnd, WireObject } from '../contracts/wiring';
import { WireLimits } from '../contracts/wiring';
import { adjustRoute } from '../routing/adjust';
import { routeOrthogonal } from '../routing/route';
import { simplifyRoute } from '../routing/simplify';
import type { DocumentState } from '../contracts/commands';
import { anchorKindMatches, resolveWireEnd, stateLookup } from '../wiring/anchors';
import { wirePoints } from '../wiring/layout';
import {
  collectObstacles,
  pageWireIds,
  routeRequestFromView,
  viewWirePoints,
  type RouteView,
} from '../wiring/routeRequest';
import type { ChangeBuilder } from './builder';

/**
 * Gemeinsame Leitungslogik der Commands (wiringEditing.ts, Pflichten 1–5): Entwurfs-Lesezugriff für das
 * Routing, gültige Knickpunkte (keine doppelten Punkte, keine entartete Leitung) und das Nachführen
 * angehängter Leitungen nach einer Änderung (`reconcileWires`).
 */

/** Linienzüge der Leitungen eines (unveränderlichen) Zustands. */
const basePoints = new WeakMap<DocumentState, Map<EntityId, readonly Point[]>>();

const DirVec: Readonly<Record<WireDirection, Point>> = {
  up: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

const eq = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

type Obstacles = ReturnType<typeof collectObstacles>;

/** Entwurf eines Commands mit Lesezugriff für Routing und zwischengespeicherten Hindernissen. */
export class WireDraft {
  readonly view: RouteView;
  private readonly obstacles = new Map<EntityId, Obstacles>();
  private readonly wireIds = new Map<EntityId, { revision: number; ids: EntityId[] }>();
  /** Ist der Linienzug der Leitung im Entwurf gegenüber dem Ausgangszustand unverändert? */
  private untouched(w: WireObject): boolean {
    const b = this.b;
    if (b.touchedObject(w.id)) return false;
    for (const end of [w.from, w.to]) {
      if (end.type === 'free') continue;
      if (b.touchedObject(end.objectId)) return false;
      if (b.touchedAnySymbol) {
        const o = b.object(end.objectId);
        if (o?.kind === 'symbol' && b.touchedSymbol(o.symbolId)) return false;
      }
    }
    return true;
  }

  /** Linienzug einer Leitung im Entwurf; unveränderte Leitungen aus dem Zwischenspeicher des Zustands. */
  wirePoints(w: WireObject): readonly Point[] {
    if (!this.untouched(w)) return viewWirePoints(this.view, w);
    let cache = basePoints.get(this.b.state);
    if (cache === undefined) {
      cache = new Map();
      basePoints.set(this.b.state, cache);
    }
    let pts = cache.get(w.id);
    if (pts === undefined) {
      pts = wirePoints(this.b.state, w);
      cache.set(w.id, pts);
    }
    return pts;
  }

  constructor(readonly b: ChangeBuilder) {
    this.view = {
      object: (id) => b.object(id),
      projectSymbol: (id) => b.symbol(id),
      potential: (id) => b.potential(id),
      pageObjectIds: (pageId) => b.pageObjectIds(pageId),
      pageGrid: (pageId) => b.page(pageId)?.gridSize ?? b.state.settings.gridSize,
    };
  }

  /** Raster der Seite (1/100 mm, ≥ 1). */
  grid(pageId: EntityId): number {
    return Math.max(1, Math.round(this.view.pageGrid(pageId)));
  }

  /** Hindernisse neu sammeln (nach Änderungen an Symbolen/Verbindern im Entwurf). */
  invalidate(): void {
    this.obstacles.clear();
  }

  /** Lage eines Ankers im Entwurf. */
  endpoint(end: WireEnd): RouteEndpoint | null {
    const r = resolveWireEnd(this.view, end);
    return r === null ? null : { point: r.position, direction: r.direction };
  }

  /** Auto-Routing im Entwurf; vollständiger Linienzug. */
  route(
    pageId: EntityId,
    start: RouteEndpoint,
    end: RouteEndpoint,
    excludeIds: ReadonlySet<EntityId>,
  ): readonly Point[] {
    let obstacles = this.obstacles.get(pageId);
    if (obstacles === undefined) {
      obstacles = collectObstacles(this.view, pageId);
      this.obstacles.set(pageId, obstacles);
    }
    let wires = this.wireIds.get(pageId);
    if (wires?.revision !== this.b.objectSetRevision) {
      wires = { revision: this.b.objectSetRevision, ids: pageWireIds(this.view, pageId) };
      this.wireIds.set(pageId, wires);
    }
    return routeOrthogonal(
      routeRequestFromView(this.view, pageId, start, end, {
        excludeIds,
        obstacles,
        wireIds: wires.ids,
        wirePoints: (w) => this.wirePoints(w),
      }),
    ).points;
  }
}

/**
 * Innere Knickpunkte für einen Linienzug `start → inner → end`, gültig nach den Modellregeln:
 * gerundet, ohne aufeinanderfolgende gleiche Punkte (auch nicht mit den Endpunkten), ≤
 * `WireLimits.maxVertices`. `simplify` entfernt zusätzlich kollineare Punkte. Fallen Start und Ende ohne
 * Knick zusammen, entsteht ein Stummel um ein Rasterfeld (Abgangsrichtung, sonst rechts), damit die
 * Leitung gültig bleibt.
 */
export function finishVertices(
  start: Point,
  inner: readonly Point[],
  end: Point,
  grid: number,
  startDirection: WireDirection | null,
  simplify: boolean,
): Point[] {
  const rounded = inner.map((p) => ({ x: Math.round(p.x) + 0, y: Math.round(p.y) + 0 }));
  let pts: Point[];
  if (simplify) {
    pts = [...simplifyRoute([start, ...rounded, end])];
  } else {
    pts = [start];
    for (const p of rounded) {
      const last = pts[pts.length - 1];
      if (last === undefined || !eq(last, p)) pts.push(p);
    }
    while (pts.length > 1) {
      const last = pts[pts.length - 1];
      if (last === undefined || !eq(last, end)) break;
      pts.pop();
    }
    pts.push(end);
  }
  let out = pts.slice(1, -1);
  if (out.length > WireLimits.maxVertices) {
    const corner = { x: end.x, y: start.y };
    out = eq(corner, start) || eq(corner, end) ? [] : [corner];
  }
  if (out.length === 0 && eq(start, end)) {
    const d = DirVec[startDirection ?? 'right'];
    out = [{ x: start.x + d.x * grid + 0, y: start.y + d.y * grid + 0 }];
  }
  return out;
}

/** Ziele (Objekt-IDs) der Anker einer Leitung. */
export function wireTargetIds(w: WireObject): EntityId[] {
  const out: EntityId[] = [];
  if (w.from.type !== 'free') out.push(w.from.objectId);
  if (w.to.type !== 'free') out.push(w.to.objectId);
  return out;
}

/** Ganzheitliche Transformation eines Commands (Verschieben, Drehen, Spiegeln). */
export interface WholeTransform {
  /** Vom Command transformierte Objekte (Auswahl). */
  readonly ids: ReadonlySet<EntityId>;
  readonly map: (p: Point) => Point;
}

export interface ReconcileOptions {
  readonly whole?: WholeTransform;
  /** Endpunkte vor dem Command für Leitungen, die der Zustand nicht kennt (z. B. eingefügte). */
  readonly previous?: ReadonlyMap<
    EntityId,
    { readonly start: RouteEndpoint; readonly end: RouteEndpoint }
  >;
  /** Leitungen, deren Geometrie der Command selbst festgelegt hat (nur Gültigkeit herstellen). */
  readonly settled?: ReadonlySet<EntityId>;
  /** Zusätzlich zu betrachtende Leitungen. */
  readonly extraWires?: Iterable<EntityId>;
}

/** Ist der Anker im Entwurf gültig (Ziel existiert, gleiche Seite, passende Art, Anschluss bekannt)? */
function anchorValid(d: WireDraft, w: WireObject, end: WireEnd): boolean {
  if (end.type === 'free') return true;
  const o: PageObject | undefined = d.b.object(end.objectId);
  if (o?.pageId !== w.pageId || !anchorKindMatches(end, o)) return false;
  return resolveWireEnd(d.view, end) !== null;
}

/**
 * Führt Leitungen nach den Änderungen im Entwurf nach (wiringEditing.ts, Regeln 1, 2, 4, 5):
 * - Anker auf gelöschte Objekte bzw. entfallene Anschlüsse werden `free` an der letzten Position.
 * - Leitungen, deren beide Anker (bzw. sie selbst) ganzheitlich transformiert wurden, werden als Ganzes
 *   mittransformiert; passen Endpunkte oder Abgangsrichtungen sonst nicht mehr: `auto` (nicht selbst
 *   ausgewählt) → neu routen, sonst `adjustRoute` (eine selbst verschobene Leitung wird `manual`).
 * - Jede betrachtete Leitung bekommt gültige Knickpunkte (keine Doppelpunkte, nicht entartet).
 * - Knoten, an denen nach dem Command keine Leitung mehr hängt und die eine Leitung verloren haben,
 *   werden gelöscht.
 */
export function reconcileWires(d: WireDraft, options: ReconcileOptions = {}): void {
  const { b } = d;
  const state = b.state;
  const whole = options.whole;
  const wires = new Set<EntityId>(options.extraWires ?? []);
  const junctions = new Set<EntityId>();
  const addAttached = (id: EntityId): void => {
    for (const wid of state.getAttachedWireIds(id)) wires.add(wid);
  };
  for (const c of b.changedObjects()) {
    if (c.before?.kind === 'wire') {
      for (const end of [c.before.from, c.before.to]) {
        if (end.type === 'junction') junctions.add(end.objectId);
      }
    }
    if (c.after?.kind === 'wire') wires.add(c.id);
    else if (c.before?.kind !== 'wire') addAttached(c.id);
  }
  for (const sid of b.changedSymbolIds()) {
    for (const oid of state.getSymbolUsage(sid)) addAttached(oid);
  }

  const lookup = stateLookup(state);
  const identity = (p: Point): Point => p;
  for (const wid of [...wires].sort()) {
    const current = b.object(wid);
    if (current?.kind !== 'wire') continue;
    let w: WireObject = current;
    const orig = state.pageObjects.get(wid);
    const prev = options.previous?.get(wid);
    let prevStart: RouteEndpoint | null = prev?.start ?? null;
    let prevEnd: RouteEndpoint | null = prev?.end ?? null;
    if (prev === undefined && orig?.kind === 'wire') {
      const s = resolveWireEnd(lookup, orig.from);
      const e = resolveWireEnd(lookup, orig.to);
      prevStart = s === null ? null : { point: s.position, direction: s.direction };
      prevEnd = e === null ? null : { point: e.position, direction: e.direction };
    }
    const selected = whole?.ids.has(wid) === true;
    const inWhole =
      whole !== undefined &&
      (selected ||
        (w.from.type !== 'free' &&
          w.to.type !== 'free' &&
          whole.ids.has(w.from.objectId) &&
          whole.ids.has(w.to.objectId)));
    const map = inWhole ? whole.map : identity;
    if (inWhole && !selected) w = { ...w, vertices: w.vertices.map(map) };

    // Anker ins Leere → freies Ende an der letzten Position
    const fixEnd = (end: WireEnd, before: RouteEndpoint | null): WireEnd => {
      if (anchorValid(d, w, end) || before === null) return end;
      if (end.type === 'junction') junctions.add(end.objectId);
      return { type: 'free', point: map(before.point) };
    };
    w = { ...w, from: fixEnd(w.from, prevStart), to: fixEnd(w.to, prevEnd) };

    const start = d.endpoint(w.from);
    const end = d.endpoint(w.to);
    if (start === null || end === null) {
      b.putObject(w);
      continue;
    }
    const grid = d.grid(w.pageId);
    const settled = options.settled?.has(wid) === true || prevStart === null || prevEnd === null;
    let needsFix = false;
    let expStart = start.point;
    let expEnd = end.point;
    if (!settled && prevStart !== null && prevEnd !== null) {
      expStart = map(prevStart.point);
      expEnd = map(prevEnd.point);
      needsFix =
        !eq(expStart, start.point) ||
        !eq(expEnd, end.point) ||
        (!inWhole &&
          (prevStart.direction !== start.direction || prevEnd.direction !== end.direction));
    }
    if (needsFix) {
      let points: readonly Point[];
      if (w.routing === 'auto' && !selected) {
        points = d.route(w.pageId, start, end, new Set([wid]));
      } else {
        points = adjustRoute([expStart, ...w.vertices, expEnd], start, end, grid);
        if (selected) w = { ...w, routing: 'manual' };
      }
      w = {
        ...w,
        vertices: finishVertices(
          start.point,
          points.slice(1, -1),
          end.point,
          grid,
          start.direction,
          true,
        ),
      };
    } else {
      w = {
        ...w,
        vertices: finishVertices(start.point, w.vertices, end.point, grid, start.direction, false),
      };
    }
    b.putObject(w);
  }

  for (const jid of [...junctions].sort()) {
    const j = b.object(jid);
    if (j?.kind === 'junction' && b.attachedWires(jid).length === 0) b.removeObject(jid);
  }
}
