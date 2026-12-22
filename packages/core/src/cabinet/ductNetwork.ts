import type {
  CreateDuctNetwork,
  DuctGeometry,
  DuctNetwork,
  DuctRoute,
  DuctRouteEnd,
} from '../contracts/cabinetLayout';
import type { Coord, Point } from '../contracts/geometry';
import { linearPartAxis, manhattanDistance, touchesOrOverlaps } from './geometry';

/**
 * Shortest wire path through the cable ducts of one mounting surface (ADR 0049, contract `DuctNetwork`).
 *
 * The graph node ("state") is "entered a duct at this axis position". Leaving a state walks along the axis to
 * a transition and jumps to the other duct. Ties: fewer ducts, then the smaller sequence of duct numbers
 * (ducts sorted by top, left, id), then the smaller positions along the path.
 *
 * The shortest paths from a start do not depend on the destination, so one search per distinct start is kept
 * and every destination is only looked up in it. A wiring list asks for thousands of routes from a few
 * hundred points.
 */

interface Transition {
  readonly exit: Coord;
  readonly target: number;
  readonly entry: Coord;
  readonly length: Coord;
  /** Index of the state (`target`, `entry`). */
  readonly state: number;
}

interface Access {
  readonly duct: number;
  readonly at: Coord;
  readonly length: Coord;
}

type Segment = DuctRoute['segments'][number];

/** Segments of a path, newest first; shared between all paths with the same beginning. */
interface Path {
  readonly segment: Segment;
  readonly before: Path | null;
}

/** How good a path is; compared by length, then number of ducts, duct numbers and positions. */
interface Rank {
  readonly path: Path | null;
  readonly length: Coord;
  readonly count: number;
  /** Duct numbers of the segments in path order, one UTF-16 unit each. */
  readonly order: string;
}

interface Label extends Rank {
  readonly duct: number;
  readonly at: Coord;
  readonly state: number;
}

/** For two paths through the same ducts: the one that changes ducts at the smaller positions first. */
function comparePositions(a: Path | null, b: Path | null): number {
  // Both paths have the same number of segments; the first difference seen from the start decides.
  let result = 0;
  for (let p = a, q = b; p !== q && p !== null && q !== null; p = p.before, q = q.before) {
    const diff = p.segment.from - q.segment.from || p.segment.to - q.segment.to;
    if (diff !== 0) result = diff;
  }
  return result;
}

function compareRanks(a: Rank, b: Rank): number {
  if (a.length !== b.length) return a.length - b.length;
  if (a.count !== b.count) return a.count - b.count;
  if (a.order !== b.order) return a.order < b.order ? -1 : 1;
  return comparePositions(a.path, b.path);
}

/** Binary min heap over labels. */
class Queue {
  readonly #items: Label[] = [];

  push(item: Label): void {
    const items = this.#items;
    let i = items.push(item) - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const above = items[parent];
      if (above === undefined || compareRanks(above, item) <= 0) break;
      items[i] = above;
      i = parent;
    }
    items[i] = item;
  }

  pop(): Label | undefined {
    const items = this.#items;
    const top = items[0];
    const last = items.pop();
    if (last === undefined || items.length === 0) return top;
    let i = 0;
    for (;;) {
      let child = i * 2 + 1;
      let next = items[child];
      if (next === undefined) break;
      const right = items[child + 1];
      if (right !== undefined && compareRanks(right, next) < 0) {
        next = right;
        child += 1;
      }
      if (compareRanks(last, next) <= 0) break;
      items[i] = next;
      i = child;
    }
    items[i] = last;
    return top;
  }
}

function clamp(value: Coord, min: Coord, max: Coord): Coord {
  return Math.min(max, Math.max(min, value));
}

function axisPoint(duct: DuctGeometry, at: Coord): Point {
  const axis = linearPartAxis(duct.orientation, duct.box);
  return duct.orientation === 'horizontal' ? { x: at, y: axis } : { x: axis, y: at };
}

/** Axis coordinate of the point of the duct axis nearest to `p`. */
function nearestAt(duct: DuctGeometry, p: Point): Coord {
  return duct.orientation === 'horizontal'
    ? clamp(p.x, duct.box.minX, duct.box.maxX)
    : clamp(p.y, duct.box.minY, duct.box.maxY);
}

/** Where to change between two connected ducts, as axis coordinates of both. */
function transitionAt(a: DuctGeometry, b: DuctGeometry): readonly [Coord, Coord] {
  if (a.orientation !== b.orientation) {
    const crossing = (duct: DuctGeometry, other: DuctGeometry): Coord =>
      nearestAt(duct, axisPoint(other, nearestAt(other, axisPoint(duct, 0))));
    return [crossing(a, b), crossing(b, a)];
  }
  // Parallel ducts that touch always share a stretch (possibly a single point): use its middle.
  const horizontal = a.orientation === 'horizontal';
  const low = Math.max(horizontal ? a.box.minX : a.box.minY, horizontal ? b.box.minX : b.box.minY);
  const high = Math.min(horizontal ? a.box.maxX : a.box.maxY, horizontal ? b.box.maxX : b.box.maxY);
  const middle = Math.floor((low + high) / 2);
  return [middle, middle];
}

