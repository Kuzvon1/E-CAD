import type { DocumentState } from '../contracts/commands';
import type { EntityId, PageObject } from '../contracts/document';
import type { Box, Coord, Point } from '../contracts/geometry';
import type {
  BuildRouteRequest,
  RouteEndpoint,
  RouteOptions,
  RouteRequest,
  RouteSegment,
} from '../contracts/routing';
import { RoutingDefaults } from '../contracts/routing';
import type { ProjectSymbol } from '../contracts/symbol';
import type { PotentialDefinition, WireObject } from '../contracts/wiring';
import { boxContainsPoint, boxIntersects } from '../geometry/box';
import { layoutSymbolInstance } from '../symbols/layout';
import { approximateTextMetrics } from '../text/metrics';
import { resolveWireEnd, type WiringLookup } from './anchors';
import { connectorGraphicBounds } from './layout';

/**
 * Brücke zwischen Dokumentzustand und Routing (Contract `BuildRouteRequest`, routing.ts): sammelt die
 * Hindernisse (Grafik-Hüllkörper von Symbolinstanzen und Verbindern) und die Segmente vorhandener
 * Leitungen einer Seite im Suchbereich.
 *
 * - Objekte von Start/Ziel: Der Contract übergibt nur Punkte. Ausgenommen werden deshalb alle Hindernisse,
 *   deren Hüllkörper den Start- oder Zielpunkt enthält (der Anschluss liegt auf der Grafik des eigenen
 *   Symbols), dazu `excludeIds`.
 * - Leitungen am Start-/Zielanker: Leitungen mit einem Endpunkt im Start- oder Zielpunkt liefern keine
 *   Segmente (sonst wäre der gemeinsame Anschluss ein kollineares Überdecken und die Suche fiele in die
 *   Ausweichlösung, z. B. bei einer zweiten Leitung am selben Symbolanschluss).
 */

/** Lesezugriff für den Routing-Aufbau (Zustand oder Entwurf eines Commands). */
export interface RouteView extends WiringLookup {
  potential(id: EntityId): PotentialDefinition | undefined;
  /** Objekt-IDs der Seite (Reihenfolge egal, Ergebnis wird sortiert). */
  pageObjectIds(pageId: EntityId): readonly EntityId[];
  /** Raster der Seite (1/100 mm). */
  pageGrid(pageId: EntityId): Coord;
}

interface Obstacle {
  readonly id: EntityId;
  readonly box: Box;
}

/** Grafik-Hüllkörper eines Hindernisses oder `null` (keine Hindernis-Art). */
export function obstacleBox(view: RouteView, o: PageObject): Box | null {
  switch (o.kind) {
    case 'symbol': {
      const sym = view.projectSymbol(o.symbolId);
      if (sym === undefined) return null;
      return layoutSymbolInstance(o, sym, {}, approximateTextMetrics).graphicBounds;
    }
    case 'potentialConnector':
      return connectorGraphicBounds(o, view.potential(o.potentialId)?.type);
    case 'continuation':
      return connectorGraphicBounds(o);
    default:
      return null;
  }
}

/** Linienzug einer Leitung im Lesezugriff (fehlende Anker fallen weg). */
export function viewWirePoints(view: WiringLookup, wire: WireObject): Point[] {
  const start = resolveWireEnd(view, wire.from);
  const end = resolveWireEnd(view, wire.to);
  const pts: Point[] = [];
  if (start !== null) pts.push(start.position);
  pts.push(...wire.vertices);
  if (end !== null) pts.push(end.position);
  return pts;
}

/** Hindernisse je Seite (nach ID sortiert); der Aufrufer darf das Ergebnis zwischenspeichern. */
export function collectObstacles(view: RouteView, pageId: EntityId): Obstacle[] {
  const ids = [...view.pageObjectIds(pageId)].sort();
  const out: Obstacle[] = [];
  for (const id of ids) {
    const o = view.object(id);
    if (o === undefined) continue;
    const box = obstacleBox(view, o);
    if (box !== null) out.push({ id, box });
  }
  return out;
}

/** Sortierte IDs der Leitungen einer Seite. */
export function pageWireIds(view: RouteView, pageId: EntityId): EntityId[] {
  return [...view.pageObjectIds(pageId)].filter((id) => view.object(id)?.kind === 'wire').sort();
}

