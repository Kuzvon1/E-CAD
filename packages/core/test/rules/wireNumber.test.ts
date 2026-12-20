import { describe, expect, it } from 'vitest';
import { DefaultWireSettings, WireLimits } from '../../src/contracts/wiring';
import type { WireNumberingSettings, WireNumberTokenValues } from '../../src/contracts/wiring';
import {
  WireNumberTemplateErrorKeys,
  WireNumberTemplateErrorReasons,
  formatWireCounter,
  formatWireNumber,
  validateWireNumberTemplate,
  wireNumberGroupKey,
} from '../../src/index';

const settings = (template: string, counterDigits = 0): WireNumberingSettings => ({
  ...DefaultWireSettings.numbering,
  template,
  counterDigits,
});

const values = (over: Partial<WireNumberTokenValues> = {}): WireNumberTokenValues => ({
  counter: 7,
  pageNumber: '3',
  page: '=A1+S1/3',
  column: '4',
  row: 'B',
  potential: 'L1',
  ...over,
});

describe('validateWireNumberTemplate', () => {
  const valid = [
    '{counter}',
    '{pageNumber}.{counter}',
    '{pageNumber}.{column}.{counter}',
    'W{counter}',
    '{counter}a',
    '{page}-{row}{column}-{counter}',
    '{potential}/{counter}',
    '{pageNumber}{pageNumber}{counter}',
    'Ä-{counter}',
    'x'.repeat(31) + '{counter}',
    '{counter}' + 'y'.repeat(31),
    '{page}{row}{column}{potential}{pageNumber}' + 'z'.repeat(10) + '{counter}',
  ];
  for (const t of valid) {
    it(`gültig: ${JSON.stringify(t)}`, () => {
      expect(validateWireNumberTemplate(t)).toEqual({ ok: true, value: undefined });
    });
  }

  const invalid: readonly [string, string, number, string?][] = [
    ['', 'empty', 0],
    ['{counter}' + 'y'.repeat(56), 'tooLong', 64],
    ['{counter}\n', 'invalidChar', 9],
    ['a\t{counter}', 'invalidChar', 1],
    ['{counter', 'unclosedBrace', 0],
    ['{page{counter}', 'unclosedBrace', 0],
    ['{counter}}', 'unmatchedBrace', 9],
    ['}{counter}', 'unmatchedBrace', 0],
    ['{Counter}', 'unknownToken', 0, 'Counter'],
    ['{counter}{}', 'unknownToken', 9, ''],
    ['{pageNumber}.{nr}', 'unknownToken', 13, 'nr'],
    ['{ counter }', 'unknownToken', 0, ' counter '],
    ['{pageNumber}', 'missingCounter', 0],
    ['W', 'missingCounter', 0],
    ['{counter}.{counter}', 'duplicateCounter', 10],
    ['x'.repeat(32) + '{counter}', 'resultTooLong', 0],
  ];
  for (const [t, reason, position, token] of invalid) {
    it(`ungültig (${reason}): ${JSON.stringify(t)}`, () => {
      const r = validateWireNumberTemplate(t);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('VALIDATION_FAILED');
      expect(r.error.messageKey).toBe(`rules.wireNumber.${reason}`);
      expect(r.error.params?.['reason']).toBe(reason);
      expect(r.error.params?.['position']).toBe(position);
      if (token !== undefined) expect(r.error.params?.['token']).toBe(token);
    });
  }

  it('hat mindestens 20 Fälle und deckt alle Gründe ab', () => {
    expect(valid.length + invalid.length).toBeGreaterThanOrEqual(20);
    expect(new Set(invalid.map((c) => c[1]))).toEqual(new Set(WireNumberTemplateErrorReasons));
  });

  it('Schlüssel je Grund folgen rules.wireNumber.<reason>', () => {
    for (const r of WireNumberTemplateErrorReasons) {
      expect(WireNumberTemplateErrorKeys[r]).toBe(`rules.wireNumber.${r}`);
    }
  });

  it('Standardvorlage ist gültig', () => {
    expect(validateWireNumberTemplate(DefaultWireSettings.numbering.template).ok).toBe(true);
  });
});

describe('formatWireNumber', () => {
  const cases: readonly [string, number, Partial<WireNumberTokenValues>, string][] = [
    ['{counter}', 0, {}, '7'],
    ['{counter}', 3, {}, '007'],
    ['{counter}', 3, { counter: 12345 }, '12345'],
    ['{counter}', 6, { counter: 0 }, '000000'],
    ['{pageNumber}.{counter}', 2, {}, '3.07'],
    ['{pageNumber}.{column}.{counter}', 0, {}, '3.4.7'],
    ['{page}:{counter}', 0, {}, '=A1+S1/3:7'],
    ['{row}{column}-{counter}', 0, {}, 'B4-7'],
    ['{potential}.{counter}', 0, { potential: '' }, '.7'],
    ['W{counter}X', 0, { counter: 1 }, 'W1X'],
  ];
  for (const [t, digits, v, expected] of cases) {
    it(`${t} (${digits} Stellen) → ${expected}`, () => {
      expect(formatWireNumber(settings(t, digits), values(v))).toBe(expected);
    });
  }

  it('Ergebnis gültiger Vorlagen mit kurzen Werten erfüllt numberPattern', () => {
    const re = new RegExp(WireLimits.numberPattern);
    expect(re.test(formatWireNumber(settings('{pageNumber}.{counter}', 3), values()))).toBe(true);
  });

  it('ist rein (gleiche Eingabe → gleiche Ausgabe)', () => {
    const s = settings('{pageNumber}.{counter}', 2);
    expect(formatWireNumber(s, values())).toBe(formatWireNumber(s, values()));
  });

  it('formatWireCounter begrenzt Stellen und schneidet negative Werte ab', () => {
    expect(formatWireCounter(5, 9)).toBe('000005');
    expect(formatWireCounter(-3, 2)).toBe('00');
    expect(formatWireCounter(4.9, 0)).toBe('4');
  });
});

describe('wireNumberGroupKey', () => {
  const omit = (v: WireNumberTokenValues): Omit<WireNumberTokenValues, 'counter'> => {
    const { counter: _c, ...rest } = v;
    return rest;
  };

  it('{pageNumber}.{counter}: gleich je Seite, verschieden zwischen Seiten', () => {
    const s = settings('{pageNumber}.{counter}');
    const a = wireNumberGroupKey(s, omit(values({ column: '1', row: 'A', potential: '' })));
    const b = wireNumberGroupKey(s, omit(values({ column: '8', row: 'F', potential: 'N' })));
    const c = wireNumberGroupKey(s, omit(values({ pageNumber: '4' })));
    expect(a).toBe('3.{counter}');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('{counter}: eine Gruppe für das ganze Projekt', () => {
    const s = settings('{counter}');
    expect(wireNumberGroupKey(s, omit(values()))).toBe('{counter}');
    expect(wireNumberGroupKey(s, omit(values({ pageNumber: '9' })))).toBe('{counter}');
  });

  it('{pageNumber}.{column}.{counter}: je Seite und Spalte', () => {
    const s = settings('{pageNumber}.{column}.{counter}');
    expect(wireNumberGroupKey(s, omit(values()))).toBe('3.4.{counter}');
    expect(wireNumberGroupKey(s, omit(values({ column: '5' })))).toBe('3.5.{counter}');
  });

  it('Mindeststellen ändern den Gruppenschlüssel nicht', () => {
    expect(wireNumberGroupKey(settings('{pageNumber}.{counter}', 4), omit(values()))).toBe(
      '3.{counter}',
    );
  });
});
