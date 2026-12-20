import {
  buildRouteRequest,
  getAnchorCandidates,
  routeOrthogonal,
  simplifyRoute,
  wirePoints,
} from '@ecad/core';
import type {
  DocumentState,
  DrawCommand,
  DrawWireInput,
  EntityId,
  PageQueries,
  Point,
  ResolvedStroke,
  RouteEndpoint,
  SnapKind,
  Vec2,
  WireDirection,
  WireEndTarget,
} from '@ecad/core/contracts';

/**
 * Leitungswerkzeug (ADR 0024) ohne React und ohne Controller-Zustand: Fang auf Anker, Vorschau mit
 * Auto-Routing, Zusammensetzen des `drawWire`-Befehls. Der EditorController hält nur den Ablauf.
 */

/** Ergebnis des Fangs für ein Leitungsende. */
export interface WireTargetHit {
  readonly target: WireEndTarget;
  readonly point: Point;
  /** Abgangsrichtung (Symbolanschluss, Verbinder) oder `null` (Knoten, Leitung, freier Punkt). */
  readonly direction: WireDirection | null;
  /** Fangart für die Fangmarke; `null` = nichts gefangen (gerundeter Punkt). */
  readonly kind: SnapKind | null;
}

export interface WireSnapOptions {
  /** Fangradius in 1/100 mm. */
  readonly tolerance: number;
  readonly gridSize: number;
  /** Rasterfang aktiv (Anker werden immer gefangen). */
  readonly snapEnabled: boolean;
  readonly excludeIds?: ReadonlySet<EntityId> | undefined;
}

/** Fangreihenfolge des Werkzeugs: Anschluss > Knoten/Verbinder > Leitung > Raster (wireModel.ts). */
export const WireSnapKinds: readonly SnapKind[] = ['connection', 'junction', 'wire'];

const samePoint = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

/** Fängt einen Punkt und bildet daraus ein Leitungsziel (Anker, Abzweig auf Leitung oder freier Punkt). */
export function resolveWireTarget(
  state: DocumentState,
  queries: PageQueries,
  pageId: EntityId,
  page: Vec2,
  options: WireSnapOptions,
): WireTargetHit {
  const result = queries.snap(pageId, page, {
    kinds: options.snapEnabled ? [...WireSnapKinds, 'grid'] : WireSnapKinds,
    tolerance: options.tolerance,
    gridSize: options.gridSize,
    excludeIds: options.excludeIds,
  });
  const point = result.point;
  const free: WireTargetHit = {
    target: { type: 'free', point },
    point,
    direction: null,
    kind: result.kind,
  };
  const source = result.sourceId;
  if (source === null) return free;
  if (result.kind === 'connection' || result.kind === 'junction') {
    const candidate = getAnchorCandidates(state, source).find((c) => samePoint(c.position, point));
    if (candidate === undefined) return { ...free, kind: null };
    return { target: candidate.end, point, direction: candidate.direction, kind: result.kind };
  }
  if (result.kind === 'wire') {
    const wire = state.pageObjects.get(source);
    if (wire?.kind !== 'wire') return { ...free, kind: null };
    // Auf einem Leitungsende: dessen Anker verwenden (Abzweig entsteht dann nicht).
    const pts = wirePoints(state, wire);
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first !== undefined && samePoint(first, point) && wire.from.type !== 'free') {
      return { target: wire.from, point, direction: null, kind: 'wire' };
    }
    if (last !== undefined && samePoint(last, point) && wire.to.type !== 'free') {
      return { target: wire.to, point, direction: null, kind: 'wire' };
    }
    return {
      target: { type: 'onWire', wireId: source, point },
      point,
      direction: null,
      kind: 'wire',
    };
  }
  return free;
}

/** Ziel ist ein Anker bzw. eine Leitung (Klick beendet die Leitung), nicht ein freier Punkt. */
export function isAnchorHit(hit: WireTargetHit): boolean {
  return hit.target.type !== 'free';
}

