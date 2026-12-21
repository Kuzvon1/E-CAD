import { describe, expect, it } from 'vitest';
import type { TabularWorkbook } from '@ecad/core';
import { TabularImportLimits } from '@ecad/core';
import { parseCsvFile } from '../src/index';

const utf8 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'utf8'));
const latin = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'latin1'));

function parse(bytes: Uint8Array, separator?: ';' | ',' | '\t' | 'auto'): TabularWorkbook {
  const r = parseCsvFile(bytes, { sheetName: 'artikel', separator });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}
const grid = (w: TabularWorkbook): (string | null)[][] =>
  (w.sheets[0]?.rows ?? []).map((row) => row.map((c) => (c === null ? null : c.value)));
const reason = (bytes: Uint8Array): string | undefined => {
  const r = parseCsvFile(bytes, { sheetName: 'x' });
  return r.ok ? undefined : String(r.error.params?.['reason']);
};

describe('parseCsvFile', () => {
  it('Excel-de: Semikolon, Windows-1252 (² ä ü ß €) mit Warnung', () => {
    const w = parse(latin('Typ;Größe;Preis\r\nKlemme 2,5 mm²;ä ü ß;12,50 \x80\r\n'));
    expect(grid(w)).toEqual([
      ['Typ', 'Größe', 'Preis'],
      ['Klemme 2,5 mm²', 'ä ü ß', '12,50 €'],
    ]);
    expect(w.warnings).toEqual([{ code: 'decodedAsWindows1252', params: {} }]);
    expect(w.sheets[0]?.name).toBe('artikel');
    expect(w.sheets[0]?.columnCount).toBe(3);
    expect(w.format).toBe('csv');
  });

  it('UTF-8 mit BOM: BOM entfernt, keine Warnung', () => {
    const body = utf8('Bestellnummer;Typ\r\n4711;Schütz\r\n');
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...body]);
    const w = parse(bytes);
    expect(grid(w)).toEqual([
      ['Bestellnummer', 'Typ'],
      ['4711', 'Schütz'],
    ]);
    expect(w.warnings).toEqual([]);
  });

  it('UTF-8 ohne BOM', () => {
    const w = parse(utf8('a;b\nÄ;€\n'));
    expect(grid(w)).toEqual([
      ['a', 'b'],
      ['Ä', '€'],
    ]);
    expect(w.warnings).toEqual([]);
  });

  it('Trennzeichen automatisch: Komma, Tabulator, Gleichstand → Semikolon', () => {
    expect(grid(parse(utf8('a,b,c\n1,2,3\n')))).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
    expect(grid(parse(utf8('a\tb\tc\n1\t2\t3\n')))).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
    expect(grid(parse(utf8('a;b,c\n')))).toEqual([['a', 'b,c']]);
    expect(grid(parse(utf8('einspaltig\nzwei\n')))).toEqual([['einspaltig'], ['zwei']]);
  });

  it('Trennzeichen in Anführungszeichen zählt nicht zur Erkennung; explizites Trennzeichen gewinnt', () => {
    const text = '"a,b,c,d";x\n"1,2,3";y\n';
    expect(grid(parse(utf8(text)))).toEqual([
      ['a,b,c,d', 'x'],
      ['1,2,3', 'y'],
    ]);
    expect(grid(parse(utf8('a;b;c\n'), ','))).toEqual([['a;b;c']]);
  });

  it('RFC 4180: Zeilenumbruch und "" in Anführungszeichen, CR, LF, CRLF', () => {
    const w = parse(utf8('a;b\r\n"zeile1\r\nzeile2";"sie sagt ""hi"""\rx;y\nz;'));
    expect(grid(w)).toEqual([['a', 'b'], ['zeile1\r\nzeile2', 'sie sagt "hi"'], ['x', 'y'], ['z']]);
  });

  it('leere Felder sind null, leere Zeilen bleiben erhalten, Zeilennummern stimmen', () => {
    const w = parse(utf8('a;;c\n\n;;\nd;e;f\n'));
    expect(w.sheets[0]?.rows).toEqual([
      [{ kind: 'text', value: 'a' }, null, { kind: 'text', value: 'c' }],
      [],
      [],
      [
        { kind: 'text', value: 'd' },
        { kind: 'text', value: 'e' },
        { kind: 'text', value: 'f' },
      ],
    ]);
  });

  it('Datei ohne abschließenden Zeilenumbruch und leere Datei', () => {
    expect(grid(parse(utf8('a;b')))).toEqual([['a', 'b']]);
    expect(parse(utf8('')).sheets[0]?.rows).toEqual([]);
  });

  it('Anführungszeichen mitten im Feld sind Text; Rest nach schließendem Anführungszeichen wird angehängt', () => {
    expect(grid(parse(utf8('5" Rohr;"abc"def;x\n')))).toEqual([['5" Rohr', 'abcdef', 'x']]);
  });

  it('Fehler: UTF-16, NUL-Bytes, offenes Anführungszeichen', () => {
    expect(reason(new Uint8Array([0xff, 0xfe, 0x61, 0x00]))).toBe('utf16');
    expect(reason(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]))).toBe('binaryContent');
    expect(reason(utf8('a;"offen\nb;c\n'))).toBe('unterminatedQuote');
  });

  it('Grenzen: zu große Datei, zu viele Spalten, zu viele Zeilen', () => {
    expect(reason(new Uint8Array(TabularImportLimits.maxFileBytes + 1).fill(0x41))).toBe(
      'fileTooLarge',
    );
    const cols = Array.from({ length: TabularImportLimits.maxColumns + 1 }, (_, i) => `c${i}`);
    expect(reason(utf8(cols.join(';')))).toBe('tooManyColumns');
    expect(reason(utf8('x\n'.repeat(TabularImportLimits.maxRows + 1)))).toBe('tooManyRows');
    expect(grid(parse(utf8('x\n'.repeat(TabularImportLimits.maxRows)))).length).toBe(
      TabularImportLimits.maxRows,
    );
  });

  it('zu lange Zellen werden gekürzt (Warnung), auch in Anführungszeichen', () => {
    const long = 'x'.repeat(TabularImportLimits.maxCellLength + 50);
    const w = parse(utf8(`${long};"${long}";kurz\n`));
    const row = grid(w)[0] as string[];
    expect(row[0]?.length).toBe(TabularImportLimits.maxCellLength);
    expect(row[1]?.length).toBe(TabularImportLimits.maxCellLength);
    expect(row[2]).toBe('kurz');
    expect(w.warnings).toEqual([{ code: 'cellTruncated', params: { sheet: 'artikel', count: 2 } }]);
  });

  it('Zufallsbytes werfen nie', () => {
    let seed = 12345;
    const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
    for (let i = 0; i < 200; i++) {
      const b = new Uint8Array(rnd() % 400).map(() => rnd() & 0xff);
      expect(() => parseCsvFile(b, { sheetName: 'z' })).not.toThrow();
    }
  });
});
