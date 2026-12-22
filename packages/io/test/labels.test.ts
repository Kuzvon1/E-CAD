import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { LabelEntry, LabelExchangeModel } from '@ecad/core';
import { LabelColumns, LabelSheetNames } from '@ecad/core';
import { readXlsxFile } from '../src/index';
import { encodeXstring } from '../src/import/xstring';
import { readLabelWorkbook, writeLabelWorkbook } from '../src/labels';
import { buildXlsx, enc, inflateRaw } from './xlsxBuilder';
import type { CellValue, SheetSpec } from './xlsxBuilder';

const deflate = (data: Uint8Array): Uint8Array => new Uint8Array(deflateRawSync(data));
const id = (n: number): string => `0000000${n % 10}-0000-4000-8000-${String(n).padStart(12, '0')}`;

const entry = (kind: LabelEntry['kind'], n: number, text: string): LabelEntry => ({
  kind,
  id: id(n),
  designation: `=A1+S1-K${n}`,
  info: 'Schrank',
  text,
});

const model: LabelExchangeModel = {
  entries: [
    entry('device', 1, 'Hauptschütz'),
    entry('device', 2, ''),
    entry('terminal', 3, '=A1+S1-K1'),
    entry('groupMarker', 4, 'Gruppe _x0041_'),
    entry('page', 5, 'Einspeisung\nTeil 2'),
    entry('structure', 6, '0012'),
  ],
};

const fromModel = (language: 'de' | 'en') =>
  model.entries.map((e) => ({
    kind: e.kind,
    id: e.id,
    designation: e.designation,
    text: e.text,
    exported: e.text,
    sheet: LabelSheetNames[e.kind][language],
    row: e.id === id(2) ? 3 : 2,
  }));

