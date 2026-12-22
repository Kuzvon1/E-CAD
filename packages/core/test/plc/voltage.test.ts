import { describe, expect, it } from 'vitest';
import { parseNominalVoltage } from '../../src/plc/voltage';

describe('parseNominalVoltage', () => {
  it.each([
    ['24 V DC', 24, 'DC'],
    ['24V DC', 24, 'DC'],
    ['24VDC', 24, 'DC'],
    [' 230 v ac ', 230, 'AC'],
    ['230 V AC', 230, 'AC'],
    ['400 V AC', 400, 'AC'],
    ['12,5 V DC', 12.5, 'DC'],
    ['1.5 V DC', 1.5, 'DC'],
  ])('%j', (text, volts, current) => {
    expect(parseNominalVoltage(text)).toEqual({ volts, current });
  });

  it.each([
    '',
    '0 V',
    '0 V DC',
    '24 V',
    '4–20 mA',
    '0–10 V',
    '0–10 V DC',
    '400/230 V AC',
    '24 V DC ±10 %',
    'AC 230 V',
    '-24 V DC',
    '24 mV DC',
  ])('%j → null', (text) => {
    expect(parseNominalVoltage(text)).toBeNull();
  });
});
