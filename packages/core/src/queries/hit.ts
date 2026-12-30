import { imageCorners } from '../images/geometry';
import type { SymbolInstanceObject } from '../contracts/device';
import type { CabinetViewObject } from '../contracts/cabinet';
import type { CabinetViewLayout } from '../contracts/cabinetLayout';
import { cabinetTextInput } from '../cabinet/viewLayout';
import type { PageObject } from '../contracts/document';
import type { SymbolInstanceLayout } from '../contracts/editing';
import type { Box, Vec2 } from '../contracts/geometry';
import type { TextMetricsProvider } from '../contracts/query';
import { SymbolDefaults } from '../contracts/symbol';
import { angleInSweep, angleOfPoint, arcEndPoint, arcStartPoint } from '../geometry/arc';
import { rotateVector } from '../geometry/angle';
import { boxContainsPoint, boxCorners, boxExpand } from '../geometry/box';
import {
  distancePointToArc,
  distancePointToCircle,
  distancePointToPolyline,
  distancePointToSegment,
} from '../geometry/distance';
import { computeDimensionGeometry } from '../model/dimension';
import { layoutText } from '../text/layout';
import {
  JunctionLimits,
  type ConnectorLayout,
  type ConnectorObject,
  type WireLayout,
  type WireObject,
} from '../contracts/wiring';
import { wireLabelTextInput } from '../wiring/layout';
import type { CableDefinitionLayout, CableDefinitionObject } from '../contracts/cables';

/** Kontext für exakte Geometrieabfragen. */
export interface GeometryContext {
  readonly metrics: TextMetricsProvider;
  /** Layer-Linienbreite für ByLayer-Konturen. */
  readonly layerLineWidth: (layerId: string) => number;
  /** Aufgelöste Lage von Symbolinstanzen; fehlt sie, zählt der Einfügepunkt (Abstand) bzw. nichts (Rahmen). */
  readonly symbolLayout?:
    ((instance: SymbolInstanceObject) => SymbolInstanceLayout | null) | undefined;
  /** Aufgelöste Lage von Leitungen (Endpunkte aus den Ankern); fehlt sie, zählen nur die Knickpunkte. */
  readonly wireLayout?: ((wire: WireObject) => WireLayout | null) | undefined;
  /** Aufgelöste Lage von Verbindern; fehlt sie, zählt der Anschlusspunkt. */
  readonly connectorLayout?: ((connector: ConnectorObject) => ConnectorLayout | null) | undefined;
  /** Aufgelöste Lage von Kabeldefinitionslinien; fehlt sie, zählt die Strecke. */
  readonly cableDefinitionLayout?:
    ((object: CableDefinitionObject) => CableDefinitionLayout | null) | undefined;
  /** Aufgelöste Schaltschrankansicht; fehlt sie, zählt der Einfügepunkt. */
  readonly cabinetViewLayout?:
    ((object: CabinetViewObject) => CabinetViewLayout | null) | undefined;
}

export function strokeWidthOf(o: PageObject, ctx: GeometryContext): number {
  switch (o.kind) {
    case 'text':
    case 'symbol':
    case 'junction':
    case 'potentialConnector':
    case 'continuation':
    case 'cableDefinition':
    case 'cabinetView':
    case 'image':
      return 0;
    default:
      return o.stroke.width ?? ctx.layerLineWidth(o.layerId);
  }
}

/** Linienzug einer Leitung (mit Endpunkten, wenn die Lage auflösbar ist). */
function wirePolyline(o: WireObject, ctx: GeometryContext): readonly Vec2[] {
  const layout = ctx.wireLayout?.(o) ?? null;
  if (layout !== null) return layout.points;
  const pts: Vec2[] = [];
  if (o.from.type === 'free') pts.push(o.from.point);
  pts.push(...o.vertices);
  if (o.to.type === 'free') pts.push(o.to.point);
  return pts;
}

function wireLabelPolygon(o: WireObject, ctx: GeometryContext): Vec2[] | null {
  const label = ctx.wireLayout?.(o)?.label ?? null;
  return label === null ? null : textPolygon(wireLabelTextInput(label), ctx.metrics);
}

