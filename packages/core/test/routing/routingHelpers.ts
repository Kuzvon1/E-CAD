import type {
  Box,
  Point,
  RouteEndpoint,
  RouteRequest,
  RouteResult,
  RouteSegment,
  WireDirection,
} from '../../src/index';
import { routeOrthogonal, RoutingDefaults } from '../../src/index';
import type { Rng } from '../../src/test-support/index';

export const Directions: readonly WireDirection[] = ['up', 'right', 'down', 'left'];

export function ep(x: number, y: number, direction: WireDirection | null = null): RouteEndpoint {
  return { point: { x, y }, direction };
}

export function dirOf(a: Point, b: Point): WireDirection | null {
  if (a.x === b.x && b.y < a.y) return 'up';
  if (a.x === b.x && b.y > a.y) return 'down';
  if (a.y === b.y && b.x > a.x) return 'right';
  if (a.y === b.y && b.x < a.x) return 'left';
  return null;
}

export function opposite(d: WireDirection): WireDirection {
  return d === 'up' ? 'down' : d === 'down' ? 'up' : d === 'left' ? 'right' : 'left';
}

function hitsOpen(a: Point, b: Point, box: Box): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  if (a.y === b.y) return box.minY < a.y && a.y < box.maxY && minX < box.maxX && maxX > box.minX;
  return box.minX < a.x && a.x < box.maxX && minY < box.maxY && maxY > box.minY;
}

function overlaps(a: Point, b: Point, s: RouteSegment): boolean {
  if (a.y === b.y && s.a.y === s.b.y && s.a.y === a.y && s.a.x !== s.b.x) {
    const lo = Math.max(Math.min(a.x, b.x), Math.min(s.a.x, s.b.x));
    const hi = Math.min(Math.max(a.x, b.x), Math.max(s.a.x, s.b.x));
    return lo < hi;
  }
  if (a.x === b.x && s.a.x === s.b.x && s.a.x === a.x && s.a.y !== s.b.y) {
    const lo = Math.max(Math.min(a.y, b.y), Math.min(s.a.y, s.b.y));
    const hi = Math.min(Math.max(a.y, b.y), Math.max(s.a.y, s.b.y));
    return lo < hi;
  }
  return false;
}

/**
 * Prüft die Invarianten eines Routing-Ergebnisses und liefert die Liste der Verstöße (leer = gut).
 */
export function routeViolations(req: RouteRequest, res: RouteResult): string[] {
  const out: string[] = [];
  const pts = res.points;
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (pts.length < 2 || first === undefined || last === undefined) return ['weniger als 2 Punkte'];
  if (first.x !== req.start.point.x || first.y !== req.start.point.y) out.push('Start falsch');
  if (last.x !== req.end.point.x || last.y !== req.end.point.y) out.push('Ende falsch');
  for (const p of pts) {
    if (!Number.isSafeInteger(p.x) || !Number.isSafeInteger(p.y)) out.push('nicht ganzzahlig');
  }
  let length = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (a === undefined || b === undefined) continue;
    if (dirOf(a, b) === null) out.push(`Segment ${i} nicht orthogonal/leer`);
    length += Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
  }
  for (let i = 2; i < pts.length; i++) {
    const a = pts[i - 2];
    const b = pts[i - 1];
    const c = pts[i];
    if (a === undefined || b === undefined || c === undefined) continue;
    if ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) === 0)
      out.push(`kollinear bei ${i - 1}`);
  }
  if (res.length !== length) out.push('Länge falsch');
  if (res.bends !== pts.length - 2) out.push('Knickzahl falsch');
  const second = pts[1];
  const beforeLast = pts[pts.length - 2];
  if (
    req.start.direction !== null &&
    second !== undefined &&
    dirOf(first, second) !== req.start.direction
  ) {
    out.push('Abgangsrichtung Start verletzt');
  }
  if (
    req.end.direction !== null &&
    beforeLast !== undefined &&
    dirOf(beforeLast, last) !== opposite(req.end.direction)
  ) {
    out.push('Abgangsrichtung Ende verletzt');
  }
  if (res.status !== 'fallback') {
    const clearance = req.options?.clearance ?? RoutingDefaults.clearance;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (a === undefined || b === undefined) continue;
      for (const box of req.obstacles) {
        const inflated = {
          minX: box.minX - clearance,
          minY: box.minY - clearance,
          maxX: box.maxX + clearance,
          maxY: box.maxY + clearance,
        };
        if (hitsOpen(a, b, inflated)) out.push(`Segment ${i} durch Hindernis`);
      }
      for (const s of req.existingSegments) {
        if (overlaps(a, b, s)) out.push(`Segment ${i} überdeckt vorhandene Leitung`);
      }
    }
  }
  if (res.status === 'routed') {
    // Knickpunkte auf dem Raster; nur der erste/letzte Knick darf eine Koordinate daneben haben
    const g = req.grid;
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i];
      if (p === undefined) continue;
      const onX = p.x % g === 0;
      const onY = p.y % g === 0;
      const edge = i === 1 || i === pts.length - 2;
      if (edge ? !(onX || onY) : !(onX && onY)) out.push(`Knick ${i} neben dem Raster`);
    }
  }
  return out;
}

export interface RandomScene {
  readonly obstacles: Box[];
  readonly segments: RouteSegment[];
}

