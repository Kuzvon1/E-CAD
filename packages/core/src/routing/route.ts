import type { Box, Point } from '../contracts/geometry';
import {
  RoutingDefaults,
  type RouteEndpoint,
  type RouteOrthogonal,
  type RouteRequest,
  type RouteResult,
  type RouteStatus,
} from '../contracts/routing';
import { connectDirected } from './connector';
import {
  type AxisSegment,
  countCrossings,
  DirX,
  DirY,
  directionBetween,
  directionIndex,
  inflateBox,
  isHorizontalIndex,
  normalizeSegments,
  onGrid,
  oppositeIndex,
  pointOnRouteSegment,
  pointOnSegment,
  polylineLength,
  samePoint,
  segmentHitsBox,
  segmentOverlaps,
  stubPoint,
} from './geometry';
import { simplifyRoute } from './simplify';

/**
 * Orthogonales Auto-Routing (docs/adr/0024-auto-routing-und-leitungsbearbeitung.md, Contract
 * `routing.ts`). Eigene A*-Suche (Hart/Nilsson/Raphael 1968) auf den Rasterpunkten eines Suchfensters.
 *
 * Modell:
 * - Zustand = (Rasterpunkt, Ankunftsrichtung); Kosten in 1/100 mm: Rasterschritt = `grid`, Knick =
 *   `bendPenalty · grid`, Kreuzung einer vorhandenen Leitung = `crossingPenalty · grid`.
 *   Heuristik = Manhattan-Abstand zum Ziel (zulässig und konsistent → erstes Ziel ist optimal).
 * - Endpunkte werden über „Saaten“ angebunden: vom Endpunkt in Abgangsrichtung (bzw. bei freier
 *   Richtung in alle vier) bis zur nächsten Rasterlinie (Stummel); liegt die Querkoordinate neben dem
 *   Raster, folgt ein Knick bis zum nächsten Rasterpunkt. Dadurch hält das erste/letzte Segment die
 *   Abgangsrichtung ein, und alle übrigen Knickpunkte liegen auf dem Raster.
 * - Hindernisse (um `clearance` vergrößert) sperren Kanten, die ihr offenes Inneres schneiden.
 *   Vorhandene Segmente: kollineares Überdecken gesperrt, Kreuzen kostet, Knicken auf einer vorhandenen
 *   Leitung ist gesperrt (sähe aus wie ein Abzweig). Start/Ziel werden nie durchquert.
 * - Gleichstände: Prioritätswarteschlange nach (f, h, Einfügereihenfolge); Nachbarn werden in der
 *   Reihenfolge up, right, down, left eingefügt → deterministisch.
 * - Budget `maxSearchNodes` (expandierte Zustände) bzw. kein Weg im Fenster → Ausweichlösung
 *   (`fallback`, L-/Z-/U-Form; bevorzugt eine hindernisfreie Variante, ohne Garantie).
 */

/** Obergrenze für das Suchfenster (Rasterpunkte); größere Fenster gehen direkt in die Ausweichlösung. */
const MaxWindowNodes = 262_144;

interface Seed {
  /** [Endpunkt, …, Rasterpunkt]. */
  readonly chain: readonly Point[];
  readonly node: Point;
  /** Richtung des letzten Schritts der Kette (vom Endpunkt weg). */
  readonly arrival: number;
  readonly cost: number;
}

interface Context {
  readonly grid: number;
  readonly boxes: readonly Box[];
  readonly segments: readonly AxisSegment[];
  readonly bendCost: number;
  readonly crossCost: number;
}

function endpointDirection(endpoint: RouteEndpoint): number {
  return endpoint.direction === null ? -1 : directionIndex(endpoint.direction);
}

function segmentClean(a: Point, b: Point, ctx: Context): boolean {
  for (const box of ctx.boxes) if (segmentHitsBox(a, b, box)) return false;
  for (const s of ctx.segments) if (segmentOverlaps(a, b, s)) return false;
  return true;
}

function pathClean(points: readonly Point[], ctx: Context): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a === undefined || b === undefined || !segmentClean(a, b, ctx)) return false;
  }
  return true;
}

function onAnySegment(p: Point, segments: readonly AxisSegment[]): boolean {
  for (const s of segments) if (pointOnSegment(p, s)) return true;
  return false;
}