function polylineDistance(p: Vec2, pts: readonly Vec2[]): number {
  if (pts.length === 0) return Number.POSITIVE_INFINITY;
  const only = pts[0];
  if (pts.length === 1 && only !== undefined) return Math.hypot(p.x - only.x, p.y - only.y);
  return distancePointToPolyline(p, pts, false);
}

/** Punkt im (beliebigen) Polygon, Strahlverfahren. */
export function pointInPolygon(p: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a === undefined || b === undefined) continue;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** Strecke schneidet (oder berührt) Box – Liang/Barsky. */
export function segmentIntersectsBox(a: Vec2, b: Vec2, box: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  return (
    clip(-dx, a.x - box.minX) &&
    clip(dx, box.maxX - a.x) &&
    clip(-dy, a.y - box.minY) &&
    clip(dy, box.maxY - a.y)
  );
}

function polylineIntersectsBox(points: readonly Vec2[], closed: boolean, box: Box): boolean {
  const n = points.length;
  if (n === 1) {
    const p = points[0];
    return p !== undefined && boxContainsPoint(box, p);
  }
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    if (a !== undefined && b !== undefined && segmentIntersectsBox(a, b, box)) return true;
  }
  return false;
}

function polygonIntersectsBox(poly: readonly Vec2[], box: Box): boolean {
  if (polylineIntersectsBox(poly, true, box)) return true;
  const c = boxCorners(box)[0];
  return pointInPolygon(c, poly);
}

function circleIntersectsBox(center: Vec2, r: number, box: Box, filled: boolean): boolean {
  const cx = Math.max(box.minX, Math.min(center.x, box.maxX));
  const cy = Math.max(box.minY, Math.min(center.y, box.maxY));
  const dmin = Math.hypot(center.x - cx, center.y - cy);
  if (filled) return dmin <= r;
  let dmax = 0;
  for (const c of boxCorners(box))
    dmax = Math.max(dmax, Math.hypot(c.x - center.x, c.y - center.y));
  return dmin <= r && r <= dmax;
}

function arcIntersectsBox(
  center: Vec2,
  r: number,
  start: number,
  sweep: number,
  box: Box,
): boolean {
  if (
    boxContainsPoint(box, arcStartPoint(center, r, start)) ||
    boxContainsPoint(box, arcEndPoint(center, r, start, sweep))
  )
    return true;
  const corners = boxCorners(box);
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    if (a === undefined || b === undefined) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const fx = a.x - center.x;
    const fy = a.y - center.y;
    const qa = dx * dx + dy * dy;
    if (qa === 0) continue;
    const qb = 2 * (fx * dx + fy * dy);
    const qc = fx * fx + fy * fy - r * r;
    const disc = qb * qb - 4 * qa * qc;
    if (disc < 0) continue;
    const sq = Math.sqrt(disc);
    for (const t of [(-qb - sq) / (2 * qa), (-qb + sq) / (2 * qa)]) {
      if (t < 0 || t > 1) continue;
      const p = { x: a.x + t * dx, y: a.y + t * dy };
      if (angleInSweep(angleOfPoint(center, p), start, sweep)) return true;
    }
  }
  return false;
}

/** Textrechteck (Ecken im Uhrzeigersinn, bereits gedreht) für Text mit Position/Drehung. */
function textPolygon(
  input: Parameters<typeof layoutText>[0],
  metrics: TextMetricsProvider,
): Vec2[] {
  const b = layoutText({ ...input, rotation: 0 }, metrics).bounds;
  return boxCorners(b).map((c) => {
    const r = rotateVector(c.x - input.position.x, c.y - input.position.y, input.rotation);
    return { x: input.position.x + r.x, y: input.position.y + r.y };
  });
}

function dimensionParts(o: Extract<PageObject, { kind: 'dimension' }>, ctx: GeometryContext) {
  const g = computeDimensionGeometry(o);
  const segments: { start: Vec2; end: Vec2 }[] = [g.dimensionLine, ...g.extensionLines];
  for (const a of g.arrowheads) {
    segments.push(
      { start: a.tip, end: a.base1 },
      { start: a.base1, end: a.base2 },
      { start: a.base2, end: a.tip },
    );
  }
  const text = textPolygon(
    {
      position: g.textPosition,
      content: g.text,
      height: o.textHeight,
      rotation: g.textRotation,
      hAlign: 'center',
      vAlign: 'baseline',
      font: 'standard',
    },
    ctx.metrics,
  );
  return { segments, text };
}

