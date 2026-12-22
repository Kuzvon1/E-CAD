import type { CabinetClearance, CabinetOrientation } from '../contracts/cabinet';
import type { FindRailGap } from '../contracts/cabinetLayout';
import type { Box, Coord, Point } from '../contracts/geometry';
import type { SymbolRotation } from '../contracts/symbol';

/**
 * Pure rectangle and interval geometry of the cabinet layout (M8, ADR 0048). All values are integers in
 * 1/100 mm on a mounting surface (origin top left, y downwards). No document access.
 */

/** Occupied stretch on a rail, measured from the rail start. */
export interface RailInterval {
  readonly start: Coord;
  readonly end: Coord;
}

export interface RailSpace {
  readonly usedLength: Coord;
  readonly freeLength: Coord;
  readonly largestGap: Coord;
}

export function boxAt(position: Point, width: Coord, height: Coord): Box {
  return {
    minX: position.x,
    minY: position.y,
    maxX: position.x + width,
    maxY: position.y + height,
  };
}

/** Rectangle of a rail or duct: `length` runs along the orientation, `across` is perpendicular to it. */
export function linearPartBox(
  orientation: CabinetOrientation,
  position: Point,
  length: Coord,
  across: Coord,
): Box {
  return orientation === 'horizontal'
    ? boxAt(position, length, across)
    : boxAt(position, across, length);
}

/** Position of the centre line across the orientation (y for horizontal parts, x for vertical ones). */
export function linearPartAxis(orientation: CabinetOrientation, box: Box): Coord {
  return orientation === 'horizontal'
    ? Math.floor((box.minY + box.maxY) / 2)
    : Math.floor((box.minX + box.maxX) / 2);
}

function isQuarterTurn(rotation: SymbolRotation): boolean {
  return rotation === 90_000 || rotation === 270_000;
}

/** Width and height of a part after rotation. */
export function rotatedSize(
  width: Coord,
  height: Coord,
  rotation: SymbolRotation,
): { readonly width: Coord; readonly height: Coord } {
  return isQuarterTurn(rotation) ? { width: height, height: width } : { width, height };
}

/** Clearances turn with the part (clockwise on the y-down surface: top → right → bottom → left). */
export function rotatedClearance(
  clearance: CabinetClearance,
  rotation: SymbolRotation,
): CabinetClearance {
  const { top, right, bottom, left } = clearance;
  switch (rotation) {
    case 0:
      return { top, right, bottom, left };
    case 90_000:
      return { top: left, right: top, bottom: right, left: bottom };
    case 180_000:
      return { top: bottom, right: left, bottom: top, left: right };
    case 270_000:
      return { top: right, right: bottom, bottom: left, left: top };
  }
}

export function expandBox(box: Box, clearance: CabinetClearance): Box {
  return {
    minX: box.minX - clearance.left,
    minY: box.minY - clearance.top,
    maxX: box.maxX + clearance.right,
    maxY: box.maxY + clearance.bottom,
  };
}

/** Common rectangle of two boxes; `null` if they share no area (touching is not an intersection). */
export function intersectionArea(a: Box, b: Box): Box | null {
  const minX = Math.max(a.minX, b.minX);
  const minY = Math.max(a.minY, b.minY);
  const maxX = Math.min(a.maxX, b.maxX);
  const maxY = Math.min(a.maxY, b.maxY);
  return maxX > minX && maxY > minY ? { minX, minY, maxX, maxY } : null;
}

/** ADR 0048: overlapping means covering each other by MORE than the tolerance in both axes. */
export function overlapsBeyond(a: Box, b: Box, tolerance: Coord): boolean {
  const area = intersectionArea(a, b);
  return area !== null && area.maxX - area.minX > tolerance && area.maxY - area.minY > tolerance;
}

/** True if the boxes overlap or share an edge or corner. */
export function touchesOrOverlaps(a: Box, b: Box): boolean {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
}

/** How far `inner` sticks out of `outer` on each side (each ≥ 0). */
export function protrusion(outer: Box, inner: Box): CabinetClearance {
  return {
    top: Math.max(0, outer.minY - inner.minY),
    right: Math.max(0, inner.maxX - outer.maxX),
    bottom: Math.max(0, inner.maxY - outer.maxY),
    left: Math.max(0, outer.minX - inner.minX),
  };
}

export function manhattanDistance(a: Point, b: Point): Coord {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** Occupied intervals clipped to the rail, sorted and merged. */
function mergedIntervals(length: Coord, occupied: readonly RailInterval[]): RailInterval[] {
  const clipped = occupied
    .map(({ start, end }) => ({ start: Math.max(0, start), end: Math.min(length, end) }))
    .filter(({ start, end }) => end > start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: RailInterval[] = [];
  for (const next of clipped) {
    const last = merged.at(-1);
    if (last && next.start <= last.end) {
      merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, next.end) };
    } else {
      merged.push(next);
    }
  }
  return merged;
}

function gapsOf(length: Coord, occupied: readonly RailInterval[]): RailInterval[] {
  const gaps: RailInterval[] = [];
  let cursor = 0;
  for (const { start, end } of mergedIntervals(length, occupied)) {
    if (start > cursor) gaps.push({ start: cursor, end: start });
    cursor = end;
  }
  if (length > cursor) gaps.push({ start: cursor, end: length });
  return gaps;
}

/** Occupancy of a rail. Parts beyond the rail ends count only with their portion on the rail. */
export function railSpace(length: Coord, occupied: readonly RailInterval[]): RailSpace {
  const usedLength = mergedIntervals(length, occupied).reduce((sum, i) => sum + i.end - i.start, 0);
  return {
    usedLength,
    freeLength: Math.max(0, length - usedLength),
    largestGap: gapsOf(length, occupied).reduce((max, g) => Math.max(max, g.end - g.start), 0),
  };
}

export const findRailGap: FindRailGap = (railLength, occupied, length) =>
  gapsOf(railLength, occupied).find((g) => g.end - g.start >= length)?.start ?? null;
