import { describe, expect, it } from 'vitest';
import {
  boxAt,
  expandBox,
  findRailGap,
  intersectionArea,
  linearPartAxis,
  linearPartBox,
  manhattanDistance,
  overlapsBeyond,
  protrusion,
  railSpace,
  rotatedClearance,
  rotatedSize,
  touchesOrOverlaps,
} from '../../src/cabinet';

const interval = (start: number, end: number) => ({ start, end });

describe('rectangles', () => {
  it('rails and ducts lie along their orientation', () => {
    expect(linearPartBox('horizontal', { x: 6000, y: 10250 }, 42000, 3500)).toEqual({
      minX: 6000,
      minY: 10250,
      maxX: 48000,
      maxY: 13750,
    });
    const vertical = linearPartBox('vertical', { x: 0, y: 0 }, 70000, 4000);
    expect(vertical).toEqual({ minX: 0, minY: 0, maxX: 4000, maxY: 70000 });
    expect(linearPartAxis('vertical', vertical)).toBe(2000);
    expect(linearPartAxis('horizontal', boxAt({ x: 0, y: 10250 }, 100, 3500))).toBe(12000);
  });

  it.each([
    ['touching', 1000, false],
    ['10 (within tolerance)', 990, false],
    ['11 (beyond tolerance)', 989, true],
  ])('overlap: %s', (_name, x, expected) => {
    const a = boxAt({ x: 0, y: 0 }, 1000, 1000);
    const b = boxAt({ x, y: 0 }, 1000, 1000);
    expect(overlapsBeyond(a, b, 10)).toBe(expected);
    expect(touchesOrOverlaps(a, b)).toBe(true);
  });

  it('overlap needs both axes beyond the tolerance', () => {
    const a = boxAt({ x: 0, y: 0 }, 1000, 1000);
    expect(overlapsBeyond(a, boxAt({ x: 500, y: 990 }, 1000, 1000), 10)).toBe(false);
    expect(intersectionArea(a, boxAt({ x: 500, y: 990 }, 1000, 1000))).toEqual({
      minX: 500,
      minY: 990,
      maxX: 1000,
      maxY: 1000,
    });
    expect(intersectionArea(a, boxAt({ x: 1000, y: 0 }, 10, 10))).toBeNull();
  });

  it('turns size and clearances with the part', () => {
    expect(rotatedSize(4500, 8000, 0)).toEqual({ width: 4500, height: 8000 });
    expect(rotatedSize(4500, 8000, 90_000)).toEqual({ width: 8000, height: 4500 });
    expect(rotatedSize(4500, 8000, 180_000)).toEqual({ width: 4500, height: 8000 });
    expect(rotatedSize(4500, 8000, 270_000)).toEqual({ width: 8000, height: 4500 });
    const c = { top: 1, right: 2, bottom: 3, left: 4 };
    expect(rotatedClearance(c, 0)).toEqual(c);
    expect(rotatedClearance(c, 90_000)).toEqual({ top: 4, right: 1, bottom: 2, left: 3 });
    expect(rotatedClearance(c, 180_000)).toEqual({ top: 3, right: 4, bottom: 1, left: 2 });
    expect(rotatedClearance(c, 270_000)).toEqual({ top: 2, right: 3, bottom: 4, left: 1 });
  });

  it('expands, measures protrusion and distance', () => {
    const box = boxAt({ x: 46000, y: 100 }, 4500, 200);
    expect(expandBox(box, { top: 10, right: 20, bottom: 30, left: 40 })).toEqual({
      minX: 45960,
      minY: 90,
      maxX: 50520,
      maxY: 330,
    });
    expect(protrusion(boxAt({ x: 0, y: 0 }, 50000, 70000), box)).toEqual({
      top: 0,
      right: 500,
      bottom: 0,
      left: 0,
    });
    expect(manhattanDistance({ x: 1, y: 2 }, { x: -3, y: 10 })).toBe(12);
  });
});

describe('rail space', () => {
  it('empty rail', () => {
    expect(railSpace(42000, [])).toEqual({ usedLength: 0, freeLength: 42000, largestGap: 42000 });
  });

  it('parts with gaps (TS2 of the example)', () => {
    const parts = [
      interval(23800, 28300),
      interval(0, 5400),
      interval(6400, 11800),
      interval(12800, 17300),
      interval(18300, 22800),
    ];
    expect(railSpace(42000, parts)).toEqual({
      usedLength: 24300,
      freeLength: 17700,
      largestGap: 13700,
    });
  });

  it('counts overlaps once and clips at the rail ends', () => {
    const parts = [interval(-100, 200), interval(100, 300), interval(900, 1500)];
    expect(railSpace(1000, parts)).toEqual({ usedLength: 400, freeLength: 600, largestGap: 600 });
    expect(railSpace(1000, [interval(2000, 2100)]).usedLength).toBe(0);
    expect(railSpace(1000, [interval(0, 5000)])).toEqual({
      usedLength: 1000,
      freeLength: 0,
      largestGap: 0,
    });
  });

  it('finds the first gap that fits', () => {
    const occupied = [interval(1000, 2000), interval(2500, 3000)];
    expect(findRailGap(5000, occupied, 1000)).toBe(0);
    expect(findRailGap(5000, occupied, 1001)).toBe(3000);
    expect(findRailGap(5000, occupied, 2000)).toBe(3000);
    expect(findRailGap(5000, occupied, 2001)).toBeNull();
    expect(findRailGap(5000, [interval(0, 2000)], 500)).toBe(2000);
  });
});