/** Gleiches Ziel (gleicher Anker bzw. gleicher Punkt auf derselben Leitung). */
export function sameTarget(a: WireEndTarget, b: WireEndTarget): boolean {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'free':
      return b.type === 'free' && samePoint(a.point, b.point);
    case 'onWire':
      return b.type === 'onWire' && a.wireId === b.wireId && samePoint(a.point, b.point);
    case 'connection':
      return (
        b.type === 'connection' && a.objectId === b.objectId && a.connectionId === b.connectionId
      );
    default:
      return 'objectId' in b && a.objectId === b.objectId;
  }
}

/** Objekte, die das Routing einer Vorschau nicht als Hindernis bzw. Segment sehen soll. */
function excludesOf(...hits: readonly (WireTargetHit | null)[]): Set<EntityId> {
  const out = new Set<EntityId>();
  for (const hit of hits) {
    if (hit?.target.type === 'onWire') out.add(hit.target.wireId);
  }
  return out;
}

/** Route einer Teilstrecke (orthogonal, Hindernisse der Seite) als Linienzug [start, …, end]. */
export function routeLeg(
  state: DocumentState,
  pageId: EntityId,
  start: RouteEndpoint,
  end: RouteEndpoint,
  exclude: ReadonlySet<EntityId> = new Set(),
): Point[] {
  if (samePoint(start.point, end.point)) return [start.point];
  const request = buildRouteRequest(state, pageId, start, end, { excludeIds: exclude });
  return [...routeOrthogonal(request).points];
}

/**
 * Laufende Leitung: Start, bestätigte Zwischenpunkte (`path`, beginnt mit dem Startpunkt) und die
 * Vorschau der letzten Teilstrecke bis zum Cursor.
 */
export interface WireDrawing {
  readonly pageId: EntityId;
  readonly from: WireTargetHit;
  readonly path: readonly Point[];
  readonly preview: readonly Point[];
  readonly hover: WireTargetHit | null;
}

export function startWire(pageId: EntityId, from: WireTargetHit): WireDrawing {
  return { pageId, from, path: [from.point], preview: [], hover: null };
}

/** Anfang der aktuellen Teilstrecke (Startanker oder letzter Zwischenpunkt). */
function legStart(drawing: WireDrawing): RouteEndpoint {
  const last = drawing.path[drawing.path.length - 1] ?? drawing.from.point;
  return drawing.path.length <= 1
    ? { point: drawing.from.point, direction: drawing.from.direction }
    : { point: last, direction: null };
}

/** Routet die letzte Teilstrecke zum Cursorziel (Vorschau). */
export function updatePreview(
  state: DocumentState,
  drawing: WireDrawing,
  hover: WireTargetHit,
): WireDrawing {
  const preview = routeLeg(
    state,
    drawing.pageId,
    legStart(drawing),
    { point: hover.point, direction: hover.direction },
    excludesOf(drawing.from, hover),
  );
  return { ...drawing, preview, hover };
}

/**
 * Vorschau ohne neue Suche (Budget überschritten): letzte Route behalten und orthogonal zum Cursor
 * verlängern (ein Knick).
 */
export function stretchPreview(drawing: WireDrawing, hover: WireTargetHit): WireDrawing {
  const base = drawing.preview.length > 0 ? drawing.preview : [legStart(drawing).point];
  const kept = base.length > 1 ? base.slice(0, -1) : base;
  const tail = kept[kept.length - 1] ?? hover.point;
  const corner = { x: hover.point.x, y: tail.y };
  return { ...drawing, preview: simplifyRoute([...kept, corner, hover.point]), hover };
}

/** Setzt einen Zwischenpunkt: die letzte Teilstrecke bis `point` wird fest. */
export function addWaypoint(state: DocumentState, drawing: WireDrawing, point: Point): WireDrawing {
  const last = drawing.path[drawing.path.length - 1];
  if (last !== undefined && samePoint(last, point)) return drawing;
  const leg = routeLeg(
    state,
    drawing.pageId,
    legStart(drawing),
    { point, direction: null },
    excludesOf(drawing.from),
  );
  return { ...drawing, path: [...drawing.path, ...leg.slice(1)], preview: [] };
}

