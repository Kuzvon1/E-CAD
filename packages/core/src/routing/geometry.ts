import type { Box, Point } from '../contracts/geometry';
import type { RouteSegment } from '../contracts/routing';
import type { WireDirection } from '../contracts/wiring';

/**
 * Interne Geometriehilfen des Routings (docs/adr/0024-auto-routing-und-leitungsbearbeitung.md).
 * Richtungen werden intern als Index in der festen Reihenfolge up, right, down, left geführt; diese
 * Reihenfolge ist zugleich die Gleichstandsregel der Suche.
 */

/** Feste Richtungsreihenfolge (Index = interne Richtungsnummer). */
export const DirectionOrder: readonly WireDirection[] = ['up', 'right', 'down', 'left'];

/** Schritt je Richtung (y nach unten, ADR 0008). */
export const DirX: readonly number[] = [0, 1, 0, -1];
export const DirY: readonly number[] = [-1, 0, 1, 0];

export function directionIndex(direction: WireDirection): number {
  switch (direction) {
    case 'up':
      return 0;
    case 'right':
      return 1;
    case 'down':
      return 2;
    case 'left':
      return 3;
  }
}

export function oppositeIndex(d: number): number {
  return (d + 2) & 3;
}

export function isHorizontalIndex(d: number): boolean {
  return (d & 1) === 1;
}

/** Richtung von `a` nach `b` (Index) oder -1, wenn gleich oder nicht achsparallel. */
export function directionBetween(a: Point, b: Point): number {
  if (a.x === b.x) {
    if (b.y < a.y) return 0;
    if (b.y > a.y) return 2;
    return -1;
  }
  if (a.y === b.y) return b.x > a.x ? 1 : 3;
  return -1;
}

