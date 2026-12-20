import { describe, expect, it } from 'vitest';
import {
  crossSectionChoices,
  formatCrossSection,
  isWireColor,
  parseCrossSection,
} from './wireValues';

describe('wireValues', () => {
  it('Querschnitt mit Dezimalkomma im Deutschen', () => {
    expect(formatCrossSection(1500, 'de')).toBe('1,5 mm²');
    expect(formatCrossSection(1500, 'en')).toBe('1.5 mm²');
    expect(formatCrossSection(25_000, 'de')).toBe('25 mm²');
  });

  it('Eingabe in mm² wird gelesen; leer = null, unlesbar = undefined', () => {
    expect(parseCrossSection('1,5')).toBe(1500);
    expect(parseCrossSection('1.5 mm²')).toBe(1500);
    expect(parseCrossSection('2,5mm2')).toBe(2500);
    expect(parseCrossSection('  ')).toBeNull();
    expect(parseCrossSection('abc')).toBeUndefined();
    expect(parseCrossSection('0')).toBeUndefined();
    expect(parseCrossSection('-1')).toBeUndefined();
  });

  it('Auswahlliste enthält abweichende Werte sortiert; Aderfarben', () => {
    const list = crossSectionChoices(1234);
    expect(list).toContain(1234);
    expect([...list].sort((a, b) => a - b)).toEqual(list);
    expect(isWireColor('BK')).toBe(true);
    expect(isWireColor('GNYE')).toBe(true);
    expect(isWireColor('BKBK')).toBe(false);
    expect(isWireColor('xx')).toBe(false);
  });
});
