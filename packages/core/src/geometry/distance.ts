import type { AngleMdeg, Vec2 } from '../contracts/geometry';
import { angleInSweep, angleOfPoint, arcEndPoint, arcStartPoint } from './arc';

/** Abstand Punkt–Strecke (Endpunkte inklusive). Degenerierte Strecke → Abstand zum Punkt. */
export function distancePointToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Abstand Punkt–Polylinie (optional geschlossen). Leere Liste → `Infinity`. */
export function distancePointToPolyline(p: Vec2, points: readonly Vec2[], closed: boolean): number {
  const n = points.length;
  if (n === 0) return Infinity;
  const first = points[0];
  if (n === 1 && first !== undefined) return Math.hypot(p.x - first.x, p.y - first.y);
  let best = Infinity;
  const segments = closed ? n : n - 1;
  for (let i = 0; i < segments; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    if (a === undefined || b === undefined) continue;
    const d = distancePointToSegment(p, a, b);
    if (d < best) best = d;
  }
  return best;
}

/** Abstand Punkt–Kreislinie (innen wie außen, immer ≥ 0). */
export function distancePointToCircle(p: Vec2, center: Vec2, radius: number): number {
  return Math.abs(Math.hypot(p.x - center.x, p.y - center.y) - radius);
}

/** Abstand Punkt–Kreisbogen. Im Mittelpunkt: `radius` (alle Bogenpunkte gleich weit). */
export function distancePointToArc(
  p: Vec2,
  center: Vec2,
  radius: number,
  startAngle: AngleMdeg,
  sweepAngle: AngleMdeg,
): number {
  const dist = Math.hypot(p.x - center.x, p.y - center.y);
  if (dist === 0) return radius;
  if (angleInSweep(angleOfPoint(center, p), startAngle, sweepAngle)) {
    return Math.abs(dist - radius);
  }
  const s = arcStartPoint(center, radius, startAngle);
  const e = arcEndPoint(center, radius, startAngle, sweepAngle);
  return Math.min(Math.hypot(p.x - s.x, p.y - s.y), Math.hypot(p.x - e.x, p.y - e.y));
}