/** Ducts that can be reached from a wire end, with the straight stretch to their axis. */
function accessesOf(ducts: readonly DuctGeometry[], end: DuctRouteEnd): Access[] {
  const { point, access } = end;
  const accessTo = (index: number, duct: DuctGeometry): Access => {
    const at = nearestAt(duct, point);
    return { duct: index, at, length: manhattanDistance(point, axisPoint(duct, at)) };
  };
  if (access === 'any') {
    let best: Access | null = null;
    for (const [index, duct] of ducts.entries()) {
      const candidate = accessTo(index, duct);
      if (best === null || candidate.length < best.length) best = candidate;
    }
    return best === null ? [] : [best];
  }
  const vertical = access === 'vertical';
  const along = vertical ? point.y : point.x;
  const across = vertical ? point.x : point.y;
  const result: Access[] = [];
  for (const direction of [-1, 1]) {
    let best: { readonly index: number; readonly duct: DuctGeometry; gap: Coord } | null = null;
    for (const [index, duct] of ducts.entries()) {
      const { box } = duct;
      const [acrossMin, acrossMax] = vertical ? [box.minX, box.maxX] : [box.minY, box.maxY];
      const [alongMin, alongMax] = vertical ? [box.minY, box.maxY] : [box.minX, box.maxX];
      if (across < acrossMin || across > acrossMax) continue;
      if (direction < 0 ? alongMin > along : alongMax < along) continue;
      const gap = Math.max(0, direction < 0 ? along - alongMax : alongMin - along);
      if (best === null || gap < best.gap) best = { index, duct, gap };
    }
    if (best !== null) result.push(accessTo(best.index, best.duct));
  }
  return result;
}

export const createDuctNetwork: CreateDuctNetwork = (input): DuctNetwork => {
  const ducts = [...input].sort(
    (a, b) =>
      a.box.minY - b.box.minY ||
      a.box.minX - b.box.minX ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  /** State index per duct and axis position. */
  const states = ducts.map(() => new Map<Coord, number>());
  let stateCount = 0;
  const stateOf = (duct: number, at: Coord): number => {
    const known = states[duct]?.get(at);
    if (known !== undefined) return known;
    states[duct]?.set(at, stateCount);
    return stateCount++;
  };
  const transitions: Transition[][] = ducts.map((a, i) =>
    ducts.flatMap((b, j) => {
      if (i === j || !touchesOrOverlaps(a.box, b.box)) return [];
      const [exit, entry] = transitionAt(a, b);
      const length = manhattanDistance(axisPoint(a, exit), axisPoint(b, entry));
      return [{ exit, target: j, entry, length, state: stateOf(j, entry) }];
    }),
  );
  const transitionStates = stateCount;

  /** The label after walking along its duct to `to`. */
  const walk = (label: Label, to: Coord): Rank => {
    const duct = ducts[label.duct];
    if (duct === undefined || to === label.at) return label;
    return {
      length: label.length + Math.abs(to - label.at),
      count: label.count + 1,
      order: label.order + String.fromCharCode(label.duct),
      path: { segment: { ductId: duct.id, from: label.at, to }, before: label.path },
    };
  };

  /** Best label of every reachable state, grouped by duct. */
  const search = (starts: readonly Access[]): Label[][] => {
    const settled: Label[][] = ducts.map(() => []);
    const best: (Label | undefined)[] = [];
    const done: boolean[] = [];
    const queue = new Queue();
    const offer = (label: Label): void => {
      const known = best[label.state];
      if (known !== undefined && compareRanks(known, label) <= 0) return;
      best[label.state] = label;
      queue.push(label);
    };
    // Start positions that are no transition entry get a state of their own.
    let ownStates = transitionStates;
    for (const start of starts) {
      offer({
        length: start.length,
        count: 0,
        order: '',
        path: null,
        duct: start.duct,
        at: start.at,
        state: states[start.duct]?.get(start.at) ?? ownStates++,
      });
    }
    for (let label = queue.pop(); label !== undefined; label = queue.pop()) {
      if (done[label.state] === true) continue;
      done[label.state] = true;
      settled[label.duct]?.push(label);
      for (const step of transitions[label.duct] ?? []) {
        if (done[step.state] === true) continue;
        const walked = walk(label, step.exit);
        const length = walked.length + step.length;
        const known = best[step.state];
        if (known !== undefined && known.length < length) continue;
        offer({
          length,
          count: walked.count,
          order: walked.order,
          path: walked.path,
          duct: step.target,
          at: step.entry,
          state: step.state,
        });
      }
    }
    return settled;
  };

  const trees = new Map<string, Label[][] | null>();
  const accesses = new Map<string, readonly Access[]>();
  const keyOf = ({ point, access }: DuctRouteEnd): string => `${point.x} ${point.y} ${access}`;
  const accessesFor = (end: DuctRouteEnd, key: string): readonly Access[] => {
    let result = accesses.get(key);
    if (result === undefined) {
      result = accessesOf(ducts, end);
      accesses.set(key, result);
    }
    return result;
  };

  return {
    route(from, to) {
      const fromKey = keyOf(from);
      let tree = trees.get(fromKey);
      if (tree === undefined) {
        const starts = accessesFor(from, fromKey);
        tree = starts.length === 0 ? null : search(starts);
        trees.set(fromKey, tree);
      }
      if (tree === null) return null;
      let best: Rank | null = null;
      for (const end of accessesFor(to, keyOf(to))) {
        for (const label of tree[end.duct] ?? []) {
          // Most labels lose on length or number of ducts; decide that before building the path.
          const length = label.length + Math.abs(end.at - label.at) + end.length;
          if (best !== null && length > best.length) continue;
          const count = end.at === label.at ? label.count : label.count + 1;
          if (best !== null && length === best.length && count > best.count) continue;
          const last = walk(label, end.at);
          const candidate: Rank = { length, count, order: last.order, path: last.path };
          if (best === null || compareRanks(candidate, best) < 0) best = candidate;
        }
      }
      if (best === null) return null;
      const segments: Segment[] = [];
      for (let path = best.path; path !== null; path = path.before) segments.push(path.segment);
      return { length: best.length, segments: segments.reverse() };
    },
  };
};
