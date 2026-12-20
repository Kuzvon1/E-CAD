import { describe, expect, it } from 'vitest';
import type { CsvTable } from '@ecad/core';
import { CsvLimits } from '@ecad/core';
import { serializeCsv, validateCsvExportRequest } from '../src/index';
import { expectGoldenBytes } from './helpers';

const table: CsvTable = {
  header: ['Klemmenleiste', 'Pos.', 'Ziel', 'Querschnitt', 'Bemerkung'],
  rows: [
    ['-X1', '1', '-K1:13', '2,5 mm²', 'Größe ÄÖÜ äöü ß µ Ω'],
    ['-X1', '2', '=A1+S1-K1', '1,5', 'mit "Zitat"; und Semikolon'],
    ['-X1', '3', '-K1', '0,75', ' führendes Leerzeichen'],
    ['-X1', '4', '+M1-M1:U1', '', 'Zeile\r\numbruch'],
    ['-X1', '5', '@SUMME', '', '\tTab'],
    ['-X1', '6', 'a,b', '', ''],
  ],
};

const text = (b: Uint8Array): string => Buffer.from(b).toString('utf8');

function serialize(t: CsvTable, d: 'excelDe' | 'rfc4180'): Uint8Array {
  const r = serializeCsv(t, d);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

describe('serializeCsv', () => {
  it('excelDe: Golden-Bytes (BOM, ;, CRLF, Formelschutz, Quoting, UTF-8)', () => {
    const bytes = serialize(table, 'excelDe');
    expectGoldenBytes('csv-excelDe.csv', bytes);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const s = text(bytes.slice(3));
    const lines = s.split('\r\n');
    expect(lines[0]).toBe('Klemmenleiste;Pos.;Ziel;Querschnitt;Bemerkung');
    expect(lines[1]).toBe("'-X1;1;'-K1:13;2,5 mm²;Größe ÄÖÜ äöü ß µ Ω");
    expect(lines[2]).toBe('\'-X1;2;\'=A1+S1-K1;1,5;"mit ""Zitat""; und Semikolon"');
    expect(lines[3]).toBe('\'-X1;3;\'-K1;0,75;" führendes Leerzeichen"');
    expect(lines[6]).toBe("'-X1;5;'@SUMME;;'\tTab");
    expect(s.endsWith('\r\n')).toBe(true);
  });

  it('Formelschutz trifft nur den Zellanfang', () => {
    const bytes = serialize(
      { header: ['a'], rows: [['-X1'], ['+S1'], ['A=B'], ['\rX']] },
      'excelDe',
    );
    expect(text(bytes.slice(3))).toBe("a\r\n'-X1\r\n'+S1\r\nA=B\r\n\"'\rX\"\r\n");
  });

  it('rfc4180: Golden-Bytes (ohne BOM, Komma, kein Formelschutz)', () => {
    const bytes = serialize(table, 'rfc4180');
    expectGoldenBytes('csv-rfc4180.csv', bytes);
    expect(bytes[0]).toBe(0x4b); // „K“ von Klemmenleiste, kein BOM
    const lines = text(bytes).split('\r\n');
    expect(lines[2]).toBe('-X1,2,=A1+S1-K1,"1,5","mit ""Zitat""; und Semikolon"');
    expect(lines[7]).toBe('-X1,6,"a,b",,');
  });

  it('UTF-8: Umlaute, ², Surrogatpaare, ungepaarte Surrogate → U+FFFD', () => {
    const bytes = serialize({ header: ['x'], rows: [['ü²'], ['😀'], ['\ud800']] }, 'rfc4180');
    expect([...bytes]).toEqual([
      0x78, 13, 10, 0xc3, 0xbc, 0xc2, 0xb2, 13, 10, 0xf0, 0x9f, 0x98, 0x80, 13, 10, 0xef, 0xbf,
      0xbd, 13, 10,
    ]);
  });

  it('ungleiche Zeilenlänge → VALIDATION_FAILED mit Zeilennummer', () => {
    const r = serializeCsv({ header: ['a', 'b'], rows: [['1', '2'], ['3']] }, 'excelDe');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('VALIDATION_FAILED');
      expect(r.error.params).toMatchObject({ reason: 'rowLength', row: 2, cells: 1, columns: 2 });
    }
  });

  it('Grenzen: leerer Kopf, zu viele Spalten, zu lange Zelle, unbekannter Dialekt', () => {
    const reason = (r: ReturnType<typeof serializeCsv>): unknown =>
      r.ok ? null : r.error.params?.['reason'];
    expect(reason(serializeCsv({ header: [], rows: [] }, 'excelDe'))).toBe('emptyHeader');
    const many = Array.from({ length: CsvLimits.maxColumns + 1 }, () => 'x');
    expect(reason(serializeCsv({ header: many, rows: [] }, 'excelDe'))).toBe('tooManyColumns');
    const long = 'x'.repeat(CsvLimits.maxCellLength + 1);
    expect(reason(serializeCsv({ header: ['a'], rows: [[long]] }, 'excelDe'))).toBe('cellTooLong');
    expect(reason(serializeCsv({ header: ['a'], rows: [] }, 'xlsx' as 'excelDe'))).toBe(
      'unknownDialect',
    );
  });

  it('sehr lange Tabelle (100 000 Zeilen) schnell und korrekt', () => {
    const rows = Array.from({ length: 100_000 }, (_, i) => [
      '-X1',
      String(i + 1),
      `-K${i}:1`,
      '1,5',
    ]);
    const t0 = Date.now();
    const bytes = serialize({ header: ['a', 'b', 'c', 'd'], rows }, 'excelDe');
    expect(Date.now() - t0).toBeLessThan(3000);
    const s = text(bytes.slice(3));
    expect(s.split('\r\n')).toHaveLength(100_002);
    expect(s.endsWith("'-X1;100000;'-K99999:1;1,5\r\n")).toBe(true);
  });
});

