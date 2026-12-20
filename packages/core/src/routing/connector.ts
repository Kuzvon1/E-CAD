import type { Point } from '../contracts/geometry';
import {
  directionBetween,
  nextGridAbove,
  nextGridBelow,
  oppositeIndex,
  roundToGrid,
  samePoint,
  stubPoint,
} from './geometry';
import { simplifyRoute } from './simplify';

/**
 * Einfache orthogonale Verbindung zweier gerichteter Punkte ohne Suche (Ausweichlösung L-/Z-/U-Form,
 * auch Gummiband ohne Knickpunkte). Richtungen als Index (up, right, down, left) oder -1 = frei.
 * `startDir` ist die Abgangsrichtung am Start, `endDir` die Abgangsrichtung am Ende (das letzte
 * Segment läuft also in Gegenrichtung von `endDir` auf das Ende zu).
 */

/** Rohpfad (vor dem Vereinfachen) prüfen: orthogonal, keine Umkehr, Abgangsrichtungen eingehalten. */
export function isDirectedPath(raw: readonly Point[], startDir: number, endDir: number): boolean {
  const pts: Point[] = [];
  for (const p of raw) {
    const last = pts[pts.length - 1];
    if (last === undefined || !samePoint(last, p)) pts.push(p);
  }
  if (pts.length < 2) return false;
  let prev = -1;
  let first = -1;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (a === undefined || b === undefined) return false;
    const d = directionBetween(a, b);
    if (d < 0) return false;
    if (prev >= 0 && d === oppositeIndex(prev)) return false;
    if (first < 0) first = d;
    prev = d;
  }
  if (startDir >= 0 && first !== startDir) return false;
  if (endDir >= 0 && prev !== oppositeIndex(endDir)) return false;
  return true;
}

/** Kandidaten in fester Reihenfolge (L, Z, U), jeweils als Rohpfad. */
export function connectorCandidates(
  start: Point,
  startDir: number,
  end: Point,
  endDir: number,
  grid: number,
): Point[][] {
  const p1 = startDir >= 0 ? stubPoint(start, startDir, grid) : start;
  const p2 = endDir >= 0 ? stubPoint(end, endDir, grid) : end;
  const head = startDir >= 0 ? [start, p1] : [start];
  const tail = endDir >= 0 ? [p2, end] : [end];
  const viaX = (x: number): Point[] => [...head, { x, y: p1.y }, { x, y: p2.y }, ...tail];
  const viaY = (y: number): Point[] => [...head, { x: p1.x, y }, { x: p2.x, y }, ...tail];
  const minX = Math.min(p1.x, p2.x);
  const maxX = Math.max(p1.x, p2.x);
  const minY = Math.min(p1.y, p2.y);
  const maxY = Math.max(p1.y, p2.y);
  return [
    [...head, ...tail],
    [...head, { x: p2.x, y: p1.y }, ...tail],
    [...head, { x: p1.x, y: p2.y }, ...tail],
    viaX(roundToGrid((p1.x + p2.x) / 2, grid)),
    viaY(roundToGrid((p1.y + p2.y) / 2, grid)),
    viaX(nextGridBelow(minX, grid)),
    viaX(nextGridAbove(maxX, grid)),
    viaY(nextGridBelow(minY, grid)),
    viaY(nextGridAbove(maxY, grid)),
  ];
}

/**
 * Wählt den ersten Kandidaten, der die Richtungen einhält und `isClean` erfüllt, sonst den ersten, der
 * die Richtungen einhält, sonst die L-Form. Ergebnis vereinfacht.
 */
export function connectDirected(
  start: Point,
  startDir: number,
  end: Point,
  endDir: number,
  grid: number,
  isClean?: (points: readonly Point[]) => boolean,
): readonly Point[] {
  const candidates = connectorCandidates(start, startDir, end, endDir, grid);
  let firstValid: readonly Point[] | null = null;
  for (const raw of candidates) {
    if (!isDirectedPath(raw, startDir, endDir)) continue;
    const simplified = simplifyRoute(raw);
    if (isClean === undefined || isClean(simplified)) return simplified;
    firstValid ??= simplified;
  }
  if (firstValid !== null) return firstValid;
  const l = candidates[1];
  return simplifyRoute(l ?? [start, end]);
}
