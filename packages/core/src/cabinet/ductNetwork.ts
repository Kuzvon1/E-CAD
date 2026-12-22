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
 * The graph node is "entered a duct at this axis position". Leaving a node walks along the axis to a
 * transition and jumps to the other duct, or walks to the access point of an end duct. Ties: fewer ducts,
 * then the smaller sequence of duct numbers (ducts sorted by top, left, id).
 */

interface Transition {
  readonly exit: Coord;
  readonly target: number;
  readonly entry: Coord;
  readonly length: Coord;
}

interface Access {
  readonly duct: number;
  readonly at: Coord;
  readonly length: Coord;
}

type Segment = DuctRoute['segments'][number];

interface Label {
  readonly length: Coord;
  /** Duct numbers of the segments, in path order. */
  readonly order: readonly number[];
  readonly segments: readonly Segment[];
  readonly duct: number;
  readonly at: Coord;
  /** The path is finished: access length to the destination is included. */
  readonly done: boolean;
}

function compareLabels(a: Label, b: Label): number {
  if (a.length !== b.length) return a.length - b.length;
  if (a.order.length !== b.order.length) return a.order.length - b.order.length;
  for (let i = 0; i < a.order.length; i += 1) {
    const diff = (a.order[i] ?? 0) - (b.order[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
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
      if (above === undefined || compareLabels(above, item) <= 0) break;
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
      if (right !== undefined && compareLabels(right, next) < 0) {
        next = right;
        child += 1;
      }
      if (compareLabels(last, next) <= 0) break;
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

function extend(label: Label, ducts: readonly DuctGeometry[], to: Coord): Omit<Label, 'done'> {
  const duct = ducts[label.duct];
  if (duct === undefined || to === label.at) return { ...label, at: to };
  return {
    length: label.length + Math.abs(to - label.at),
    order: [...label.order, label.duct],
    segments: [...label.segments, { ductId: duct.id, from: label.at, to }],
    duct: label.duct,
    at: to,
  };
}

export const createDuctNetwork: CreateDuctNetwork = (input): DuctNetwork => {
  const ducts = [...input].sort(
    (a, b) =>
      a.box.minY - b.box.minY ||
      a.box.minX - b.box.minX ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const transitions: Transition[][] = ducts.map((a, i) =>
    ducts.flatMap((b, j) => {
      if (i === j || !touchesOrOverlaps(a.box, b.box)) return [];
      const [exit, entry] = transitionAt(a, b);
      const length = manhattanDistance(axisPoint(a, exit), axisPoint(b, entry));
      return [{ exit, target: j, entry, length }];
    }),
  );

  return {
    route(from, to) {
      const starts = accessesOf(ducts, from);
      const ends = accessesOf(ducts, to);
      if (starts.length === 0 || ends.length === 0) return null;
      const queue = new Queue();
      for (const start of starts) {
        queue.push({
          length: start.length,
          order: [],
          segments: [],
          duct: start.duct,
          at: start.at,
          done: false,
        });
      }
      const visited = new Set<string>();
      for (let label = queue.pop(); label !== undefined; label = queue.pop()) {
        if (label.done) return { length: label.length, segments: label.segments };
        const key = `${label.duct}:${label.at}`;
        if (visited.has(key)) continue;
        visited.add(key);
        for (const end of ends) {
          if (end.duct !== label.duct) continue;
          const last = extend(label, ducts, end.at);
          queue.push({ ...last, length: last.length + end.length, done: true });
        }
        for (const step of transitions[label.duct] ?? []) {
          const walked = extend(label, ducts, step.exit);
          queue.push({
            ...walked,
            length: walked.length + step.length,
            duct: step.target,
            at: step.entry,
            done: false,
          });
        }
      }
      return null;
    },
  };
};
