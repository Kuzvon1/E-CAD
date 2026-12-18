import type { AngleMdeg, Coord, Vec2 } from '../contracts/geometry';
import { Units } from '../contracts/geometry';

/** Rundet auf die nächste Ganzzahl (Konvention ADR 0008: `Math.round`), nie `-0`. */
export function roundCoord(value: number): Coord {
  return Math.round(value) + 0;
}

/** Normalisiert einen Winkel in 1/1000 Grad auf `[0, 360000)`. Funktioniert auch für Gleitkomma. */
export function normalizeAngle(angle: number): AngleMdeg {
  const full = Units.fullCircle;
  const r = ((angle % full) + full) % full;
  // (-1e-12 % full + full) % full kann full ergeben
  return r >= full ? 0 : r;
}

/** Grad → Winkeleinheiten (1/1000 Grad), ohne Rundung. */
export function degToMdeg(degrees: number): number {
  return degrees * Units.perDegree;
}

/** Bogenmaß (Gleitkomma) für einen Winkel in 1/1000 Grad. */
export function mdegToRad(angle: number): number {
  return (angle * Math.PI) / (180 * Units.perDegree);
}

/** Winkel in 1/1000 Grad (Gleitkomma) für einen Richtungsvektor; `atan2` mit y nach unten. */
export function angleOfVector(dx: number, dy: number): number {
  return (Math.atan2(dy, dx) * 180 * Units.perDegree) / Math.PI;
}

/**
 * Einheitsvektor für einen Winkel (0° = +x, positiv Richtung +y). Vielfache von 90° sind exakt
 * (ohne Gleitkommarauschen), damit Hüllkörper und Golden-Tests bitgenau bleiben.
 */
export function unitVector(angle: number): Vec2 {
  const a = normalizeAngle(angle);
  switch (a) {
    case 0:
      return { x: 1, y: 0 };
    case 90_000:
      return { x: 0, y: 1 };
    case 180_000:
      return { x: -1, y: 0 };
    case 270_000:
      return { x: 0, y: -1 };
    default: {
      const rad = mdegToRad(a);
      return { x: Math.cos(rad), y: Math.sin(rad) };
    }
  }
}

/** Dreht den Vektor `(dx, dy)` um `angle` (positiv = auf dem Bildschirm im Uhrzeigersinn). */
export function rotateVector(dx: number, dy: number, angle: number): Vec2 {
  const u = unitVector(angle);
  return { x: dx * u.x - dy * u.y, y: dx * u.y + dy * u.x };
}