function rectPolygon(o: Extract<PageObject, { kind: 'rectangle' }>): Vec2[] {
  return [
    o.origin,
    { x: o.origin.x + o.width, y: o.origin.y },
    { x: o.origin.x + o.width, y: o.origin.y + o.height },
    { x: o.origin.x, y: o.origin.y + o.height },
  ];
}

function distanceToPolygonBoundary(p: Vec2, poly: readonly Vec2[]): number {
  return distancePointToPolyline(p, poly, true);
}

type SymbolPart = Exclude<SymbolInstanceLayout['graphics'][number], { kind: 'text' }>;

function symbolGraphicHalfWidth(g: SymbolPart): number {
  return (g.stroke.width ?? SymbolDefaults.lineWidth) / 2;
}

function symbolGraphicDistance(g: SymbolPart, p: Vec2): number {
  switch (g.kind) {
    case 'line':
      return distancePointToSegment(p, g.start, g.end);
    case 'polyline':
      if (g.closed && g.filled && pointInPolygon(p, g.points)) return 0;
      return distancePointToPolyline(p, g.points, g.closed);
    case 'rectangle': {
      const poly = [
        g.origin,
        { x: g.origin.x + g.width, y: g.origin.y },
        { x: g.origin.x + g.width, y: g.origin.y + g.height },
        { x: g.origin.x, y: g.origin.y + g.height },
      ];
      if (g.filled && pointInPolygon(p, poly)) return 0;
      return distanceToPolygonBoundary(p, poly);
    }
    case 'circle':
      if (g.filled && Math.hypot(p.x - g.center.x, p.y - g.center.y) <= g.radius) return 0;
      return distancePointToCircle(p, g.center, g.radius);
    case 'arc':
      return distancePointToArc(p, g.center, g.radius, g.startAngle, g.sweepAngle);
  }
}

function resolvedTextInput(
  t: SymbolInstanceLayout['texts'][number],
): Parameters<typeof layoutText>[0] {
  return {
    position: t.position,
    content: t.content,
    height: t.height,
    rotation: t.rotation,
    hAlign: t.hAlign,
    vAlign: t.vAlign,
    font: 'standard',
  };
}

/** Abstand zu Grafik und sichtbaren Texten einer Symbolinstanz (Texte: 0 im Textrechteck). */
function symbolDistance(o: SymbolInstanceObject, p: Vec2, ctx: GeometryContext): number {
  const layout = ctx.symbolLayout?.(o) ?? null;
  if (layout === null) return Math.hypot(p.x - o.position.x, p.y - o.position.y);
  return graphicsDistance(layout, p, ctx);
}

function graphicsDistance(
  layout: Pick<SymbolInstanceLayout, 'graphics' | 'texts'>,
  p: Vec2,
  ctx: GeometryContext,
): number {
  let best = Number.POSITIVE_INFINITY;
  for (const g of layout.graphics) {
    if (g.kind === 'text') continue;
    best = Math.min(best, Math.max(0, symbolGraphicDistance(g, p) - symbolGraphicHalfWidth(g)));
  }
  for (const t of layout.texts) {
    const poly = textPolygon(resolvedTextInput(t), ctx.metrics);
    best = Math.min(best, pointInPolygon(p, poly) ? 0 : distanceToPolygonBoundary(p, poly));
  }
  return best;
}

/** Berührt die Grafik oder ein sichtbarer Text einer Symbolinstanz die Box? */
function symbolIntersectsBox(o: SymbolInstanceObject, box: Box, ctx: GeometryContext): boolean {
  const layout = ctx.symbolLayout?.(o) ?? null;
  if (layout === null) return boxContainsPoint(box, o.position);
  return graphicsIntersectBox(layout, box, ctx);
}