export interface RouteRequestOptions {
  readonly excludeIds?: ReadonlySet<EntityId>;
  readonly route?: RouteOptions;
  /** Vorab gesammelte Hindernisse der Seite (z. B. für viele Routen im selben Zustand). */
  readonly obstacles?: readonly Obstacle[];
  /** Vorab gesammelte, sortierte Leitungs-IDs der Seite. */
  readonly wireIds?: readonly EntityId[];
  /** Linienzug einer Leitung (z. B. zwischengespeichert); Standard `viewWirePoints`. */
  readonly wirePoints?: (wire: WireObject) => readonly Point[];
}

const samePoint = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

/** `BuildRouteRequest` über einem beliebigen Lesezugriff. */
export function routeRequestFromView(
  view: RouteView,
  pageId: EntityId,
  start: RouteEndpoint,
  end: RouteEndpoint,
  options: RouteRequestOptions = {},
): RouteRequest {
  const grid = Math.max(1, Math.round(view.pageGrid(pageId)));
  const route = options.route ?? {};
  const margin =
    ((route.searchMargin ?? RoutingDefaults.searchMargin) + 2) * grid +
    (route.clearance ?? RoutingDefaults.clearance);
  const area: Box = {
    minX: Math.min(start.point.x, end.point.x) - margin,
    minY: Math.min(start.point.y, end.point.y) - margin,
    maxX: Math.max(start.point.x, end.point.x) + margin,
    maxY: Math.max(start.point.y, end.point.y) + margin,
  };
  const exclude = options.excludeIds;
  const obstacles: Box[] = [];
  for (const ob of options.obstacles ?? collectObstacles(view, pageId)) {
    if (exclude?.has(ob.id) === true) continue;
    if (!boxIntersects(ob.box, area)) continue;
    if (boxContainsPoint(ob.box, start.point) || boxContainsPoint(ob.box, end.point)) continue;
    obstacles.push(ob.box);
  }
  const segments: RouteSegment[] = [];
  for (const id of options.wireIds ?? pageWireIds(view, pageId)) {
    if (exclude?.has(id) === true) continue;
    const w = view.object(id);
    if (w?.kind !== 'wire') continue;
    const pts = options.wirePoints?.(w) ?? viewWirePoints(view, w);
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first === undefined || last === undefined) continue;
    if ([first, last].some((p) => samePoint(p, start.point) || samePoint(p, end.point))) continue;
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (a === undefined || b === undefined) continue;
      const box: Box = {
        minX: Math.min(a.x, b.x),
        minY: Math.min(a.y, b.y),
        maxX: Math.max(a.x, b.x),
        maxY: Math.max(a.y, b.y),
      };
      if (boxIntersects(box, area)) segments.push({ a, b });
    }
  }
  return {
    start,
    end,
    grid,
    obstacles,
    existingSegments: segments,
    ...(options.route === undefined ? {} : { options: options.route }),
  };
}

/** Lesezugriff auf einen Dokumentzustand. */
export function stateRouteView(state: DocumentState): RouteView {
  return {
    object: (id) => state.pageObjects.get(id),
    projectSymbol: (id): ProjectSymbol | undefined => state.projectSymbols.get(id),
    potential: (id) => state.potentials.get(id),
    pageObjectIds: (pageId) => state.getPageObjectIds(pageId),
    pageGrid: (pageId) => state.pages.get(pageId)?.gridSize ?? state.settings.gridSize,
  };
}

const obstacleCache = new WeakMap<DocumentState, Map<EntityId, readonly Obstacle[]>>();

/** Contract `BuildRouteRequest` (Hindernisse je Zustand und Seite zwischengespeichert). */
export const buildRouteRequest: BuildRouteRequest = (state, pageId, start, end, options) => {
  const view = stateRouteView(state);
  let perPage = obstacleCache.get(state);
  if (perPage === undefined) {
    perPage = new Map();
    obstacleCache.set(state, perPage);
  }
  let obstacles = perPage.get(pageId);
  if (obstacles === undefined) {
    obstacles = collectObstacles(view, pageId);
    perPage.set(pageId, obstacles);
  }
  return routeRequestFromView(view, pageId, start, end, {
    ...(options?.excludeIds === undefined ? {} : { excludeIds: options.excludeIds }),
    ...(options?.route === undefined ? {} : { route: options.route }),
    obstacles,
  });
};