/**
 * Saaten eines Endpunkts. `other` = gegenüberliegender Endpunkt (darf nicht berührt werden). Die
 * Kreuzungen am Endpunkt selbst und am Rasterpunkt der Saat zählen hier nicht (Endpunkt: dort enden
 * Leitungen zwangsläufig; Rasterpunkt: wird beim Betreten über `onWire` bewertet).
 */
function endpointSeeds(p: Point, dir: number, other: Point, ctx: Context): Seed[] {
  const seeds: Seed[] = [];
  const dirs = dir >= 0 ? [dir] : [0, 1, 2, 3];
  const g = ctx.grid;
  const consider = (chain: Point[], arrival: number, bends: number): void => {
    const node = chain[chain.length - 1];
    if (node === undefined) return;
    let cost = bends * ctx.bendCost;
    for (let i = 1; i < chain.length; i++) {
      const a = chain[i - 1];
      const b = chain[i];
      if (a === undefined || b === undefined) return;
      if (!segmentClean(a, b, ctx) || pointOnRouteSegment(other, a, b)) return;
      cost += Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
      cost += ctx.crossCost * countCrossings(a, b, ctx.segments, [p, other, node]);
    }
    // Knick der Saat nicht auf einer vorhandenen Leitung
    for (let i = 1; i < chain.length - 1; i++) {
      const bend = chain[i];
      if (bend !== undefined && onAnySegment(bend, ctx.segments)) return;
    }
    seeds.push({ chain, node, arrival, cost });
  };
  for (const d of dirs) {
    const stub = stubPoint(p, d, g);
    const cross = isHorizontalIndex(d) ? stub.y : stub.x;
    if (onGrid(cross, g)) {
      consider([p, stub], d, 0);
    } else {
      const perpendicular = isHorizontalIndex(d) ? [0, 2] : [1, 3];
      for (const pd of perpendicular) consider([p, stub, stubPoint(stub, pd, g)], pd, 1);
    }
  }
  return seeds;
}

function swapAt(arr: number[], i: number, j: number): void {
  const t = arr[i] ?? 0;
  arr[i] = arr[j] ?? 0;
  arr[j] = t;
}

/** Minimaler Binärheap über Zustands-IDs mit Schlüssel (f, h, seq). */
class StateHeap {
  private readonly ids: number[] = [];
  private readonly f: number[] = [];
  private readonly h: number[] = [];
  private readonly seq: number[] = [];
  private counter = 0;

  get size(): number {
    return this.ids.length;
  }

  private less(i: number, j: number): boolean {
    const fi = this.f[i] ?? 0;
    const fj = this.f[j] ?? 0;
    if (fi !== fj) return fi < fj;
    const hi = this.h[i] ?? 0;
    const hj = this.h[j] ?? 0;
    if (hi !== hj) return hi < hj;
    return (this.seq[i] ?? 0) < (this.seq[j] ?? 0);
  }

  private swap(i: number, j: number): void {
    swapAt(this.ids, i, j);
    swapAt(this.f, i, j);
    swapAt(this.h, i, j);
    swapAt(this.seq, i, j);
  }

  push(id: number, f: number, h: number): void {
    this.ids.push(id);
    this.f.push(f);
    this.h.push(h);
    this.seq.push(this.counter++);
    let i = this.ids.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(i, parent)) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  /** Liefert [id, f] des kleinsten Eintrags und entfernt ihn. */
  pop(): [number, number] {
    const id = this.ids[0] ?? -1;
    const f = this.f[0] ?? 0;
    const lastIndex = this.ids.length - 1;
    this.swap(0, lastIndex);
    this.ids.pop();
    this.f.pop();
    this.h.pop();
    this.seq.pop();
    const n = this.ids.length;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < n && this.less(l, m)) m = l;
      if (r < n && this.less(r, m)) m = r;
      if (m === i) break;
      this.swap(i, m);
      i = m;
    }
    return [id, f];
  }
}

function result(points: readonly Point[], status: RouteStatus): RouteResult {
  return {
    points,
    status,
    bends: Math.max(0, points.length - 2),
    length: polylineLength(points),
  };
}