function graphicsIntersectBox(
  layout: Pick<SymbolInstanceLayout, 'graphics' | 'texts'>,
  box: Box,
  ctx: GeometryContext,
): boolean {
  for (const g of layout.graphics) {
    if (g.kind === 'text') continue;
    const b = boxExpand(box, symbolGraphicHalfWidth(g));
    switch (g.kind) {
      case 'line':
        if (segmentIntersectsBox(g.start, g.end, b)) return true;
        break;
      case 'polyline':
        if (
          g.closed && g.filled
            ? polygonIntersectsBox(g.points, b)
            : polylineIntersectsBox(g.points, g.closed, b)
        ) {
          return true;
        }
        break;
      case 'rectangle': {
        const poly = [
          g.origin,
          { x: g.origin.x + g.width, y: g.origin.y },
          { x: g.origin.x + g.width, y: g.origin.y + g.height },
          { x: g.origin.x, y: g.origin.y + g.height },
        ];
        if (g.filled ? polygonIntersectsBox(poly, b) : polylineIntersectsBox(poly, true, b)) {
          return true;
        }
        break;
      }
      case 'circle':
        if (circleIntersectsBox(g.center, g.radius, b, g.filled)) return true;
        break;
      case 'arc':
        if (arcIntersectsBox(g.center, g.radius, g.startAngle, g.sweepAngle, b)) return true;
        break;
    }
  }
  return layout.texts.some((t) =>
    polygonIntersectsBox(textPolygon(resolvedTextInput(t), ctx.metrics), box),
  );
}

/** Schrankansicht: die Fläche zählt als gefüllt (Auswahl als Ganzes), außerhalb Maßketten und Texte. */
function cabinetViewDistance(layout: CabinetViewLayout, p: Vec2, ctx: GeometryContext): number {
  if (boxContainsPoint(layout.surfaceBox, p)) return 0;
  let best = distanceToPolygonBoundary(p, boxCorners(layout.surfaceBox));
  for (const g of layout.graphics) {
    if (g.kind === 'line') best = Math.min(best, distancePointToSegment(p, g.start, g.end));
    else if (g.kind === 'text') {
      const poly = textPolygon(cabinetTextInput(g), ctx.metrics);
      best = Math.min(best, pointInPolygon(p, poly) ? 0 : distanceToPolygonBoundary(p, poly));
    }
  }
  return best;
}

function cabinetViewIntersectsBox(
  layout: CabinetViewLayout,
  box: Box,
  ctx: GeometryContext,
): boolean {
  if (polygonIntersectsBox(boxCorners(layout.surfaceBox), box)) return true;
  return layout.graphics.some((g) => {
    if (g.kind === 'line') return segmentIntersectsBox(g.start, g.end, box);
    if (g.kind !== 'text') return false;
    return polygonIntersectsBox(textPolygon(cabinetTextInput(g), ctx.metrics), box);
  });
}

/** Abstand eines Punkts zur Geometrie (Kontur; gefüllte Flächen und Textrechtecke: 0 im Inneren), abzüglich halber Linienbreite. */
export function objectDistance(o: PageObject, p: Vec2, ctx: GeometryContext): number {
  const half = strokeWidthOf(o, ctx) / 2;
  const sub = (d: number): number => Math.max(0, d - half);
  switch (o.kind) {
    case 'line':
      return sub(distancePointToSegment(p, o.start, o.end));
    case 'polyline':
      if (o.closed && o.fill !== null && pointInPolygon(p, o.points)) return 0;
      return sub(distancePointToPolyline(p, o.points, o.closed));
    case 'rectangle': {
      const poly = rectPolygon(o);
      if (o.fill !== null && pointInPolygon(p, poly)) return 0;
      return sub(distanceToPolygonBoundary(p, poly));
    }
    case 'image': {
      // Ein Bild zählt als gefüllte Fläche.
      const poly = imageCorners(o);
      return pointInPolygon(p, poly) ? 0 : distanceToPolygonBoundary(p, poly);
    }
    case 'circle': {
      if (o.fill !== null && Math.hypot(p.x - o.center.x, p.y - o.center.y) <= o.radius) return 0;
      return sub(distancePointToCircle(p, o.center, o.radius));
    }
    case 'arc':
      return sub(distancePointToArc(p, o.center, o.radius, o.startAngle, o.sweepAngle));
    case 'text': {
      const local = rotateVector(p.x - o.position.x, p.y - o.position.y, -o.rotation);
      const q = { x: o.position.x + local.x, y: o.position.y + local.y };
      const b = layoutText({ ...o, rotation: 0 }, ctx.metrics).bounds;
      const dx = Math.max(b.minX - q.x, 0, q.x - b.maxX);
      const dy = Math.max(b.minY - q.y, 0, q.y - b.maxY);
      return Math.hypot(dx, dy);
    }
    case 'dimension': {
      const { segments, text } = dimensionParts(o, ctx);
      if (pointInPolygon(p, text)) return 0;
      let best = distanceToPolygonBoundary(p, text);
      for (const s of segments) best = Math.min(best, distancePointToSegment(p, s.start, s.end));
      return sub(best);
    }
    case 'symbol':
      return symbolDistance(o, p, ctx);
    case 'wire': {
      let best = sub(polylineDistance(p, wirePolyline(o, ctx)));
      const label = wireLabelPolygon(o, ctx);
      if (label !== null) {
        best = Math.min(best, pointInPolygon(p, label) ? 0 : distanceToPolygonBoundary(p, label));
      }
      return best;
    }
    case 'junction':
      return Math.max(
        0,
        Math.hypot(p.x - o.position.x, p.y - o.position.y) - JunctionLimits.dotRadius,
      );
    case 'potentialConnector':
    case 'continuation': {
      const layout = ctx.connectorLayout?.(o) ?? null;
      if (layout === null) return Math.hypot(p.x - o.position.x, p.y - o.position.y);
      return graphicsDistance(layout, p, ctx);
    }
    case 'cableDefinition': {
      const layout = ctx.cableDefinitionLayout?.(o) ?? null;
      if (layout === null) return distancePointToSegment(p, o.start, o.end);
      return graphicsDistance(layout, p, ctx);
    }
    case 'cabinetView': {
      const layout = ctx.cabinetViewLayout?.(o) ?? null;
      if (layout === null) return Math.hypot(p.x - o.position.x, p.y - o.position.y);
      return cabinetViewDistance(layout, p, ctx);
    }
  }
}

