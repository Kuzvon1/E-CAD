import type { PageObject } from '../contracts/document';
import type { SymbolInstanceLayout } from '../contracts/editing';
import { Units } from '../contracts/geometry';
import type { Vec2 } from '../contracts/geometry';
import type { SnapKind } from '../contracts/query';
import {
  arcEndPoint,
  arcMidPoint,
  arcStartPoint,
  angleInSweep,
  pointOnCircle,
} from '../geometry/arc';

export interface SnapCandidate {
  readonly kind: Exclude<SnapKind, 'grid'>;
  readonly point: Vec2;
}

const mid = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Fangpunkt `wire`: nächster Punkt auf dem Linienzug, entlang waagerechter/senkrechter Segmente auf das
 * Raster gerundet (innerhalb des Segments), sonst ganzzahlig gerundet. `null` bei leerem Linienzug.
 */
export function snapOnPolyline(
  points: readonly Vec2[],
  p: Vec2,
  gridSize: number,
): { readonly point: Vec2; readonly distance: number } | null {
  let best: { point: Vec2; distance: number } | null = null;
  const round = (v: number, lo: number, hi: number): number => {
    let r = gridSize > 0 ? Math.round(v / gridSize) * gridSize : Math.round(v);
    if (r < lo || r > hi) r = Math.round(Math.min(hi, Math.max(lo, v)));
    return r + 0;
  };
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (a === undefined || b === undefined) continue;
    let q: Vec2;
    if (a.y === b.y) {
      q = { x: round(p.x, Math.min(a.x, b.x), Math.max(a.x, b.x)), y: a.y };
    } else if (a.x === b.x) {
      q = { x: a.x, y: round(p.y, Math.min(a.y, b.y), Math.max(a.y, b.y)) };
    } else {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const t = Math.max(
        0,
        Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)),
      );
      q = { x: Math.round(a.x + t * dx) + 0, y: Math.round(a.y + t * dy) + 0 };
    }
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (best === null || d < best.distance) best = { point: q, distance: d };
  }
  return best;
}

/** Fangpunkte eines Objekts (Gleitkomma; Rundung beim Ergebnis). */
export function snapCandidates(
  o: PageObject,
  symbolLayout?: SymbolInstanceLayout | null,
): SnapCandidate[] {
  const out: SnapCandidate[] = [];
  const add = (kind: SnapCandidate['kind'], point: Vec2): void => {
    out.push({ kind, point });
  };
  switch (o.kind) {
    case 'line':
    case 'dimension':
      add('endpoint', o.start);
      add('endpoint', o.end);
      if (o.kind === 'line') add('midpoint', mid(o.start, o.end));
      break;
    case 'polyline': {
      const n = o.points.length;
      for (const p of o.points) add('endpoint', p);
      const segs = o.closed ? n : n - 1;
      for (let i = 0; i < segs; i++) {
        const a = o.points[i];
        const b = o.points[(i + 1) % n];
        if (a !== undefined && b !== undefined) add('midpoint', mid(a, b));
      }
      break;
    }
    case 'image':
    case 'rectangle': {
      const { x, y } = o.origin;
      const c = [
        { x, y },
        { x: x + o.width, y },
        { x: x + o.width, y: y + o.height },
        { x, y: y + o.height },
      ];
      for (const p of c) add('endpoint', p);
      for (let i = 0; i < 4; i++) {
        const a = c[i];
        const b = c[(i + 1) % 4];
        if (a !== undefined && b !== undefined) add('midpoint', mid(a, b));
      }
      add('center', { x: x + o.width / 2, y: y + o.height / 2 });
      break;
    }
    case 'circle':
      add('center', o.center);
      for (let q = 0; q < 4; q++) {
        add('quadrant', pointOnCircle(o.center, o.radius, (q * Units.fullCircle) / 4));
      }
      break;
    case 'arc':
      add('endpoint', arcStartPoint(o.center, o.radius, o.startAngle));
      add('endpoint', arcEndPoint(o.center, o.radius, o.startAngle, o.sweepAngle));
      add('midpoint', arcMidPoint(o.center, o.radius, o.startAngle, o.sweepAngle));
      add('center', o.center);
      for (let q = 0; q < 4; q++) {
        const a = (q * Units.fullCircle) / 4;
        if (angleInSweep(a, o.startAngle, o.sweepAngle)) {
          add('quadrant', pointOnCircle(o.center, o.radius, a));
        }
      }
      break;
    case 'text':
      add('endpoint', o.position);
      break;
    case 'symbol':
      for (const c of symbolLayout?.connections ?? []) add('connection', c.position);
      break;
    case 'wire':
      // Knickpunkte und freie Enden; der Fang „auf die Leitung“ (`wire`) hängt vom Abfragepunkt ab
      // und wird in `PageQueries.snap` berechnet.
      if (o.from.type === 'free') add('endpoint', o.from.point);
      for (const v of o.vertices) add('endpoint', v);
      if (o.to.type === 'free') add('endpoint', o.to.point);
      break;
    case 'junction':
    case 'potentialConnector':
    case 'continuation':
      add('junction', o.position);
      break;
    case 'cableDefinition':
      // Endpunkte und Mitte der Linie (M1-Fangarten)
      add('endpoint', o.start);
      add('endpoint', o.end);
      add('midpoint', { x: (o.start.x + o.end.x) / 2, y: (o.start.y + o.end.y) / 2 });
      break;
  }
  return out;
}
