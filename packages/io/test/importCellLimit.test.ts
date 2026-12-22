import { describe, expect, it } from 'vitest';
import type { EcadResult, TabularWorkbook } from '@ecad/core';
import { TabularImportLimits as L } from '@ecad/core';
import { parseCsvFile, readXlsxFile } from '../src/index';
import { buildXlsx, buildZip, colName, enc, inflateRaw } from './xlsxBuilder';

/** M9 T2, Abnahme 6: höchstens `maxCells` nicht leere Zellen je Datei, geprüft während des Lesens. */

const reason = (r: EcadResult<TabularWorkbook>): string =>
  r.ok ? 'ok' : String(r.error.params?.['reason']);

const filled = (r: EcadResult<TabularWorkbook>): number =>
  r.ok
    ? r.value.sheets.reduce(
        (n, s) => n + s.rows.reduce((m, row) => m + row.filter((c) => c !== null).length, 0),
        0,
      )
    : -1;

// Zwei Millionen Zellen brauchen unter Last mehr als die üblichen 15 s.
describe('Grenze 2 000 000 Zellen', { timeout: 60_000 }, () => {
  it('ist 2 000 000', () => {
    expect(L.maxCells).toBe(2_000_000);
  });

  const csvRow = `${'1;'.repeat(199)}1\n`;
  const csv = (extra: string): Uint8Array => enc(csvRow.repeat(10_000) + extra);
  const read = (bytes: Uint8Array) => parseCsvFile(bytes, { sheetName: 'A' });

  it('CSV: genau die Grenze geht, leere Felder zählen nicht', () => {
    const result = read(csv(';;;\n'));
    expect(reason(result)).toBe('ok');
    expect(filled(result)).toBe(L.maxCells);
  });

  it('CSV: eine Zelle mehr scheitert beim Lesen, vor späteren Fehlern', () => {
    expect(reason(read(csv('x\n"offen')))).toBe('tooManyCells');
  });

  /** Blätter zu je 200 Spalten; wechselnde Werte, damit die Packrate unter der Bombengrenze bleibt. */
  function workbook(rowsPerSheet: readonly number[], tail = ''): Uint8Array {
    const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    let seed = 1;
    const parts = rowsPerSheet.map((rows, s) => {
      const xml: string[] = [`<worksheet xmlns="${main}"><sheetData>`];
      for (let r = 0; r < rows; r++) {
        xml.push('<row>');
        for (let c = 0; c < 200; c++) {
          seed = (seed * 48271) % 2147483647;
          xml.push(`<c><v>${seed % 1000}</v></c>`);
        }
        xml.push('</row>');
      }
      const last = s === rowsPerSheet.length - 1;
      xml.push(last && tail !== '' ? tail : '</sheetData></worksheet>');
      return { name: `xl/worksheets/s${s}.xml`, data: enc(xml.join('')) };
    });
    const sheets = rowsPerSheet
      .map((_, s) => `<sheet name="${colName(s)}" sheetId="${s + 1}" r:id="rId${s}"/>`)
      .join('');
    const rels = rowsPerSheet
      .map(
        (_, s) =>
          `<Relationship Id="rId${s}" Type="${rel}/worksheet" Target="worksheets/s${s}.xml"/>`,
      )
      .join('');
    return buildZip([
      {
        name: '[Content_Types].xml',
        data: enc(
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
        ),
      },
      {
        name: 'xl/workbook.xml',
        data: enc(
          `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${sheets}</sheets></workbook>`,
        ),
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: enc(
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`,
        ),
      },
      ...parts,
    ]);
  }

  it('XLSX: genau die Grenze über zwei Blätter geht', () => {
    const result = readXlsxFile(workbook([5000, 5000]), inflateRaw);
    expect(reason(result)).toBe('ok');
    expect(filled(result)).toBe(L.maxCells);
  });

  it('XLSX: darüber scheitert beim Lesen, vor dem abgeschnittenen Ende', () => {
    const bytes = workbook([5000, 5001], '<row');
    expect(reason(readXlsxFile(bytes, inflateRaw))).toBe('tooManyCells');
  });
});

/** Review M9 W2: Mit `null` aufgefüllte Plätze belegen Speicher und zählen deshalb mit. */
describe('dünn besetzte Tabelle', { timeout: 60_000 }, () => {
  /** Je Zeile eine Zelle in Spalte 200 (`GR`). */
  const sparse = (rows: number, tail = '</sheetData></worksheet>'): Uint8Array =>
    buildXlsx([{ name: 'A', rows: [] }], {
      deflate: false,
      sheetXmlOverride: (_, xml) =>
        xml.replace(
          '</sheetData></worksheet>',
          Array.from(
            { length: rows },
            (_row, r) => `<row><c r="GR${String(r + 1)}"><v>1</v></c></row>`,
          ).join('') + tail,
        ),
    });

  it('bis zur Grenze lesbar', () => {
    expect(reason(readXlsxFile(sparse(10_000), inflateRaw))).toBe('ok');
  });

  it('darüber abgelehnt, sobald die Plätze belegt würden', () => {
    expect(reason(readXlsxFile(sparse(10_001, '<row'), inflateRaw))).toBe('tooManyCells');
  });

  it.each([8, 20])('gewöhnliche Liste mit Lücken: 20 000 Zeilen, %i Spalten', (columns) => {
    const rows = Array.from({ length: 20_000 }, (_, r) =>
      Array.from({ length: columns }, (_c, c) =>
        c < columns - 1 && (r + c) % 3 === 0 ? null : r + c,
      ),
    );
    const result = readXlsxFile(buildXlsx([{ name: 'A', rows }], { deflate: false }), inflateRaw);
    expect(reason(result)).toBe('ok');
    expect(result.ok && result.value.sheets[0]?.columnCount).toBe(columns);
  });
});