/** A*-Suche; `null` bei Budgetüberschreitung, fehlendem Weg oder zu großem Fenster. */
function search(
  start: Point,
  end: Point,
  startSeeds: readonly Seed[],
  goalSeeds: readonly Seed[],
  ctx: Context,
  margin: number,
  maxNodes: number,
): readonly Point[] | null {
  if (startSeeds.length === 0 || goalSeeds.length === 0) return null;
  const g = ctx.grid;
  let minI = Math.floor(Math.min(start.x, end.x) / g);
  let maxI = Math.ceil(Math.max(start.x, end.x) / g);
  let minJ = Math.floor(Math.min(start.y, end.y) / g);
  let maxJ = Math.ceil(Math.max(start.y, end.y) / g);
  for (const s of [...startSeeds, ...goalSeeds]) {
    minI = Math.min(minI, s.node.x / g);
    maxI = Math.max(maxI, s.node.x / g);
    minJ = Math.min(minJ, s.node.y / g);
    maxJ = Math.max(maxJ, s.node.y / g);
  }
  const i0 = minI - margin;
  const j0 = minJ - margin;
  const nx = maxI + margin - i0 + 1;
  const ny = maxJ + margin - j0 + 1;
  const nodeCount = nx * ny;
  if (nodeCount > MaxWindowNodes) return null;

  // Kanten: h[j*nx+i] = (i,j)→(i+1,j), v[j*nx+i] = (i,j)→(i,j+1)
  const hBlocked = new Uint8Array(nodeCount);
  const vBlocked = new Uint8Array(nodeCount);
  const hCost = new Float64Array(nodeCount);
  const vCost = new Float64Array(nodeCount);
  const onWire = new Uint8Array(nodeCount);
  const nodeBlocked = new Uint8Array(nodeCount);
  const winMinX = i0 * g;
  const winMaxX = (i0 + nx - 1) * g;
  const winMinY = j0 * g;
  const winMaxY = (j0 + ny - 1) * g;
  const clampI = (v: number, hi: number): number => Math.max(0, Math.min(hi, v));

  for (const b of ctx.boxes) {
    if (b.maxX <= winMinX || b.minX >= winMaxX || b.maxY <= winMinY || b.minY >= winMaxY) continue;
    // waagerechte Kanten auf Zeilen mit minY < y < maxY
    {
      const jLo = clampI(Math.floor(b.minY / g) + 1 - j0, ny - 1);
      const jHi = clampI(Math.ceil(b.maxY / g) - 1 - j0, ny - 1);
      const iLo = clampI(Math.floor(b.minX / g) - i0, nx - 2);
      const iHi = clampI(Math.ceil(b.maxX / g) - 1 - i0, nx - 2);
      for (let j = jLo; j <= jHi; j++) {
        const y = (j0 + j) * g;
        if (!(b.minY < y && y < b.maxY)) continue;
        for (let i = iLo; i <= iHi; i++) {
          const x = (i0 + i) * g;
          if (x < b.maxX && x + g > b.minX) hBlocked[j * nx + i] = 1;
        }
      }
    }
    // senkrechte Kanten auf Spalten mit minX < x < maxX
    {
      const iLo = clampI(Math.floor(b.minX / g) + 1 - i0, nx - 1);
      const iHi = clampI(Math.ceil(b.maxX / g) - 1 - i0, nx - 1);
      const jLo = clampI(Math.floor(b.minY / g) - j0, ny - 2);
      const jHi = clampI(Math.ceil(b.maxY / g) - 1 - j0, ny - 2);
      for (let i = iLo; i <= iHi; i++) {
        const x = (i0 + i) * g;
        if (!(b.minX < x && x < b.maxX)) continue;
        for (let j = jLo; j <= jHi; j++) {
          const y = (j0 + j) * g;
          if (y < b.maxY && y + g > b.minY) vBlocked[j * nx + i] = 1;
        }
      }
    }
  }

  for (const s of ctx.segments) {
    // in Fensterkoordinaten: a = Achse entlang des Segments, c = feste Achse
    const alongMin = s.horizontal ? winMinX : winMinY;
    const alongMax = s.horizontal ? winMaxX : winMaxY;
    const fixMin = s.horizontal ? winMinY : winMinX;
    const fixMax = s.horizontal ? winMaxY : winMaxX;
    if (s.hi < alongMin || s.lo > alongMax || s.at < fixMin || s.at > fixMax) continue;
    const aOff = s.horizontal ? i0 : j0;
    const cOff = s.horizontal ? j0 : i0;
    const na = s.horizontal ? nx : ny;
    const nc = s.horizontal ? ny : nx;
    const index = (a: number, c: number): number => (s.horizontal ? c * nx + a : a * nx + c);
    if (onGrid(s.at, g)) {
      const c = s.at / g - cOff;
      if (c < 0 || c >= nc) continue;
      // parallele Kanten mit Überdeckung sperren
      const eLo = clampI(Math.floor(s.lo / g) - aOff, na - 2);
      const eHi = clampI(Math.ceil(s.hi / g) - 1 - aOff, na - 2);
      const parallel = s.horizontal ? hBlocked : vBlocked;
      for (let a = eLo; a <= eHi; a++) {
        const v = (aOff + a) * g;
        if (v < s.hi && v + g > s.lo) parallel[index(a, c)] = 1;
      }
      // Rasterpunkte auf dem Segment
      const nLo = Math.max(0, Math.ceil(s.lo / g) - aOff);
      const nHi = Math.min(na - 1, Math.floor(s.hi / g) - aOff);
      for (let a = nLo; a <= nHi; a++) onWire[index(a, c)] = 1;
    } else {
      // quer laufende Kanten zwischen zwei Rasterlinien kreuzen das Segment
      const c = Math.floor(s.at / g) - cOff;
      if (c < 0 || c > nc - 2) continue;
      const nLo = Math.max(0, Math.ceil(s.lo / g) - aOff);
      const nHi = Math.min(na - 1, Math.floor(s.hi / g) - aOff);
      const crossing = s.horizontal ? vCost : hCost;
      for (let a = nLo; a <= nHi; a++)
        crossing[index(a, c)] = (crossing[index(a, c)] ?? 0) + ctx.crossCost;
    }
  }

  // Start und Ziel nie durchqueren
  for (const p of [start, end]) {
    const gx = onGrid(p.x, g);
    const gy = onGrid(p.y, g);
    if (gx && gy) {
      const i = p.x / g - i0;
      const j = p.y / g - j0;
      if (i >= 0 && i < nx && j >= 0 && j < ny) nodeBlocked[j * nx + i] = 1;
    } else if (gy) {
      const i = Math.floor(p.x / g) - i0;
      const j = p.y / g - j0;
      if (i >= 0 && i < nx - 1 && j >= 0 && j < ny) hBlocked[j * nx + i] = 1;
    } else if (gx) {
      const i = p.x / g - i0;
      const j = Math.floor(p.y / g) - j0;
      if (i >= 0 && i < nx && j >= 0 && j < ny - 1) vBlocked[j * nx + i] = 1;
    }
  }

  const nodeOf = (p: Point): number => (p.y / g - j0) * nx + (p.x / g - i0);
  const stateCount = nodeCount * 4;
  const gScore = new Float64Array(stateCount).fill(Number.POSITIVE_INFINITY);
  const parent = new Int32Array(stateCount).fill(-1);
  const closed = new Uint8Array(stateCount);
  const seedAt = new Map<number, Seed>();
  const goalsAt = new Map<number, Seed[]>();
  const heap = new StateHeap();
  const heuristic = (node: number): number => {
    const x = (i0 + (node % nx)) * g;
    const y = (j0 + Math.floor(node / nx)) * g;
    return Math.abs(x - end.x) + Math.abs(y - end.y);
  };

  for (const seed of goalSeeds) {
    const n = nodeOf(seed.node);
    const list = goalsAt.get(n);
    if (list === undefined) goalsAt.set(n, [seed]);
    else list.push(seed);
  }
  for (const seed of startSeeds) {
    const n = nodeOf(seed.node);
    if (nodeBlocked[n] === 1) continue;
    const cost = seed.cost + (onWire[n] === 1 ? ctx.crossCost : 0);
    const s = n * 4 + seed.arrival;
    if (cost < (gScore[s] ?? Number.POSITIVE_INFINITY)) {
      gScore[s] = cost;
      seedAt.set(s, seed);
      const h = heuristic(n);
      heap.push(s, cost + h, h);
    }
  }

  let bestTotal = Number.POSITIVE_INFINITY;
  let bestState = -1;
  let bestGoal: Seed | null = null;
  let expanded = 0;
  while (heap.size > 0) {
    const [s, f] = heap.pop();
    if (closed[s] === 1) continue;
    closed[s] = 1;
    if (f >= bestTotal) break;
    if (++expanded > maxNodes) break;
    const node = s >> 2;
    const din = s & 3;
    const cost = gScore[s] ?? 0;
    const wired = onWire[node] === 1;
    const goals = goalsAt.get(node);
    if (goals !== undefined) {
      for (const goal of goals) {
        if (din === goal.arrival) continue;
        const turn = din !== oppositeIndex(goal.arrival);
        if (turn && wired) continue;
        const total = cost + goal.cost + (turn ? ctx.bendCost : 0);
        if (total < bestTotal) {
          bestTotal = total;
          bestState = s;
          bestGoal = goal;
        }
      }
    }
    const i = node % nx;
    const j = (node - i) / nx;
    for (let d = 0; d < 4; d++) {
      if (d === oppositeIndex(din)) continue;
      const turn = d !== din;
      if (turn && wired) continue;
      const ni = i + (DirX[d] ?? 0);
      const nj = j + (DirY[d] ?? 0);
      if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
      const m = nj * nx + ni;
      if (nodeBlocked[m] === 1) continue;
      let edgeExtra: number;
      if (d === 0) {
        if (vBlocked[m] === 1) continue;
        edgeExtra = vCost[m] ?? 0;
      } else if (d === 2) {
        if (vBlocked[node] === 1) continue;
        edgeExtra = vCost[node] ?? 0;
      } else if (d === 1) {
        if (hBlocked[node] === 1) continue;
        edgeExtra = hCost[node] ?? 0;
      } else {
        if (hBlocked[m] === 1) continue;
        edgeExtra = hCost[m] ?? 0;
      }
      const ns = m * 4 + d;
      if (closed[ns] === 1) continue;
      const next =
        cost + g + (turn ? ctx.bendCost : 0) + edgeExtra + (onWire[m] === 1 ? ctx.crossCost : 0);
      if (next < (gScore[ns] ?? Number.POSITIVE_INFINITY)) {
        gScore[ns] = next;
        parent[ns] = s;
        const h = heuristic(m);
        heap.push(ns, next + h, h);
      }
    }
  }
  if (bestState < 0 || bestGoal === null) return null;

  const nodes: Point[] = [];
  let s = bestState;
  let root = s;
  while (s >= 0) {
    const node = s >> 2;
    const i = node % nx;
    nodes.push({ x: (i0 + i) * g, y: (j0 + (node - i) / nx) * g });
    root = s;
    s = parent[s] ?? -1;
  }
  nodes.reverse();
  const seed = seedAt.get(root);
  if (seed === undefined) return null;
  const raw = [...seed.chain, ...nodes, ...[...bestGoal.chain].reverse()];
  return simplifyRoute(raw);
}

