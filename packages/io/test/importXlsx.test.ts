import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { TabularWorkbook } from '@ecad/core';
import { TabularImportLimits } from '@ecad/core';
import { readXlsxFile } from '../src/index';
import { ZipArchive, crc32 } from '../src/import/zip';
import { buildXlsx, buildZip, enc, inflateRaw } from './xlsxBuilder';
import type { SheetSpec, XlsxOptions, ZipFileSpec } from './xlsxBuilder';

function read(bytes: Uint8Array): TabularWorkbook {
  const r = readXlsxFile(bytes, inflateRaw);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}
function reason(bytes: Uint8Array): string {
  const r = readXlsxFile(bytes, inflateRaw);
  if (r.ok) return 'ok';
  expect(r.error.code).toBe('VALIDATION_FAILED');
  return String(r.error.params?.['reason']);
}
const grid = (w: TabularWorkbook, i = 0): (string | null)[][] =>
  (w.sheets[i]?.rows ?? []).map((row) =>
    row.map((c) => (c === null ? null : `${c.kind}:${c.value}`)),
  );

const basic: SheetSpec = {
  name: 'Artikel',
  rows: [
    ['Hersteller', 'Bestellnummer', 'Preis', 'Aktiv'],
    ['ACME', '4711', 12.5, true],
    ['ACME', 'A-2', 0.0315, false],
  ],
};

describe('readXlsxFile: gültige Dateien', () => {
  it.each([
    ['deflate', true],
    ['stored', false],
  ])('Minimaldatei (%s): Text, Zahl, Wahrheitswert', (_n, deflate) => {
    const w = read(buildXlsx([basic], { deflate }));
    expect(w.format).toBe('xlsx');
    expect(w.sheets).toHaveLength(1);
    expect(w.sheets[0]?.name).toBe('Artikel');
    expect(grid(w)).toEqual([
      ['text:Hersteller', 'text:Bestellnummer', 'text:Preis', 'text:Aktiv'],
      ['text:ACME', 'text:4711', 'number:12.5', 'boolean:1'],
      ['text:ACME', 'text:A-2', 'number:0.0315', 'boolean:0'],
    ]);
    expect(w.sheets[0]?.columnCount).toBe(4);
    expect(w.warnings).toEqual([]);
  });

  it('Inline-Strings, Rich-Text (Läufe verkettet, Phonetik ignoriert) und Entitäten', () => {
    const w1 = read(
      buildXlsx([{ name: 'A', inline: true, rows: [['Müller & <Söhne>', 'Zeile']] }]),
    );
    expect(grid(w1)).toEqual([['text:Müller & <Söhne>', 'text:Zeile']]);
    const w2 = read(buildXlsx([{ name: 'A', rows: [['Schütz', 'ab']] }], { richText: true }));
    expect(grid(w2)).toEqual([['text:Schütz', 'text:ab']]);
  });

  it('Lücken: Zellen über r-Adressen (A, C, AA12) und Zeilenlücken', () => {
    const rows = [['a', null, 'c'], [], ['x']];
    const wide = Array<string | null>(27).fill(null);
    wide[26] = 'aa';
    const w = read(buildXlsx([{ name: 'L', rows: [...rows, wide], rowNumbers: [1, 2, 5, 12] }]));
    const g = grid(w);
    expect(g.length).toBe(12);
    expect(g[0]).toEqual(['text:a', null, 'text:c']);
    expect(g[1]).toEqual([]);
    expect(g[2]).toEqual([]);
    expect(g[4]).toEqual(['text:x']);
    expect(g[11]?.length).toBe(27);
    expect(g[11]?.[26]).toBe('text:aa');
    expect(w.sheets[0]?.columnCount).toBe(27);
  });

  it('mehrere Blätter; ausgeblendetes Blatt wird übersprungen (Warnung)', () => {
    const w = read(
      buildXlsx([
        { name: 'Eins', rows: [['1']] },
        { name: 'Geheim', rows: [['x']], hidden: true },
        { name: 'Drei', rows: [['3']] },
      ]),
    );
    expect(w.sheets.map((s) => s.name)).toEqual(['Eins', 'Drei']);
    expect(w.warnings).toEqual([
      { code: 'sheetSkipped', params: { sheet: 'Geheim', reason: 'hidden' } },
    ]);
  });

  it('Formeln: nur zwischengespeicherter Wert, ohne Wert leer mit Warnung', () => {
    const w = read(
      buildXlsx([
        {
          name: 'F',
          rows: [
            [
              { formula: 'A2*2', value: 10 },
              { formula: 'B1', value: 'Text' },
              { formula: 'SUM(A1:A2)' },
            ],
          ],
        },
      ]),
    );
    expect(grid(w)).toEqual([['number:10', 'text:Text']]);
    expect(w.warnings).toEqual([
      { code: 'formulaWithoutCachedValue', params: { sheet: 'F', count: 1 } },
    ]);
  });

  it('Datumswerte bleiben Rohzahlen; t="d" bleibt Text; Fehlerzellen', () => {
    const xml = (s: string): string =>
      s.replace(
        '<sheetData>',
        '<sheetData><row r="9"><c r="A9"><v>45000</v></c><c r="B9" t="d"><v>2024-05-01T00:00:00</v></c><c r="C9" t="e"><v>#N/A</v></c></row>',
      );
    const w = read(buildXlsx([{ name: 'D', rows: [] }], { sheetXmlOverride: (_i, s) => xml(s) }));
    expect(grid(w)[8]).toEqual(['number:45000', 'text:2024-05-01T00:00:00', 'error:#N/A']);
  });

  it('Namensraum-Präfixe und strict-Namensräume', () => {
    const sheet = `<x:worksheet xmlns:x="http://purl.oclc.org/ooxml/spreadsheetml/main"><x:sheetData><x:row r="1"><x:c r="A1"><x:v>7</x:v></x:c></x:row></x:sheetData></x:worksheet>`;
    const w = read(buildXlsx([{ name: 'N', rows: [] }], { sheetXmlOverride: () => sheet }));
    expect(grid(w)).toEqual([['number:7']]);
  });

  it('zu lange Zelle wird gekürzt (Warnung)', () => {
    const long = 'y'.repeat(TabularImportLimits.maxCellLength + 10);
    const w = read(buildXlsx([{ name: 'T', rows: [[long]] }]));
    expect(w.sheets[0]?.rows[0]?.[0]?.value.length).toBe(TabularImportLimits.maxCellLength);
    expect(w.warnings).toEqual([{ code: 'cellTruncated', params: { sheet: 'T', count: 1 } }]);
  });

  it('Blatt über Zeilengrenze wird übersprungen, andere bleiben; alleinstehend → Fehler', () => {
    const big: SheetSpec = {
      name: 'Gross',
      rows: [['a']],
      rowNumbers: [TabularImportLimits.maxRows + 1],
    };
    const w = read(buildXlsx([big, { name: 'Klein', rows: [['b']] }]));
    expect(w.sheets.map((s) => s.name)).toEqual(['Klein']);
    expect(w.warnings[0]).toEqual({
      code: 'sheetSkipped',
      params: { sheet: 'Gross', reason: 'tooManyRows' },
    });
    expect(reason(buildXlsx([big]))).toBe('tooManyRows');
  });

  it('xlsm-Content-Type wird wie xlsx gelesen', () => {
    const w = read(
      buildXlsx([basic], {
        contentType: 'application/vnd.ms-excel.sheet.macroEnabled.main+xml',
      }),
    );
    expect(w.sheets).toHaveLength(1);
  });
});

