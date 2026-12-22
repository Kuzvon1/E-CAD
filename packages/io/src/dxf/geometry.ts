/** Ebene Abbildungen und Kurvennäherung des DXF-Lesers (y nach oben, Winkel im Bogenmaß). */
import { DxfImportLimits } from '@ecad/core';

/** `x' = a·x + c·y + e`, `y' = b·x + d·y + f`. */
export type Matrix = readonly [number, number, number, number, number, number];

export const Identity: Matrix = [1, 0, 0, 1, 0, 0];
/** Spiegelung der Objektebene bei Flächennormale (0, 0, −1). */
export const MirrorX: Matrix = [-1, 0, 0, 1, 0, 0];

/** Erst `inner`, dann `outer`. */
export function compose(outer: Matrix, inner: Matrix): Matrix {
  const [a, b, c, d, e, f] = outer;
  return [
    a * inner[0] + c * inner[1],
    b * inner[0] + d * inner[1],
    a * inner[2] + c * inner[3],
    b * inner[2] + d * inner[3],
    a * inner[4] + c * inner[5] + e,
    b * inner[4] + d * inner[5] + f,
  ];
}

export const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
export const scaling = (x: number, y: number): Matrix => [x, 0, 0, y, 0, 0];

export function rotation(degrees: number): Matrix {
  if (degrees === 0) return Identity;
  const r = (degrees * Math.PI) / 180;
  // Vielfache von 90° ohne Rundungsreste
  const exact = (v: number): number => (Math.abs(v - Math.round(v)) < 1e-12 ? Math.round(v) : v);
  const cos = exact(Math.cos(r));
  const sin = exact(Math.sin(r));
  return [cos, sin, -sin, cos, 0, 0];
}

export const applyX = (m: Matrix, x: number, y: number): number => m[0] * x + m[2] * y + m[4];
export const applyY = (m: Matrix, x: number, y: number): number => m[1] * x + m[3] * y + m[5];

/** Reine Verschiebung: Winkel und Längen bleiben bitgenau. */
export const isTranslation = (m: Matrix): boolean =>
  m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1;

export const degrees = (radians: number): number => (radians * 180) / Math.PI;
export const normalizeDegrees = (v: number): number => ((v % 360) + 360) % 360;

/** Winkelschritt, bei dem die Sehne höchstens `curveTolerance × Radius` abweicht. */
const CurveStep = 2 * Math.acos(1 - DxfImportLimits.curveTolerance);

/** Linienzug `c + cos t · u + sin t · v`, `t` von `from` über `span`. */
export function sampleEllipse(
  cx: number,
  cy: number,
  ux: number,
  uy: number,
  vx: number,
  vy: number,
  from: number,
  span: number,
): number[] {
  const wanted = Math.ceil(Math.abs(span) / CurveStep);
  const segments = Math.min(DxfImportLimits.maxCurvePoints - 1, Math.max(2, wanted || 2));
  const points: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = from + (span * i) / segments;
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    points.push(cx + cos * ux + sin * vx, cy + cos * uy + sin * vy);
  }
  return points;
}

/** NURBS-Kurve als Linienzug; ungültige Daten → `null`. */
export function sampleSpline(
  degree: number,
  knots: readonly number[],
  control: readonly number[],
  weights: readonly number[],
): number[] | null {
  const count = control.length / 2;
  const p = degree;
  if (!Number.isInteger(p) || p < 1 || p > 11 || count < p + 1) return null;
  if (knots.length !== count + p + 1) return null;
  for (let i = 1; i < knots.length; i++) {
    if (!((knots[i] ?? NaN) >= (knots[i - 1] ?? NaN))) return null;
  }
  const u0 = knots[p] ?? 0;
  const u1 = knots[count] ?? 0;
  if (!(u1 > u0) || !Number.isFinite(u1 - u0)) return null;
  const rational = weights.length === count;
  const samples = Math.min(DxfImportLimits.maxCurvePoints - 1, Math.max(32, count * 8));
  const points: number[] = [];
  for (let s = 0; s <= samples; s++) {
    const u = u0 + ((u1 - u0) * s) / samples;
    let lo = p;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((knots[mid] ?? 0) <= u) lo = mid;
      else hi = mid - 1;
    }
    const d: [number, number, number][] = [];
    for (let j = 0; j <= p; j++) {
      const k = lo - p + j;
      const w = rational ? (weights[k] ?? 1) : 1;
      d.push([(control[k * 2] ?? 0) * w, (control[k * 2 + 1] ?? 0) * w, w]);
    }
    for (let r = 1; r <= p; r++) {
      for (let j = p; j >= r; j--) {
        const left = knots[lo - p + j] ?? 0;
        const span = (knots[lo + 1 + j - r] ?? 0) - left;
        const alpha = span > 0 ? (u - left) / span : 0;
        const a = d[j - 1] ?? [0, 0, 1];
        const b = d[j] ?? [0, 0, 1];
        d[j] = [
          a[0] + (b[0] - a[0]) * alpha,
          a[1] + (b[1] - a[1]) * alpha,
          a[2] + (b[2] - a[2]) * alpha,
        ];
      }
    }
    const [x, y, w] = d[p] ?? [0, 0, 1];
    points.push(x / w, y / w);
  }
  return points;
}

/** Bogenstück zwischen zwei Punkten mit Ausbuchtung `bulge` = tan(Öffnungswinkel / 4). */
export function bulgeArc(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  bulge: number,
): { cx: number; cy: number; r: number; start: number; span: number } {
  const theta = 4 * Math.atan(bulge);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const chord = Math.hypot(dx, dy);
  const offset = chord / 2 / Math.tan(theta / 2);
  const cx = (x1 + x2) / 2 - (dy / chord) * offset;
  const cy = (y1 + y2) / 2 + (dx / chord) * offset;
  const r = Math.abs(chord / 2 / Math.sin(theta / 2));
  const from = bulge > 0 ? Math.atan2(y1 - cy, x1 - cx) : Math.atan2(y2 - cy, x2 - cx);
  return { cx, cy, r, start: from, span: Math.abs(theta) };
}
