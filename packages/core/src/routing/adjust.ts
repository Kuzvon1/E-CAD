import type { Point } from '../contracts/geometry';
import type { AdjustRoute, RouteEndpoint } from '../contracts/routing';
import { connectDirected, isDirectedPath } from './connector';
import {
  directionBetween,
  directionIndex,
  nextGridAbove,
  nextGridBelow,
  oppositeIndex,
  roundToGrid,
  samePoint,
  stubPoint,
} from './geometry';
import { simplifyRoute } from './simplify';

/**
 * Gummiband für Leitungen mit `routing: 'manual'` (docs/adr/0024-auto-routing-und-leitungsbearbeitung.md).
 *
 * Die inneren Knickpunkte bleiben stehen; nur die Anschlussstücke zwischen neuem Endpunkt und erstem
 * bzw. letztem Knickpunkt werden neu gebildet: gerade, ein Knick (L) oder zwei Knicke (Z) je Ende.
 * Rangfolge: höchstens zwei zusätzliche Knicke je Ende, dann eine Form, bei der der angrenzende
 * Knickpunkt ein Knick bleibt (Ankunft quer zum folgenden Segment; sonst fällt er als kollinear weg),
 * dann weniger Knicke. Nur wenn die Abgangsrichtung vom Knickpunkt weg zeigt und keine Form mit zwei
 * Knicken passt, entsteht eine U-Form mit drei Knicken. Die übrigen inneren Knickpunkte bleiben
 * unverändert.
 *
 * Raster: Parameter `grid` (Seitenraster). Fehlt er (oder ist ungültig), wird es für Stummel und
 * Ausweich-Abstände aus den Knickpunkten geschätzt (größter gemeinsamer Teiler, abgeglichen mit den
 * üblichen Rastern 4/5/2,5/2/1/10 mm), sonst 4 mm (Standard nach ADR 0008).
 */

const DefaultGrid = 400;
const CommonGrids = [400, 500, 250, 200, 100, 1000];

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function estimateGrid(points: readonly Point[]): number {
  let g = 0;
  for (const p of points) g = gcd(gcd(g, p.x), p.y);
  if (g === 0) return DefaultGrid;
  for (const candidate of CommonGrids) if (g % candidate === 0) return candidate;
  return DefaultGrid;
}

function endpointDirection(endpoint: RouteEndpoint): number {
  return endpoint.direction === null ? -1 : directionIndex(endpoint.direction);
}

/**
 * Anschlussstück vom (neuen) Endpunkt `s` bis zum Knickpunkt `v` (inklusive); `next` = Punkt nach
 * `v` im Linienzug (bestimmt, aus welcher Richtung `v` angefahren werden darf).
 */
function connectHead(s: Point, dir: number, v: Point, next: Point, grid: number): Point[] {
  const nextDir = directionBetween(v, next);
  const candidates: Point[][] = [
    [s, v],
    [s, { x: v.x, y: s.y }, v],
    [s, { x: s.x, y: v.y }, v],
  ];
  if (dir >= 0) {
    const p = stubPoint(s, dir, grid);
    const horizontal = (dir & 1) === 1;
    candidates.push(horizontal ? [s, p, { x: p.x, y: v.y }, v] : [s, p, { x: v.x, y: p.y }, v]);
  }
  const mx = roundToGrid((s.x + v.x) / 2, grid);
  const my = roundToGrid((s.y + v.y) / 2, grid);
  // Z-Formen über eine Querlinie in der Mitte bzw. knapp jenseits von Endpunkt und Knickpunkt
  const xs = [mx, nextGridBelow(Math.min(s.x, v.x), grid), nextGridAbove(Math.max(s.x, v.x), grid)];
  const ys = [my, nextGridBelow(Math.min(s.y, v.y), grid), nextGridAbove(Math.max(s.y, v.y), grid)];
  for (const x of xs) candidates.push([s, { x, y: s.y }, { x, y: v.y }, v]);
  for (const y of ys) candidates.push([s, { x: s.x, y }, { x: v.x, y }, v]);
  if (dir >= 0) {
    // U-Form (3 Knicke), nur wenn nichts anderes passt
    const p = stubPoint(s, dir, grid);
    if ((dir & 1) === 1) {
      for (const y of [
        nextGridBelow(Math.min(s.y, v.y), grid),
        nextGridAbove(Math.max(s.y, v.y), grid),
      ]) {
        candidates.push([s, p, { x: p.x, y }, { x: v.x, y }, v]);
      }
    } else {
      for (const x of [
        nextGridBelow(Math.min(s.x, v.x), grid),
        nextGridAbove(Math.max(s.x, v.x), grid),
      ]) {
        candidates.push([s, p, { x, y: p.y }, { x, y: v.y }, v]);
      }
    }
  }

  let best: Point[] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const raw of candidates) {
    if (!isDirectedPath(raw, dir, -1)) continue;
    const simplified = simplifyRoute(raw);
    const a = simplified[simplified.length - 2];
    const b = simplified[simplified.length - 1];
    if (a === undefined || b === undefined) continue;
    const arrival = directionBetween(a, b);
    if (nextDir >= 0 && arrival === oppositeIndex(nextDir)) continue;
    const keepsBend = nextDir < 0 || arrival !== nextDir;
    // Rangfolge: höchstens 2 Knicke > Knickpunkt bleibt erhalten > weniger Knicke
    const bends = simplified.length - 2;
    const score = (bends > 2 ? 1000 : 0) + (keepsBend ? 0 : 100) + bends;
    if (score < bestScore) {
      bestScore = score;
      best = [...simplified];
    }
  }
  return best ?? [s, { x: v.x, y: s.y }, v];
}

export const adjustRoute: AdjustRoute = (points, newStart, newEnd, gridSize) => {
  const s = newStart.point;
  const e = newEnd.point;
  const sDir = endpointDirection(newStart);
  const eDir = endpointDirection(newEnd);
  const inner = points.slice(1, -1);
  const grid =
    gridSize !== undefined && Number.isSafeInteger(gridSize) && gridSize > 0
      ? gridSize
      : estimateGrid(inner);
  if (inner.length === 0) {
    if (samePoint(s, e)) return [s, e];
    return connectDirected(s, sDir, e, eDir, grid);
  }
  const first = inner[0];
  const last = inner[inner.length - 1];
  if (first === undefined || last === undefined) return [s, e];
  const oldEnd = points[points.length - 1] ?? e;
  const head = connectHead(s, sDir, first, inner[1] ?? oldEnd, grid);
  const beforeLast = inner.length >= 2 ? inner[inner.length - 2] : head[head.length - 2];
  const tail = connectHead(e, eDir, last, beforeLast ?? s, grid).reverse();
  const middle = inner.slice(1, -1);
  const combined = inner.length === 1 ? [...head, ...tail.slice(1)] : [...head, ...middle, ...tail];
  return simplifyRoute(combined);
};