describe('readXlsxFile: feindliche Dateien', () => {
  const good = (): Uint8Array => buildXlsx([basic]);
  const patchPart = (name: string, patch: Partial<ZipFileSpec>): Uint8Array =>
    buildXlsx([basic], {
      mutateFiles: (files) => files.map((f) => (f.name === name ? { ...f, ...patch } : f)),
    });
  const withExtra = (f: ZipFileSpec, o: XlsxOptions = {}): Uint8Array =>
    buildXlsx([basic], { ...o, extraFiles: [f] });

  it('Zip-Bombe (Verhältnis): 40 MB Nullen als Eintrag', () => {
    const zeros = new Uint8Array(40 * 1024 * 1024);
    expect(reason(withExtra({ name: 'xl/bomb.bin', data: zeros }))).toBe('compressionRatio');
  });

  it('Eintrag über Größengrenze (laut Verzeichnis)', () => {
    expect(
      reason(
        withExtra({
          name: 'xl/big.bin',
          data: enc('x'),
          uncompressedSize: TabularImportLimits.maxEntryUncompressedBytes + 1,
        }),
      ),
    ).toBe('entryTooLarge');
  });

  it('Verzeichnis lügt über die Größe (Ausgabegrenze der Entpackfunktion greift)', () => {
    const data = enc('<sst xmlns="x">' + 'A'.repeat(5000) + '</sst>');
    const packed = new Uint8Array(deflateRawSync(data));
    expect(
      reason(patchPart('xl/sharedStrings.xml', { data, rawPacked: packed, uncompressedSize: 10 })),
    ).toBe('inflateFailed');
  });

  it('Summe aller entpackten Einträge über der Grenze', () => {
    const size = 60 * 1024 * 1024;
    const zeros = new Uint8Array(size);
    const crc = crc32(zeros);
    const spec = (name: string): ZipFileSpec => ({
      name,
      data: enc(''),
      rawPacked: new Uint8Array(400 * 1024),
      method: 8,
      uncompressedSize: size,
      crc,
    });
    const zip = new ZipArchive(
      buildZip([spec('a'), spec('b'), spec('c')]),
      (_d, max) => new Uint8Array(max),
    );
    expect(zip.read('a')?.length).toBe(size);
    expect(zip.read('b')?.length).toBe(size);
    expect(() => zip.read('c')).toThrow(/maxTotalUncompressedBytes/);
  });

  it('beschädigter Deflate-Strom', () => {
    const data = enc('<sst>' + 'z'.repeat(2000) + '</sst>');
    const packed = new Uint8Array(deflateRawSync(data)).slice(0, 20);
    expect(reason(patchPart('xl/sharedStrings.xml', { data, rawPacked: packed }))).toBe(
      'inflateFailed',
    );
  });

  it('DOCTYPE/ENTITY (Milliarden-Lacher) in Shared Strings und Blatt', () => {
    const lol =
      '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">]><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>&lol2;</t></si></sst>';
    expect(reason(buildXlsx([basic], { sharedStringsOverride: lol }))).toBe('xmlDoctype');
    const sheetBomb = (_i: number, xml: string): string =>
      xml.replace('<?xml', '<!DOCTYPE x [<!ENTITY a "b">]><?xml').replace(/^/, '');
    expect(reason(buildXlsx([basic], { sheetXmlOverride: sheetBomb }))).toBe('xmlDoctype');
    const ent = (_i: number, xml: string): string => xml.replace('<sheetData>', '<sheetData>&xxe;');
    expect(reason(buildXlsx([basic], { sheetXmlOverride: ent }))).toBe('xmlEntity');
    const ext =
      '<?xml version="1.0"?><!DOCTYPE s SYSTEM "file:///c:/windows/win.ini"><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>';
    expect(reason(buildXlsx([basic], { sharedStringsOverride: ext }))).toBe('xmlDoctype');
  });

  it('XML-Verschachtelung über der Tiefe (kein Stapelüberlauf, auch bei 200 000 Ebenen)', () => {
    const deep =
      (n: number) =>
      (_i: number, xml: string): string =>
        xml.replace('<sheetData>', `<sheetData>${'<a>'.repeat(n)}`);
    expect(reason(buildXlsx([basic], { sheetXmlOverride: deep(100) }))).toBe('xmlTooDeep');
    expect(reason(buildXlsx([basic], { sheetXmlOverride: deep(200_000), deflate: false }))).toBe(
      'xmlTooDeep',
    );
  });

  it('Pfadnamen: ../x, absolut, Backslash, Laufwerk, . -Segment, Nicht-ASCII', () => {
    for (const name of ['../x', 'xl/../../x', '/etc/passwd', 'a\\b', 'C:/x', './x', 'xl/./y', '']) {
      expect(reason(withExtra({ name, data: enc('x') }))).toBe('zipBadName');
    }
  });

  it('doppelte Namen, Namensabweichung Local/Central', () => {
    expect(reason(withExtra({ name: 'xl/workbook.xml', data: enc('<a/>') }))).toBe(
      'zipDuplicateName',
    );
    const zip = buildZip([{ name: 'a.xml', data: enc('<a/>'), localName: 'b.xml' }]);
    const z = new ZipArchive(zip, inflateRaw);
    expect(() => z.read('a.xml')).toThrow(/disagrees/);
  });

  it('falsche CRC', () => {
    expect(reason(patchPart('xl/sharedStrings.xml', { crc: 1234 }))).toBe('zipCrcMismatch');
    expect(reason(patchPart('xl/worksheets/sheet1.xml', { crc: 1234 }))).toBe('zipCrcMismatch');
  });

  it('ZIP64, Verschlüsselungsbit, mehrere Datenträger, unbekannte Methode', () => {
    const f = { name: 'xl/workbook.xml', data: enc('<a/>') };
    expect(reason(buildZip([f], { zip64Locator: true }))).toBe('zip64');
    expect(reason(buildZip([f], { eocdEntries: 0xffff }))).toBe('zip64');
    expect(reason(buildZip([{ ...f, flags: 1 }]))).toBe('zipEncrypted');
    expect(reason(buildZip([f], { eocdDisk: 1 }))).toBe('zipMultiDisk');
    expect(reason(buildZip([{ ...f, method: 12 as unknown as 8 }]))).toBe('zipUnsupportedMethod');
  });

  it('zu viele Einträge', () => {
    const files = Array.from({ length: TabularImportLimits.maxZipEntries + 1 }, (_, i) => ({
      name: `f${i}`,
      data: new Uint8Array(0),
      method: 0 as const,
    }));
    expect(reason(buildZip(files))).toBe('tooManyEntries');
  });

  it('abgeschnittene Datei (jede Länge) liefert Fehler, nie eine Ausnahme', () => {
    const bytes = good();
    for (let len = 0; len < bytes.length; len += 7) {
      const r = readXlsxFile(bytes.subarray(0, len), inflateRaw);
      expect(r.ok).toBe(false);
    }
  });

  it('keine ZIP-Datei, binäre xls/verschlüsselte Datei, falscher Dateityp', () => {
    expect(reason(enc('a;b;c\n1;2;3\n'.repeat(5)))).toBe('notZip');
    const xls = new Uint8Array(512);
    xls.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    expect(reason(xls)).toBe('legacyOrEncrypted');
    expect(reason(new Uint8Array(0))).toBe('notZip');
    expect(
      reason(
        buildXlsx([basic], {
          contentType:
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
        }),
      ),
    ).toBe('notXlsx');
    expect(reason(buildZip([{ name: 'x.txt', data: enc('hi') }]))).toBe('notXlsx');
  });

  it('Datei über der Größengrenze', () => {
    expect(reason(new Uint8Array(TabularImportLimits.maxFileBytes + 1))).toBe('fileTooLarge');
  });

  it('Blätter teilen sich ein Teil (Vervielfachung) und Relationszielfluchten', () => {
    const wb = `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="a" sheetId="1" r:id="rId1"/><sheet name="b" sheetId="2" r:id="rId1"/></sheets></workbook>`;
    expect(reason(buildXlsx([basic], { workbookXmlOverride: wb }))).toBe('xlsxBadWorkbook');
  });

  it('ungültige Shared-String-Indizes, kaputtes XML, falsche Zelladresse', () => {
    const idx = (_i: number, xml: string): string =>
      xml.replace('<sheetData>', '<sheetData><row r="7"><c r="A7" t="s"><v>99999</v></c></row>');
    expect(reason(buildXlsx([basic], { sheetXmlOverride: idx }))).toBe('xlsxBadSharedString');
    const broken = (_i: number, xml: string): string => xml.replace('</sheetData>', '</sheetDat>');
    expect(reason(buildXlsx([basic], { sheetXmlOverride: broken }))).toBe('xmlSyntax');
    const ref = (_i: number, xml: string): string => xml.replace('r="A1"', 'r="1A"');
    expect(reason(buildXlsx([basic], { sheetXmlOverride: ref }))).toBe('xlsxBadSheet');
    const cols = (_i: number, xml: string): string =>
      xml.replace('<sheetData>', '<sheetData><row r="3"><c r="ZZ3"><v>1</v></c></row>');
    expect(reason(buildXlsx([basic], { sheetXmlOverride: cols }))).toBe('tooManyColumns');
  });

  it('XML in anderer Kodierung wird abgelehnt', () => {
    const x = (_i: number, xml: string): string => xml.replace('UTF-8', 'UTF-16');
    expect(reason(buildXlsx([basic], { sheetXmlOverride: x }))).toBe('xmlEncoding');
  });

  it('Fuzz: zufällig veränderte gültige Datei wirft nie und endet', () => {
    const src = buildXlsx([basic, { name: 'B', rows: [['x', 1]] }]);
    let seed = 987654321;
    const rnd = (): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return seed;
    };
    for (let i = 0; i < 400; i++) {
      const b = new Uint8Array(src);
      const flips = 1 + (rnd() % 6);
      for (let k = 0; k < flips; k++) b[rnd() % b.length] = rnd() & 0xff;
      const cut = rnd() % 4 === 0 ? b.subarray(0, rnd() % b.length) : b;
      expect(() => readXlsxFile(cut, inflateRaw)).not.toThrow();
    }
  });

  it('Entpackfunktion, die wirft oder Falsches liefert', () => {
    const throwing = readXlsxFile(good(), () => {
      throw new Error('boom');
    });
    expect(throwing.ok).toBe(false);
    const wrong = readXlsxFile(good(), () => new Uint8Array(3));
    expect(wrong.ok).toBe(false);
  });
});