/** Berührt/schneidet die Geometrie die Box (exakt je Objektart, Linienbreite eingerechnet)? */
export function objectIntersectsBox(o: PageObject, box: Box, ctx: GeometryContext): boolean {
  const b = boxExpand(box, strokeWidthOf(o, ctx) / 2);
  switch (o.kind) {
    case 'line':
      return segmentIntersectsBox(o.start, o.end, b);
    case 'polyline':
      return o.closed && o.fill !== null
        ? polygonIntersectsBox(o.points, b)
        : polylineIntersectsBox(o.points, o.closed, b);
    case 'rectangle': {
      const poly = rectPolygon(o);
      return o.fill !== null ? polygonIntersectsBox(poly, b) : polylineIntersectsBox(poly, true, b);
    }
    case 'image':
      return polygonIntersectsBox(imageCorners(o), box);
    case 'circle':
      return circleIntersectsBox(o.center, o.radius, b, o.fill !== null);
    case 'arc':
      return arcIntersectsBox(o.center, o.radius, o.startAngle, o.sweepAngle, b);
    case 'text':
      return polygonIntersectsBox(textPolygon(o, ctx.metrics), b);
    case 'dimension': {
      const { segments, text } = dimensionParts(o, ctx);
      if (polygonIntersectsBox(text, b)) return true;
      return segments.some((s) => segmentIntersectsBox(s.start, s.end, b));
    }
    case 'symbol':
      return symbolIntersectsBox(o, box, ctx);
    case 'wire': {
      if (polylineIntersectsBox(wirePolyline(o, ctx), false, b)) return true;
      const label = wireLabelPolygon(o, ctx);
      return label !== null && polygonIntersectsBox(label, box);
    }
    case 'junction':
      return circleIntersectsBox(o.position, JunctionLimits.dotRadius, box, true);
    case 'potentialConnector':
    case 'continuation': {
      const layout = ctx.connectorLayout?.(o) ?? null;
      if (layout === null) return boxContainsPoint(box, o.position);
      return graphicsIntersectBox(layout, box, ctx);
    }
    case 'cableDefinition': {
      const layout = ctx.cableDefinitionLayout?.(o) ?? null;
      if (layout === null) return segmentIntersectsBox(o.start, o.end, box);
      return graphicsIntersectBox(layout, box, ctx);
    }
    case 'cabinetView': {
      const layout = ctx.cabinetViewLayout?.(o) ?? null;
      if (layout === null) return boxContainsPoint(box, o.position);
      return cabinetViewIntersectsBox(layout, box, ctx);
    }
  }
}
