import { describe, expect, it } from 'vitest';
import {
  comparePageKeys,
  formatDesignation,
  formatPageDesignation,
  normalizeStructureCode,
  pageSortKey,
  parseDesignation,
  parsePageDesignation,
  validateStructureCode,
} from '../../src/rules/index';
import type { DesignationAspect } from '../../src/rules/index';
import type { DesignationStyle } from '../../src/contracts/document';
import fixtures from './fixtures/designations.json';

describe('validateStructureCode (Fixtures)', () => {
  for (const c of fixtures.codes) {
    it(`${JSON.stringify(c.code)} (${c.aspect})`, () => {
      const r = validateStructureCode(c.code, c.aspect as DesignationAspect);
      expect(r.ok).toBe(c.valid);
      if (r.ok) {
        expect(r.hint?.reason).toBe((c as { hint?: string }).hint);
      } else {
        expect(r.reason).toBe(c.reason);
        expect(r.messageKey).toBe(`rules.structure.${c.reason}`);
        expect(r.suggestion).toBe((c as { suggestion?: string }).suggestion);
      }
    });
  }

  it('hat mindestens 30 Fixture-Fälle für Kennzeichen', () => {
    expect(
      fixtures.codes.length + fixtures.designations.length + fixtures.pages.length,
    ).toBeGreaterThanOrEqual(30);
  });

  it('normalizeStructureCode schreibt Umlaute um', () => {
    expect(normalizeStructureCode(' süß ')).toBe('SUESS');
  });
});

describe('parseDesignation / formatDesignation (Fixtures)', () => {
  for (const d of fixtures.designations) {
    it(`${d.style}: ${JSON.stringify(d.text)}`, () => {
      const r = parseDesignation(d.text, d.style as DesignationStyle);
      expect(r.ok).toBe(d.valid);
      if (r.ok) {
        // Parse∘Format = Identität
        expect(formatDesignation(r.nodes, d.style as DesignationStyle)).toBe(d.text);
      } else {
        expect(r.reason).toBe(d.reason);
        expect(r.messageKey).toBe(`rules.structure.${d.reason}`);
      }
    });
  }

  it('Format∘Parse = Identität auch in der Gegenrichtung', () => {
    const nodes = [
      { aspect: 'function', code: 'A1' },
      { aspect: 'function', code: 'M2' },
      { aspect: 'location', code: 'S1' },
      { aspect: 'function', code: 'K3' },
    ] as const;
    for (const style of ['repeatPrefix', 'dotSeparated'] as const) {
      const text = formatDesignation(nodes, style);
      expect(parseDesignation(text, style)).toEqual({ ok: true, nodes });
    }
  });

  it('meldet die Fehlerposition', () => {
    const r = parseDesignation('=A1=a2', 'repeatPrefix');
    expect(r).toMatchObject({ ok: false, reason: 'lowercase', position: 4 });
  });
});

describe('Seitenkennzeichnung', () => {
  for (const p of fixtures.pages) {
    it(`${p.style}: ${JSON.stringify(p.text)}`, () => {
      const r = parsePageDesignation(p.text, p.style as DesignationStyle);
      expect(r.ok).toBe(p.valid);
      if (r.ok) {
        expect(r.functionChain).toEqual(p.functionChain);
        expect(r.locationChain).toEqual(p.locationChain);
        expect(r.pageNumber).toBe(p.pageNumber);
        expect(
          formatPageDesignation(
            r.functionChain,
            r.locationChain,
            r.pageNumber,
            p.style as DesignationStyle,
          ),
        ).toBe(p.text);
      } else {
        expect(r.reason).toBe(p.reason);
      }
    });
  }

  it('formatiert das Beispiel aus der Planung', () => {
    expect(formatPageDesignation(['A1', 'M2'], ['S1'], 3, 'repeatPrefix')).toBe('=A1=M2+S1/3');
    expect(formatPageDesignation(['A1', 'M2'], ['S1'], 3, 'dotSeparated')).toBe('=A1.M2+S1/3');
  });

  it('Sortierschlüssel: natürliche Reihenfolge, Funktion vor Ort vor Nummer', () => {
    const rows: [string[], string[], number][] = [
      [['A10'], [], 1],
      [['A2'], ['S1'], 10],
      [['A2'], ['S1'], 2],
      [['A2'], [], 5],
      [['A2', 'M1'], [], 1],
      [[], [], 1],
      [['A2'], ['S2'], 1],
    ];
    const sorted = rows
      .map((r) => ({ r, k: pageSortKey(...r) }))
      .sort((a, b) => comparePageKeys(a.k, b.k))
      .map((x) => formatPageDesignation(x.r[0], x.r[1], x.r[2], 'repeatPrefix'));
    expect(sorted).toEqual([
      '/1',
      '=A2/5',
      '=A2+S1/2',
      '=A2+S1/10',
      '=A2+S2/1',
      '=A2=M1/1',
      '=A10/1',
    ]);
  });
});