/** Zufällige Szene auf einer Fläche (Symbole als Rechtecke auf dem Raster, Leitungsstücke orthogonal). */
export function randomScene(
  rng: Rng,
  grid: number,
  width: number,
  height: number,
  obstacleCount: number,
  segmentCount: number,
): RandomScene {
  const obstacles: Box[] = [];
  for (let i = 0; i < obstacleCount; i++) {
    const w = rng.int(2, 6) * grid;
    const h = rng.int(2, 8) * grid;
    const x = rng.int(0, Math.floor((width - w) / grid)) * grid;
    const y = rng.int(0, Math.floor((height - h) / grid)) * grid;
    obstacles.push({ minX: x, minY: y, maxX: x + w, maxY: y + h });
  }
  const segments: RouteSegment[] = [];
  for (let i = 0; i < segmentCount; i++) {
    const len = rng.int(2, 20) * grid;
    const offGrid = rng.bool(0.1) ? rng.int(1, grid - 1) : 0;
    const x = rng.int(0, Math.floor(width / grid)) * grid;
    const y = rng.int(0, Math.floor(height / grid)) * grid + offGrid;
    segments.push(
      rng.bool()
        ? { a: { x, y }, b: { x: x + len, y } }
        : { a: { x: y, y: x }, b: { x: y, y: x + len } },
    );
  }
  return { obstacles, segments };
}

/** Zufälliger Endpunkt außerhalb der vergrößerten Hindernisse; teils neben dem Raster. */
export function randomEndpoint(
  rng: Rng,
  grid: number,
  width: number,
  height: number,
  obstacles: readonly Box[],
  clearance: number,
): RouteEndpoint {
  for (;;) {
    let x = rng.int(0, Math.floor(width / grid)) * grid;
    let y = rng.int(0, Math.floor(height / grid)) * grid;
    if (rng.bool(0.15)) x += rng.int(1, grid - 1);
    if (rng.bool(0.15)) y += rng.int(1, grid - 1);
    const inside = obstacles.some(
      (b) =>
        b.minX - clearance <= x &&
        x <= b.maxX + clearance &&
        b.minY - clearance <= y &&
        y <= b.maxY + clearance,
    );
    if (inside) continue;
    const direction = rng.bool(0.25) ? null : rng.pick(Directions);
    return { point: { x, y }, direction };
  }
}

/**
 * Benchmark-Szene A3 (Raster `grid`, gedacht 4 mm): 20 × 15 Symbole (8 × 8 mm) mit
 * Anschluss oben (`up`) und unten (`down`), dazu ≥ 500 geroutete Leitungssegmente. `free` = unbenutzte
 * Anschlüsse.
 */
export interface BenchSymbol {
  readonly box: Box;
  readonly top: Point;
  readonly bottom: Point;
}

export function benchScene(
  rng: Rng,
  grid: number,
): { symbols: BenchSymbol[]; segments: RouteSegment[]; free: RouteEndpoint[] } {
  const symbols: BenchSymbol[] = [];
  for (let col = 0; col < 20; col++) {
    for (let row = 0; row < 15; row++) {
      const w = 2 * grid;
      const h = 2 * grid;
      const x = (col * 5 + 1 + rng.int(0, 1)) * grid;
      const y = (row * 5 + 1) * grid;
      const cx = x + Math.floor(w / grid / 2) * grid;
      symbols.push({
        box: { minX: x, minY: y, maxX: x + w, maxY: y + h },
        top: { x: cx, y },
        bottom: { x: cx, y: y + h },
      });
    }
  }
  // Vorhandene Leitungen wie im echten Plan: nacheinander zwischen freien, benachbarten Anschlüssen
  // geroutet, bis mindestens 500 Segmente liegen (jeder Anschluss höchstens einmal).
  const segments: RouteSegment[] = [];
  const used = new Set<string>();
  const ends: RouteEndpoint[] = symbols.flatMap((sym) => [
    { point: sym.top, direction: 'up' as const },
    { point: sym.bottom, direction: 'down' as const },
  ]);
  const key = (e: RouteEndpoint): string => `${e.point.x},${e.point.y}`;
  let guard = 0;
  while (segments.length < 500 && guard++ < 5000) {
    // Nachbarschaft wie im Stromlaufplan: gleiche oder benachbarte Spalte, höchstens 2 Zeilen weiter
    const ia = rng.int(0, ends.length - 1);
    const col = Math.floor(ia / 2 / 15) + rng.int(-1, 1);
    const row = (Math.floor(ia / 2) % 15) + rng.int(-2, 2);
    if (col < 0 || col >= 20 || row < 0 || row >= 15) continue;
    const ib = (col * 15 + row) * 2 + rng.int(0, 1);
    const ea = ends[ia];
    const eb = ends[ib];
    if (ea === undefined || eb === undefined || ia >> 1 === ib >> 1) continue;
    if (used.has(key(ea)) || used.has(key(eb))) continue;
    const res = routeOrthogonal({
      start: ea,
      end: eb,
      grid,
      obstacles: symbols.filter((_, k) => k !== ia >> 1 && k !== ib >> 1).map((sym) => sym.box),
      existingSegments: segments,
    });
    if (res.status === 'fallback') continue;
    used.add(key(ea));
    used.add(key(eb));
    for (let i = 1; i < res.points.length; i++) {
      const p = res.points[i - 1];
      const q = res.points[i];
      if (p !== undefined && q !== undefined) segments.push({ a: p, b: q });
    }
  }
  const free = ends.filter((e) => !used.has(key(e)));
  return { symbols, segments, free };
}
