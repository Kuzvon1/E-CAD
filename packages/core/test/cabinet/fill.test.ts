import { describe, expect, it } from 'vitest';
import { computeDuctFill, wireArea, type DuctOccupancy } from '../../src/cabinet';

const fill = (occupancies: DuctOccupancy[], limitPercent = 40) =>
  computeDuctFill({ ductId: 'd', faceWidth: 4000, depth: 6000, limitPercent, occupancies });
const wire = (wireKey: number, from: number, to: number, diameter: number | null = 250) => ({
  wireKey,
  from,
  to,
  diameter,
});

describe('duct fill', () => {
  it('rounds the circle area once per wire', () => {
    expect(wireArea(250)).toBe(49_087);
    expect(wireArea(380)).toBe(113_411);
  });

  it('empty duct', () => {
    expect(fill([])).toEqual({
      ductId: 'd',
      wireCount: 0,
      unknownDiameterCount: 0,
      maxArea: 0,
      fillPermille: 0,
      limitPercent: 40,
      exceeded: false,
    });
  });

  it('takes the fullest stretch; wires meeting at a point do not add up', () => {
    const result = fill([wire(1, 0, 100), wire(2, 200, 100), wire(3, 150, 300, 380)]);
    expect(result.wireCount).toBe(3);
    expect(result.maxArea).toBe(49_087 + 113_411);
  });

  it('ignores stretches of length zero', () => {
    expect(fill([wire(1, 50, 50)]).wireCount).toBe(0);
  });

  it('counts wires without diameter and leaves them out of the area', () => {
    const result = fill([wire(1, 0, 100), wire(2, 0, 100, null), wire(2, 200, 300, null)]);
    expect(result.wireCount).toBe(2);
    expect(result.unknownDiameterCount).toBe(1);
    expect(result.maxArea).toBe(49_087);
  });

  it('rounds permille half up and compares the limit exactly', () => {
    // Cross section 1000 × 1000: 2 wires of diameter 100 give 15.708 permille.
    const small = computeDuctFill({
      ductId: 'd',
      faceWidth: 1000,
      depth: 1000,
      limitPercent: 1,
      occupancies: [wire(1, 0, 10, 100), wire(2, 0, 10, 100)],
    });
    expect(small.fillPermille).toBe(16);
    expect(small.exceeded).toBe(true);
    // 7854 of 1 000 000 is 0.7854 %, below 1 %.
    expect(
      computeDuctFill({
        ductId: 'd',
        faceWidth: 1000,
        depth: 1000,
        limitPercent: 1,
        occupancies: [wire(1, 0, 10, 100)],
      }).exceeded,
    ).toBe(false);
  });
});