/**
 * Befehlseingabe zum Beenden an `to`. Ohne Zwischenpunkte routet der Befehl selbst (`routing: 'auto'`),
 * mit Zwischenpunkten wird der gezeichnete Linienzug übernommen (`manual`).
 */
export function finishInput(
  state: DocumentState,
  drawing: WireDrawing,
  to: WireTargetHit,
): DrawWireInput | null {
  if (drawing.path.length <= 1) {
    if (sameTarget(drawing.from.target, to.target)) return null;
    if (samePoint(drawing.from.point, to.point)) return null;
    return { pageId: drawing.pageId, from: drawing.from.target, to: to.target };
  }
  const leg = routeLeg(
    state,
    drawing.pageId,
    legStart(drawing),
    { point: to.point, direction: to.direction },
    excludesOf(drawing.from, to),
  );
  const full = simplifyRoute([...drawing.path, ...leg.slice(1)]);
  if (full.length < 2) return null;
  return {
    pageId: drawing.pageId,
    from: drawing.from.target,
    to: to.target,
    vertices: full.slice(1, -1),
  };
}

/** Beenden mit freiem Ende am letzten Zwischenpunkt (Doppelklick). */
export function finishAtLastWaypoint(drawing: WireDrawing): DrawWireInput | null {
  const path = drawing.path;
  const end = path[path.length - 1];
  if (path.length < 2 || end === undefined) return null;
  return {
    pageId: drawing.pageId,
    from: drawing.from.target,
    to: { type: 'free', point: end },
    vertices: path.slice(1, -1),
  };
}

export const WirePreviewStroke: ResolvedStroke = { color: '#1f6feb', width: 25, lineType: 'solid' };

/** Vorschau im Overlay: fester Linienzug plus Teilstrecke zum Cursor. */
export function wirePreviewCommands(drawing: WireDrawing): DrawCommand[] {
  const pts = [...drawing.path, ...drawing.preview.slice(1)];
  if (pts.length < 2) return [];
  return [
    {
      op: 'polyline',
      points: pts.flatMap((p) => [p.x, p.y]),
      closed: false,
      stroke: WirePreviewStroke,
      fill: null,
    },
  ];
}

// ---------------------------------------------------------------------------
// Mehrfachleitung (Umschalt+Ziehen über mehrere Anschlüsse)
// ---------------------------------------------------------------------------

/** Fügt einen überstrichenen Anker hinzu (nur Anker, keine Doppelten). */
export function addSweepHit(hits: readonly WireTargetHit[], hit: WireTargetHit): WireTargetHit[] {
  if (hit.target.type === 'free' || hit.target.type === 'onWire') return [...hits];
  if (hits.some((h) => sameTarget(h.target, hit.target))) return [...hits];
  return [...hits, hit];
}

/** Paart Start- und Zielanker in Überstreich-Reihenfolge zu einem `drawWires`-Aufruf. */
export function pairInputs(
  pageId: EntityId,
  starts: readonly WireTargetHit[],
  targets: readonly WireTargetHit[],
): DrawWireInput[] | null {
  if (starts.length === 0 || starts.length !== targets.length) return null;
  const out: DrawWireInput[] = [];
  starts.forEach((start, i) => {
    const target = targets[i];
    if (target !== undefined) out.push({ pageId, from: start.target, to: target.target });
  });
  return out;
}

/** Vorschau der Mehrfachleitung: je Start eine Linie, parallel zum Cursor versetzt. */
export function sweepPreviewCommands(
  starts: readonly WireTargetHit[],
  cursor: Point,
): DrawCommand[] {
  const first = starts[0];
  if (first === undefined) return [];
  return starts.map((s) => {
    const dx = s.point.x - first.point.x;
    const dy = s.point.y - first.point.y;
    const end = { x: cursor.x + dx, y: cursor.y + dy };
    const corner = { x: s.point.x, y: end.y };
    return {
      op: 'polyline' as const,
      points: [s.point.x, s.point.y, corner.x, corner.y, end.x, end.y],
      closed: false,
      stroke: WirePreviewStroke,
      fill: null,
    };
  });
}
