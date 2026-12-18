import type { AngleMdeg, Box, Vec2 } from '../contracts/geometry';
import { Units } from '../contracts/geometry';
import { angleOfVector, normalizeAngle, unitVector } from './angle';
import { boxFromPoints } from './box';

/** Punkt auf dem Kreis um `center` mit Radius `radius` bei `angle`. */
export function pointOnCircle(center: Vec2, radius: number, angle: AngleMdeg): Vec2 {
  const u = unitVector(angle);
  return { x: center.x + radius * u.x, y: center.y + radius * u.y };
}

export function arcStartPoint(center: Vec2, radius: number, startAngle: AngleMdeg): Vec2 {
  return pointOnCircle(center, radius, startAngle);
}

export function arcEndPoint(
  center: Vec2,
  radius: number,
  startAngle: AngleMdeg,
  sweepAngle: AngleMdeg,
): Vec2 {
  return pointOnCircle(center, radius, startAngle + sweepAngle);
}

/** Mittelpunkt des Bogens (auf dem Bogen, bei halbem Überstreichwinkel). */
export function arcMidPoint(
  center: Vec2,
  radius: number,
  startAngle: AngleMdeg,
  sweepAngle: AngleMdeg,
): Vec2 {
  return pointOnCircle(center, radius, startAngle + sweepAngle / 2);
}

/**
 * Liegt `angle` im überstrichenen Bereich? Bereich = von `startAngle` aus `sweepAngle` weit
 * (negativ = gegen die positive Richtung). Randwinkel zählen dazu.
 */
export function angleInSweep(angle: number, startAngle: AngleMdeg, sweepAngle: AngleMdeg): boolean {
  if (sweepAngle >= 0) return normalizeAngle(angle - startAngle) <= sweepAngle;
  return normalizeAngle(startAngle - angle) <= -sweepAngle;
}

/** Winkel des Punkts `p` um `center` in 1/1000 Grad, normalisiert. */
export function angleOfPoint(center: Vec2, p: Vec2): number {
  return normalizeAngle(angleOfVector(p.x - center.x, p.y - center.y));
}

/**
 * Exakter Hüllkörper des Bogens (ohne Linienbreite): Endpunkte plus alle Quadrantenpunkte
 * (0°, 90°, 180°, 270°), die im überstrichenen Bereich liegen.
 */
export function arcBox(
  center: Vec2,
  radius: number,
  startAngle: AngleMdeg,
  sweepAngle: AngleMdeg,
): Box {
  const pts: Vec2[] = [
    pointOnCircle(center, radius, startAngle),
    pointOnCircle(center, radius, startAngle + sweepAngle),
  ];
  for (let q = 0; q < 4; q++) {
    const a = (q * Units.fullCircle) / 4;
    if (angleInSweep(a, startAngle, sweepAngle)) pts.push(pointOnCircle(center, radius, a));
  }
  const box = boxFromPoints(pts);
  if (box === null) throw new Error('unreachable: arc has points');
  return box;
}