function write(language: 'de' | 'en'): Uint8Array {
  const result = writeLabelWorkbook(model, language, deflate);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

function entries(bytes: Uint8Array) {
  const outcome = readLabelWorkbook(bytes, inflateRaw);
  if (!outcome.ok) throw new Error(JSON.stringify(outcome.problems));
  return outcome.entries;
}

function problems(bytes: Uint8Array) {
  const outcome = readLabelWorkbook(bytes, inflateRaw);
  if (outcome.ok) throw new Error('expected problems');
  return outcome.problems;
}

/** Die Mappe so, wie eine Tabellenkalkulation sie nach dem Bearbeiten neu speichern könnte. */
function edit(change: (sheets: SheetSpec[]) => SheetSpec[]): Uint8Array {
  const result = readXlsxFile(write('de'), inflateRaw);
  if (!result.ok) throw new Error('read');
  return buildXlsx(
    change(
      result.value.sheets.map((s) => ({
        name: s.name,
        rows: s.rows.map((row) =>
          // Wie Excel: Zeichenketten in der `_xHHHH_`-Schreibweise speichern.
          row.map((c): CellValue => (c === null ? null : encodeXstring(c.value))),
        ),
      })),
    ),
  );
}

const reorder = (row: CellValue[]): CellValue[] => [4, 2, 0, 3, 1].map((i) => row[i] ?? null);

describe('Beschriftungsmappe (Abnahme 2)', () => {
  it.each(['de', 'en'] as const)('Roundtrip %s, bytegleich bei Wiederholung', (language) => {
    expect(entries(write(language))).toEqual(fromModel(language));
    expect(write(language)).toEqual(write(language));
  });

  it('schreibt alle fünf Blätter, auch leere', () => {
    const result = writeLabelWorkbook({ entries: [] }, 'de', null);
    if (!result.ok) throw new Error('write');
    const book = readXlsxFile(result.value, inflateRaw);
    expect(book.ok && book.value.sheets.map((s) => s.name)).toEqual(
      Object.values(LabelSheetNames).map((n) => n.de),
    );
    expect(entries(result.value)).toEqual([]);
  });

  it('liest nach Umsortieren, vertauschten Spalten, mit zusätzlichem Blatt und Leerzeilen', () => {
    const bytes = edit((sheets) => [
      {
        name: 'Notizen',
        rows: [
          ['Text', 'ID'],
          ['frei', 'kaputt'],
        ],
      },
      ...sheets.reverse().map((s) => {
        const [head = [], ...rows] = s.rows;
        return {
          name: s.name.toUpperCase(),
          rows: [head, [], ...rows.reverse()].map((row, i) => [
            ...reorder(row),
            i === 0 ? 'Meine Spalte' : null,
          ]),
        };
      }),
    ]);
    const got = entries(bytes);
    expect(got.map((e) => [e.kind, e.id, e.text, e.exported]).sort()).toEqual(
      fromModel('de')
        .map((e) => [e.kind, e.id, e.text, e.exported])
        .sort(),
    );
    expect(got.find((e) => e.id === id(1))).toMatchObject({ sheet: 'BETRIEBSMITTEL', row: 4 });
  });

  it('liest auch ausgeblendete Blätter', () => {
    expect(entries(edit((sheets) => sheets.map((s) => ({ ...s, hidden: true }))))).toHaveLength(6);
  });

  it('Zahl und Wahrheitswert in der Textspalte, CRLF', () => {
    const bytes = edit((sheets) => {
      const rows = sheets[0]?.rows ?? [];
      if (rows[1]) rows[1][2] = 0.1;
      if (rows[2]) rows[2][2] = true;
      const pages = sheets[3]?.rows ?? [];
      if (pages[1]) pages[1][2] = 'Einspeisung\r\nTeil 2';
      return sheets;
    });
    expect(entries(bytes).map((e) => e.text)).toEqual([
      '0.1',
      'WAHR',
      '=A1+S1-K1',
      'Gruppe _x0041_',
      'Einspeisung\nTeil 2',
      '0012',
    ]);
  });

  const header = [LabelColumns.text.de, LabelColumns.id.de, LabelColumns.exported.de];

  it('fehlende ID-Spalte', () => {
    const bytes = edit((sheets) =>
      sheets.map((s, i) =>
        i === 0 ? { ...s, rows: s.rows.map((r) => r.filter((_, c) => c !== 3)) } : s,
      ),
    );
    expect(problems(bytes)).toEqual([
      {
        code: 'missingColumn',
        sheet: 'Betriebsmittel',
        row: 1,
        params: { column: 'ID (nicht ändern)' },
      },
    ]);
  });

  it('doppelte und ungültige ID mit Zeile', () => {
    const bytes = buildXlsx([
      { name: 'Devices', rows: [header, ['a', id(1), 'a'], ['b', id(1), 'b'], ['neu']] },
      { name: 'Seiten', rows: [header, [], ['c', id(1), 'c']] },
    ]);
    expect(problems(bytes)).toEqual([
      {
        code: 'duplicateId',
        sheet: 'Devices',
        row: 3,
        params: { id: id(1), firstSheet: 'Devices', firstRow: 2 },
      },
      { code: 'invalidId', sheet: 'Devices', row: 4, params: { id: '' } },
      {
        code: 'duplicateId',
        sheet: 'Seiten',
        row: 3,
        params: { id: id(1), firstSheet: 'Devices', firstRow: 2 },
      },
    ]);
  });

  it('höchstens 200 Probleme', () => {
    const rows = [header, ...Array.from({ length: 300 }, () => ['x', 'keine', 'x'])];
    expect(problems(buildXlsx([{ name: 'Seiten', rows }]))).toHaveLength(200);
  });

  it('kein Beschriftungsblatt, kaputte und zu große Datei', () => {
    expect(problems(buildXlsx([{ name: 'Tabelle1', rows: [header] }]))[0]?.code).toBe(
      'noLabelSheet',
    );
    expect(problems(buildXlsx([{ name: 'Seiten', rows: [['Nummer']] }]))[0]?.code).toBe(
      'noLabelSheet',
    );
    expect(problems(enc('kein ZIP, nur Text ................'))[0]?.code).toBe('unreadable');
    expect(problems(new Uint8Array(21 * 1024 * 1024))[0]?.code).toBe('fileTooLarge');
    const bytes = write('de');
    for (let n = 0; n < bytes.length; n += 97) {
      expect(readLabelWorkbook(bytes.subarray(0, n), inflateRaw).ok).toBe(false);
    }
  });

  it('ein wegen seiner Größe übersprungenes Beschriftungsblatt verwirft die Datei', () => {
    const bytes = buildXlsx([
      { name: 'Devices', rows: [header] },
      { name: 'Seiten', rows: [header], rowNumbers: [200_000] },
    ]);
    expect(problems(bytes)).toEqual([
      { code: 'unreadable', sheet: 'Seiten', row: null, params: { reason: 'tooManyRows' } },
    ]);
  });
});

/** Review M9 W5: nicht auswertbare Zellen dürfen keinen Text verändern. */
describe('Formeln und Fehlerwerte', () => {
  /** Blatt „Betriebsmittel“: die Zelle C2 (Text) bzw. E2 (Stand beim Export) ersetzen. */
  const withCell = (column: 'C' | 'E', cell: string): Uint8Array => {
    const bytes = edit((sheets) => sheets);
    const read = readXlsxFile(bytes, inflateRaw);
    if (!read.ok) throw new Error('read');
    return buildXlsx(
      read.value.sheets.map((s) => ({
        name: s.name,
        inline: true,
        rows: s.rows.map((row) => row.map((c): CellValue => c?.value ?? null)),
      })),
      {
        sheetXmlOverride: (index, xml) =>
          index === 0 ? xml.replace(new RegExp(`<c r="${column}2"[^>]*>.*?</c>`), () => cell) : xml,
      },
    );
  };

  it.each([
    ['Formel ohne Wert', '<c r="C2"><f>A2</f></c>', 'formulaWithoutValue'],
    ['Formel mit leerem Wert ohne Typ', '<c r="C2"><f>A2</f><v></v></c>', 'formulaWithoutValue'],
    ['Formel mit leerem Zahlwert', '<c r="C2" t="n"><f>A2</f><v/></c>', 'formulaWithoutValue'],
    ['Textformel ohne Wert', '<c r="C2" t="str"><f>A2</f></c>', 'formulaWithoutValue'],
    ['Fehlerwert', '<c r="C2" t="e"><v>#NAME?</v></c>', 'errorValue'],
    ['Formel mit Fehlerwert', '<c r="C2" t="e"><f>x()</f><v>#NAME?</v></c>', 'errorValue'],
  ])('%s → Problem mit Blatt und Zeile', (_, cell, code) => {
    expect(problems(withCell('C', cell))).toEqual([
      { code, sheet: 'Betriebsmittel', row: 2, params: {} },
    ]);
  });

  it('gilt auch für die Spalte „Stand beim Export“', () => {
    expect(problems(withCell('E', '<c r="E2"><f>C2</f></c>'))[0]?.code).toBe('formulaWithoutValue');
  });

  it.each([
    ['gespeicherter Text', '<c r="C2" t="str"><f>A2</f><v>Neu</v></c>', 'Neu'],
    ['gespeicherter leerer Text', '<c r="C2" t="str"><f>""</f><v></v></c>', ''],
    ['gespeicherte Zahl', '<c r="C2"><f>1+1</f><v>2</v></c>', '2'],
  ])('Formel mit Wert bleibt lesbar: %s', (_, cell, text) => {
    expect(entries(withCell('C', cell))[0]?.text).toBe(text);
  });
});