export function samePoint(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

export function onGrid(value: number, grid: number): boolean {
  return value % grid === 0;
}

/** Nächste Rasterlinie echt oberhalb von `v`. */
export function nextGridAbove(v: number, grid: number): number {
  return (Math.floor(v / grid) + 1) * grid;
}

/** Nächste Rasterlinie echt unterhalb von `v`. */
export function nextGridBelow(v: number, grid: number): number {
  return (Math.ceil(v / grid) - 1) * grid;
}

export function roundToGrid(v: number, grid: number): number {
  return Math.round(v / grid) * grid;
}

/**
 * Stummel: von `p` in Richtung `d` bis zur nächsten Rasterlinie quer zur Richtung (echt jenseits von
 * `p`; liegt `p` schon auf einer Rasterlinie, eine Rasterweite).
 */
export function stubPoint(p: Point, d: number, grid: number): Point {
  switch (d) {
    case 0:
      return { x: p.x, y: nextGridBelow(p.y, grid) };
    case 1:
      return { x: nextGridAbove(p.x, grid), y: p.y };
    case 2:
      return { x: p.x, y: nextGridAbove(p.y, grid) };
    default:
      return { x: nextGridBelow(p.x, grid), y: p.y };
  }
}

/** Achsparalleles vorhandenes Segment in Normalform (`lo < hi`). */
export interface AxisSegment {
  readonly horizontal: boolean;
  /** Feste Koordinate (y bei waagerecht, x bei senkrecht). */
  readonly at: number;
  readonly lo: number;
  readonly hi: number;
}

/**
 * Normalisiert vorhandene Segmente. Segmente der Länge 0 und schräge Segmente werden ignoriert
 * (schräge Leitungen sind die Ausnahme, `wire.notOrthogonal`; sie werden weder als Überdeckung noch als
 * Kreuzung bewertet).
 */
export function normalizeSegments(segments: readonly RouteSegment[]): AxisSegment[] {
  const out: AxisSegment[] = [];
  for (const s of segments) {
    if (s.a.y === s.b.y && s.a.x !== s.b.x) {
      out.push({
        horizontal: true,
        at: s.a.y,
        lo: Math.min(s.a.x, s.b.x),
        hi: Math.max(s.a.x, s.b.x),
      });
    } else if (s.a.x === s.b.x && s.a.y !== s.b.y) {
      out.push({
        horizontal: false,
        at: s.a.x,
        lo: Math.min(s.a.y, s.b.y),
        hi: Math.max(s.a.y, s.b.y),
      });
    }
  }
  return out;
}

export function inflateBox(box: Box, by: number): Box {
  return { minX: box.minX - by, minY: box.minY - by, maxX: box.maxX + by, maxY: box.maxY + by };
}

/** Achsparalleles Segment schneidet das OFFENE Innere der Box (Entlanglaufen am Rand ist erlaubt). */
export function segmentHitsBox(a: Point, b: Point, box: Box): boolean {
  if (a.y === b.y) {
    if (a.x === b.x) return box.minX < a.x && a.x < box.maxX && box.minY < a.y && a.y < box.maxY;
    return (
      box.minY < a.y &&
      a.y < box.maxY &&
      Math.min(a.x, b.x) < box.maxX &&
      Math.max(a.x, b.x) > box.minX
    );
  }
  if (a.x === b.x) {
    return (
      box.minX < a.x &&
      a.x < box.maxX &&
      Math.min(a.y, b.y) < box.maxY &&
      Math.max(a.y, b.y) > box.minY
    );
  }
  // schräg (nur in fremden Eingaben): konservativ über die Hülle
  return (
    Math.min(a.x, b.x) < box.maxX &&
    Math.max(a.x, b.x) > box.minX &&
    Math.min(a.y, b.y) < box.maxY &&
    Math.max(a.y, b.y) > box.minY
  );
}

/** Kollineare Überdeckung mit positiver Länge. */
export function segmentOverlaps(a: Point, b: Point, s: AxisSegment): boolean {
  if (a.y === b.y && a.x !== b.x) {
    if (!s.horizontal || s.at !== a.y) return false;
    return Math.max(Math.min(a.x, b.x), s.lo) < Math.min(Math.max(a.x, b.x), s.hi);
  }
  if (a.x === b.x && a.y !== b.y) {
    if (s.horizontal || s.at !== a.x) return false;
    return Math.max(Math.min(a.y, b.y), s.lo) < Math.min(Math.max(a.y, b.y), s.hi);
  }
  return false;
}

export function pointOnSegment(p: Point, s: AxisSegment): boolean {
  return s.horizontal
    ? p.y === s.at && p.x >= s.lo && p.x <= s.hi
    : p.x === s.at && p.y >= s.lo && p.y <= s.hi;
}

/**
 * Anzahl der Kreuzungen eines achsparallelen Segments mit quer liegenden vorhandenen Segmenten
 * (Berührung zählt), ohne Schnittpunkte, die in `exclude` liegen.
 */
export function countCrossings(
  a: Point,
  b: Point,
  segments: readonly AxisSegment[],
  exclude: readonly Point[],
): number {
  const horizontal = a.y === b.y;
  if (horizontal && a.x === b.x) return 0;
  if (!horizontal && a.x !== b.x) return 0;
  let count = 0;
  const lo = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
  const hi = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
  const at = horizontal ? a.y : a.x;
  for (const s of segments) {
    if (s.horizontal === horizontal) continue;
    if (s.at < lo || s.at > hi || at < s.lo || at > s.hi) continue;
    const x = horizontal ? s.at : at;
    const y = horizontal ? at : s.at;
    let excluded = false;
    for (const e of exclude) {
      if (e.x === x && e.y === y) {
        excluded = true;
        break;
      }
    }
    if (!excluded) count++;
  }
  return count;
}

/** Punkt liegt auf dem (abgeschlossenen) Segment a–b (achsparallel). */
export function pointOnRouteSegment(p: Point, a: Point, b: Point): boolean {
  if (a.y === b.y) return p.y === a.y && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x);
  if (a.x === b.x) return p.x === a.x && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);
  return false;
}

export function polylineLength(points: readonly Point[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a === undefined || b === undefined) continue;
    length += Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
  }
  return length;
}
