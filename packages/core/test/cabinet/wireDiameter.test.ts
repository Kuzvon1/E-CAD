import { describe, expect, it } from 'vitest';
import { wireOuterDiameter } from '../../src/cabinet';
import { DefaultCabinetSettings } from '../../src/contracts/cabinet';

const table = DefaultCabinetSettings.wireDiameters;

describe('wire outer diameter', () => {
  it.each([
    ['0.75 mm²', 750, 250],
    ['0.8 mm² (next entry, 1 mm²)', 800, 270],
    ['below the table', 100, 160],
    ['2.5 mm²', 2_500, 380],
    ['35 mm²', 35_000, 1_100],
    ['50 mm² (unknown)', 50_000, null],
    ['no cross section', null, null],
  ])('%s', (_name, crossSection, expected) => {
    expect(wireOuterDiameter(crossSection, table)).toBe(expected);
    expect(wireOuterDiameter(crossSection, [...table].reverse())).toBe(expected);
  });

  it('empty table', () => {
    expect(wireOuterDiameter(750, [])).toBeNull();
  });
});