export const routeOrthogonal: RouteOrthogonal = (request: RouteRequest) => {
  const options = request.options ?? {};
  const grid = request.grid;
  const start = request.start.point;
  const end = request.end.point;
  const startDir = endpointDirection(request.start);
  const endDir = endpointDirection(request.end);

  if (samePoint(start, end)) return result([start, end], 'direct');
  if (!Number.isSafeInteger(grid) || grid <= 0) {
    return result(connectDirected(start, startDir, end, endDir, 1), 'fallback');
  }

  const clearance = options.clearance ?? RoutingDefaults.clearance;
  const ctx: Context = {
    grid,
    boxes: request.obstacles.map((b) => inflateBox(b, clearance)),
    segments: normalizeSegments(request.existingSegments),
    bendCost: (options.bendPenalty ?? RoutingDefaults.bendPenalty) * grid,
    crossCost: (options.crossingPenalty ?? RoutingDefaults.crossingPenalty) * grid,
  };

  // direkt: gemeinsame Achse, Richtungen passen, frei
  const straight = directionBetween(start, end);
  if (
    straight >= 0 &&
    (startDir < 0 || startDir === straight) &&
    (endDir < 0 || endDir === oppositeIndex(straight)) &&
    segmentClean(start, end, ctx)
  ) {
    return result([start, end], 'direct');
  }

  const startSeeds = endpointSeeds(start, startDir, end, ctx);
  const goalSeeds = endpointSeeds(end, endDir, start, ctx);
  const routed = search(
    start,
    end,
    startSeeds,
    goalSeeds,
    ctx,
    Math.max(0, Math.floor(options.searchMargin ?? RoutingDefaults.searchMargin)),
    options.maxSearchNodes ?? RoutingDefaults.maxSearchNodes,
  );
  if (routed !== null) return result(routed, 'routed');
  return result(
    connectDirected(start, startDir, end, endDir, grid, (pts) => pathClean(pts, ctx)),
    'fallback',
  );
};
