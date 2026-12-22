import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { XlsxSheet } from '@ecad/core';
import { TabularImportLimits, XlsxWriteLimits } from '@ecad/core';
import { readXlsxFile } from '../src/index';
import { ZipArchive } from '../src/import/zip';
import { decodeXstring, encodeXstring } from '../src/import/xstring';
import { writeXlsx } from '../src/xlsx';
import { buildXlsx, inflateRaw } from './xlsxBuilder';

const deflate = (data: Uint8Array): Uint8Array => new Uint8Array(deflateRawSync(data));
const text = (value: string) => ({ kind: 'text' as const, value });
const num = (value: string) => ({ kind: 'number' as const, value });

function write(sheets: readonly XlsxSheet[], packer: typeof deflate | null = deflate): Uint8Array {
  const result = writeXlsx(sheets, packer);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

function read(bytes: Uint8Array) {
  const result = readXlsxFile(bytes, inflateRaw);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  expect(result.value.warnings).toEqual([]);
  return result.value.sheets;
}

/** Was der Leser liefern muss: Kopfzeile + Zeilen, leere Zellen `null`, hinten abgeschnitten. */
function expected(sheet: XlsxSheet) {
  return [sheet.columns.map((c) => text(c.header)), ...sheet.rows].map((row) => {
    const cells = row.map((c) => (c === null || c.value === '' ? null : c));
    while (cells.length > 0 && cells.at(-1) === null) cells.pop();
    return cells;
  });
}

/** Zeilen des Lesers ohne Auffüllung. */
function expectRoundtrip(sheets: readonly XlsxSheet[], packer: typeof deflate | null = deflate) {
  const got = read(write(sheets, packer));
  expect(got.map((s) => s.name)).toEqual(sheets.map((s) => s.name));
  got.forEach((sheet, i) => {
    const want = sheets[i];
    if (want === undefined) throw new Error('sheet');
    expect(sheet.rows).toEqual(expected(want));
  });
}

const tricky = [
  '=A1+S1-K1',
  "'=1+1",
  '+S1',
  '-K1',
  '@x',
  '0012',
  '  Rand  ',
  'Zeile 1\nZeile 2',
  'CR\r\nLF',
  'Tab\tx',
  '<a> & "b" \'c\'',
  '_x0041_',
  '_x005F_',
  '_x0041_x0042_',
  '_x0041\u0001',
  '_x0041\r',
  '__x000D__',
  '_X0041_',
  'Steuer\u0000\u0001\u001fzeichen',
  'halb \ud800 und \udc00',
  'Paar \ud83d\ude00 \ufffe \uffff',
  'Ω µ 中',
];

describe('writeXlsx (Abnahme 1)', () => {
  const sheets: XlsxSheet[] = [
    {
      name: "Tricks & 'Co' 1",
      columns: [
        { header: 'Text', width: 40, editable: true },
        { header: 'Zahl', width: 10 },
        { header: 'ID', width: 38, hidden: true },
      ],
      rows: [
        ...tricky.map((t, i) => [text(t), num(String(i)), text(`id-${i}`)]),
        [],
        [null, num('12.5'), null],
        [text(''), num('-1.2E-3')],
        [null, null, text('nur rechts')],
      ],
    },
    { name: 'Leer', columns: [{ header: 'A', width: 1 }], rows: [] },
  ];

  it('readXlsxFile(writeXlsx(x)) = x, gepackt und ungepackt', () => {
    expectRoundtrip(sheets);
    expectRoundtrip(sheets, null);
  });

  it('gleiche Eingabe ergibt gleiche Bytes', () => {
    expect(write(sheets)).toEqual(write(sheets));
    expect(write(sheets, null)).toEqual(write(sheets, null));
  });

  it('Text =A1+S1-K1 bleibt Text: keine Formel, Format „Text“', () => {
    const zip = new ZipArchive(write(sheets), inflateRaw);
    const xml = (name: string) => new TextDecoder().decode(zip.read(name) ?? new Uint8Array());
    const sheet = xml('xl/worksheets/sheet1.xml');
    expect(sheet).not.toContain('<f>');
    expect(sheet).toContain('<c r="A2" s="3" t="s">');
    expect(sheet).toContain('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft"');
    expect(sheet).toContain('<autoFilter ref="A1:C27"/>');
    expect(sheet).toContain('hidden="1"');
    expect(xml('xl/styles.xml')).toContain('<xf numFmtId="49" fontId="0" fillId="2"');
    expect(xml('xl/sharedStrings.xml')).toContain('_x005F_x0041_');
    expect(xml('xl/workbook.xml')).toContain("Tricks &amp; 'Co' 1");
  });

  it('Zufallstexte überstehen die _xHHHH_-Schreibweise', () => {
    const parts = ['_', 'x', '0', '0', '4', '1', '_x', '005F', '\r', '\u0001', '\ud800', 'ä'];
    let seed = 1;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 5000; i++) {
      const s = Array.from({ length: next(20) }, () => parts[next(parts.length)]).join('');
      expect(decodeXstring(encodeXstring(s))).toBe(s);
    }
  });

  it('volle Zelllänge aus lauter kodierten Zeichen bleibt ungekürzt', () => {
    const long = '\u0001'.repeat(XlsxWriteLimits.maxCellLength);
    expectRoundtrip([{ name: 'A', columns: [{ header: 'h', width: 9 }], rows: [[text(long)]] }]);
  });

  it('der Leser löst _xHHHH_ auch in Inline-Text und Formelergebnissen auf', () => {
    const bytes = buildXlsx([
      { name: 'A', inline: true, rows: [['a_x000D_b', { formula: 'x', value: '_x005F_x0041_' }]] },
    ]);
    expect(read(bytes)[0]?.rows[0]).toEqual([text('a\rb'), text('_x0041_')]);
  });

  it('sehr gut packbare Teile werden nicht als Zip-Bombe geschrieben', () => {
    const rows = Array.from({ length: 200 }, (_, i) => [text(`${i}${'a'.repeat(9000)}`)]);
    expectRoundtrip([{ name: 'A', columns: [{ header: 'h', width: 9 }], rows }]);
  });

  const column = { header: 'h', width: 10 };
  const one = (extra: Partial<XlsxSheet>): XlsxSheet => ({
    name: 'A',
    columns: [column],
    rows: [],
    ...extra,
  });
  it.each<[string, XlsxSheet[], string]>([
    ['kein Blatt', [], 'noSheets'],
    [
      'zu viele Blätter',
      Array.from({ length: 51 }, (_, i) => one({ name: `S${i}` })),
      'tooManySheets',
    ],
    ['leerer Name', [one({ name: '' })], 'invalidSheetName'],
    ['Name zu lang', [one({ name: 'a'.repeat(32) })], 'invalidSheetName'],
    ['verbotenes Zeichen', [one({ name: 'a/b' })], 'invalidSheetName'],
    ['doppelter Name', [one({}), one({ name: 'a' })], 'duplicateSheetName'],
    ['ohne Spalten', [one({ columns: [] })], 'tooManyColumns'],
    ['Zeile zu breit', [one({ rows: [[null, null]] })], 'tooManyColumns'],
    ['zu viele Zeilen', [one({ rows: Array.from({ length: 100_000 }, () => []) })], 'tooManyRows'],
    ['Breite 0', [one({ columns: [{ header: 'h', width: 0 }] })], 'invalidColumnWidth'],
    ['Zelle zu lang', [one({ rows: [[text('a'.repeat(10_001))]] })], 'cellTooLong'],
    ['keine Zahl', [one({ rows: [[num('1,5')]] })], 'invalidNumber'],
    ['Zahl unendlich', [one({ rows: [[num('1e999')]] })], 'invalidNumber'],
  ])('lehnt ab: %s', (_name, sheets, reason) => {
    const result = writeXlsx(sheets, null);
    expect(result.ok ? 'ok' : result.error.params?.['reason']).toBe(reason);
  });

  it('Kompressionsfehler wird zum Fehlerwert', () => {
    const result = writeXlsx([one({})], () => {
      throw new Error('boom');
    });
    expect(result.ok ? 'ok' : result.error.params?.['reason']).toBe('writeFailed');
  });

  it('Grenzen passen zum Leser', () => {
    expect(XlsxWriteLimits.maxCells).toBeLessThanOrEqual(TabularImportLimits.maxCells);
    expect(XlsxWriteLimits.maxCellLength).toBe(TabularImportLimits.maxCellLength);
  });
});