describe('validateCsvExportRequest', () => {
  it('gültige Nutzlast → bereinigte Kopie, ungültiger Name → report', () => {
    const r = validateCsvExportRequest({
      table,
      dialect: 'excelDe',
      suggestedName: 'a/b',
      extra: 1,
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.suggestedName).toBe('report');
      expect(Object.keys(r.value)).toEqual(['table', 'dialect', 'suggestedName']);
    }
    const ok2 = validateCsvExportRequest({
      table,
      dialect: 'rfc4180',
      suggestedName: 'Klemmenplan',
    });
    expect(ok2.ok && ok2.value.suggestedName).toBe('Klemmenplan');
  });

  it.each([
    ['kein Objekt', null, 'notObject'],
    ['Tabelle fehlt', { dialect: 'excelDe', suggestedName: 'x' }, 'notObject'],
    [
      'Zelle keine Zeichenkette',
      { table: { header: ['a'], rows: [[1]] }, dialect: 'excelDe', suggestedName: 'x' },
      'notString',
    ],
    [
      'Zeilenlänge',
      { table: { header: ['a'], rows: [['1', '2']] }, dialect: 'excelDe', suggestedName: 'x' },
      'rowLength',
    ],
    [
      'Dialekt',
      { table: { header: ['a'], rows: [] }, dialect: 'excel', suggestedName: 'x' },
      'invalidValue',
    ],
    ['Name fehlt', { table: { header: ['a'], rows: [] }, dialect: 'excelDe' }, 'notString'],
  ])('%s → VALIDATION_FAILED', (_name, payload, reason) => {
    const r = validateCsvExportRequest(payload);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('VALIDATION_FAILED');
      expect(r.error.params?.['reason']).toBe(reason);
      expect(r.error.detail).toBeTypeOf('string');
    }
  });
});
