import { describe, expect, it } from 'vitest';
import { ReportColumnKeys, ReportKinds, SupportedLanguages } from '@ecad/core';
import type { CsvTable, ReportTable } from '@ecad/core';
import cableGolden from '../../core/test/fixtures/m5/foerderband.cable-plan.expected.json';
import terminalGolden from '../../core/test/fixtures/m5/foerderband.terminal-plan.expected.json';
import {
  formatCrossSection,
  formatReportTable,
  formatReportWarning,
  formatScaled,
  reportColumns,
  reportTableToCsv,
  reportText,
  reportTextCatalog,
} from '../src/index';
import {
  foerderbandCablePlan,
  foerderbandTerminalPlan,
  layoutTerminalPlan,
  syntheticConnectionList,
} from './synthetic';

const de = { language: 'de', decimalSeparator: ',' } as const;
const en = { language: 'en', decimalSeparator: '.' } as const;

describe('Textkatalog', () => {
  it('de und en haben dieselben Schlüssel', () => {
    expect(Object.keys(reportTextCatalog.en).sort()).toEqual(
      Object.keys(reportTextCatalog.de).sort(),
    );
  });

  it('jede Spalte jedes Berichts hat einen Kopftext in jeder Sprache', () => {
    for (const lang of SupportedLanguages) {
      for (const kind of ReportKinds) {
        for (const key of ReportColumnKeys[kind]) {
          expect(
            reportTextCatalog[lang][`columns.${kind}.${key}`],
            `${lang} ${kind}.${key}`,
          ).toBeTypeOf('string');
        }
        expect(reportTextCatalog[lang][`titles.${kind}`]).toBeTypeOf('string');
        expect(reportTextCatalog[lang][`abbreviations.${kind}`]).toBeTypeOf('string');
      }
    }
  });

  it('Kopftexte Klemmen-/Kabelplan wie die handgeschriebenen Golden-Tabellen (T2)', () => {
    expect(reportColumns('terminalPlan', 'de').map((c) => c.header)).toEqual(terminalGolden.header);
    expect(reportColumns('cablePlan', 'de').map((c) => c.header)).toEqual(cableGolden.header);
  });

  it('Titel und Kürzel nach Plan', () => {
    expect(reportText('de', 'titles.terminalPlan')).toBe('Klemmenplan');
    expect(reportText('de', 'titles.cablePlan')).toBe('Kabelplan');
    expect(reportText('de', 'titles.connectionList')).toBe('Verbindungsliste');
    expect(['KLP', 'KBP', 'VBL']).toEqual(
      ReportKinds.slice(0, 3).map((k) => reportText('de', `abbreviations.${k}`)),
    );
  });

  it('Platzhalter, fehlende Schlüssel und unbekannte Warnungen bleiben sichtbar', () => {
    expect(reportText('de', 'groups.cable', { designation: '-W1' })).toBe('Kabel -W1');
    expect(reportText('de', 'groups.cable')).toBe('Kabel {designation}');
    expect(reportText('de', 'gibt.es.nicht')).toBe('gibt.es.nicht');
    expect(formatReportWarning('de', { messageKey: 'warnings.x', params: { b: 2, a: 'y' } })).toBe(
      'Unbekannte Warnung warnings.x (a=y, b=2)',
    );
    expect(formatReportWarning('en', { messageKey: 'warnings.x', params: {} })).toBe(
      'Unknown warning warnings.x',
    );
  });
});

describe('Zahlenformat', () => {
  it.each([
    [1500, '1,5'],
    [750, '0,75'],
    [340, '0,34'],
    [2500, '2,5'],
    [16000, '16'],
    [140, '0,14'],
    [1, '0,001'],
  ])('Querschnitt %i → %s', (value, text) => {
    expect(formatCrossSection(value, ',')).toBe(text);
  });

  it('Punkt als Dezimaltrennzeichen, null leer, Längen', () => {
    expect(formatCrossSection(1500, '.')).toBe('1.5');
    expect(formatCrossSection(null, ',')).toBe('');
    expect(formatScaled(12_500, 1000, ',')).toBe('12,5');
    expect(formatScaled(-250, 1000, ',')).toBe('-0,25');
    expect(() => formatScaled(1.5, 1000, ',')).toThrow(RangeError);
    expect(() => formatScaled(15, 12, ',')).toThrow(RangeError);
  });
});

/** Zeilen der Golden-Tabelle für die angegebenen Gruppen (Reihenfolge der Golden-Datei). */
function goldenRows(golden: CsvTable, groups: readonly string[]): CsvTable {
  return { header: golden.header, rows: golden.rows.filter((r) => groups.includes(r[0] ?? '')) };
}

describe('formatReportTable + reportTableToCsv gegen die Golden-Tabellen (T2)', () => {
  it('Kabelplan Förderband vollständig (Reserve, Schirm, Warnzeile am Gruppenende)', () => {
    const csv = reportTableToCsv(formatReportTable(foerderbandCablePlan(), de));
    expect(csv).toEqual(cableGolden);
  });

  it('Klemmenplan Förderband -X10 und -X3 (Pins, Doppelstock, Brücke, Zubehör, Reserve)', () => {
    const csv = reportTableToCsv(formatReportTable(foerderbandTerminalPlan(), de));
    expect(csv).toEqual(goldenRows(terminalGolden, ['=A1+M1-X10', '=A1+S1-X3']));
  });

  it('Zeilenarten, Gruppen und Titel', () => {
    const table = formatReportTable(foerderbandTerminalPlan(), de);
    expect(table.title).toBe('Klemmenplan');
    expect(table.groups.map((g) => g.title)).toEqual([
      'Steckverbinder =A1+M1-X10 – Sensor -B1',
      'Klemmenleiste =A1+S1-X3 – Steuerung 24 V',
    ]);
    expect(table.groups[1]?.rows.map((r) => r.kind)).toEqual([
      'accessory',
      'data',
      'data',
      'data',
      'data',
      'accessory',
      'data',
      'data',
      'data',
      'accessory',
      'accessory',
    ]);
  });

  it('Kabeltitel mit Typ, Länge und Orten', () => {
    const model = foerderbandCablePlan();
    const first = model.cables[0];
    if (first === undefined) throw new Error('kein Kabel');
    const table = formatReportTable(
      {
        kind: 'cablePlan',
        cables: [{ ...first, description: 'Motor', length: 12_500, locationB: '+M1' }],
      },
      de,
    );
    expect(table.groups[0]?.title).toBe(
      'Kabel =A1+S1-W1 – Motor (Motorleitung 4G1,5, 12,5 m, +S1 – +M1)',
    );
  });

  it('Warnzeile: Gruppe in Spalte 0, Text in Spalte 1, Rest leer; unbekannter Schlüssel sichtbar', () => {
    const table = formatReportTable(layoutTerminalPlan(), de);
    const rows = table.groups[0]?.rows ?? [];
    const warnings = rows.filter((r) => r.kind === 'warning');
    expect(warnings.map((w) => w.cells.slice(0, 2))).toEqual([
      ['=A1+S1-X1', 'Kennzeichen -X1 mehrfach vergeben'],
      ['=A1+S1-X1', 'Unbekannte Warnung warnings.gibtEsNicht (a=x, b=2)'],
    ]);
    for (const w of warnings) expect(w.cells.slice(2).every((c) => c === '')).toBe(true);
    // Warnzeilen am Gruppenende
    expect(rows.slice(-2)).toEqual(warnings);
  });

  it('Verbindungsliste: eine Gruppe ohne Titel, Art übersetzt, Warnung in Spalte 0', () => {
    const table = formatReportTable(syntheticConnectionList(17), de);
    expect(table.groups).toHaveLength(1);
    const group = table.groups[0];
    expect(group?.key).toBe('');
    expect(group?.title).toBe('');
    expect(group?.rows[0]?.cells).toEqual([
      '1',
      '1001',
      '-K1:13',
      '-X1:1',
      '0,75',
      'GNYE',
      '',
      '',
      'Leitung',
      '/1.2',
      '/1.2',
    ]);
    expect(group?.rows[16]?.cells[8]).toBe('Brücke');
    expect(group?.rows[17]?.kind).toBe('warning');
    expect(group?.rows[17]?.cells[0]).toBe('Verbindung -K1:13 → ? mit offenem Ende');
    const csv = reportTableToCsv(table);
    expect(csv.header[0]).toBe('Pos.');
    expect(csv.rows).toHaveLength(18);
  });

  it('leere Modelle → keine Gruppen', () => {
    expect(
      formatReportTable({ kind: 'connectionList', rows: [], warnings: [] }, de).groups,
    ).toEqual([]);
    expect(formatReportTable({ kind: 'terminalPlan', strips: [] }, de).groups).toEqual([]);
    expect(reportTableToCsv(formatReportTable({ kind: 'cablePlan', cables: [] }, de))).toEqual({
      header: cableGolden.header,
      rows: [],
    });
  });

  it('englisch mit Punkt', () => {
    const table = formatReportTable(foerderbandCablePlan(), en);
    expect(table.title).toBe('Cable diagram');
    const csv = reportTableToCsv(table);
    expect(csv.header).toEqual([
      'Cable',
      'Cable type',
      'Pos.',
      'Core',
      'Cross-section',
      'Side A',
      'Side B',
      'Wire number',
      'Remark',
    ]);
    expect(csv.rows[4]?.[4]).toBe('0.75');
    expect(csv.rows[7]?.[8]).toBe('Spare');
    expect(csv.rows[8]?.[8]).toBe('Shield (not connected)');
  });

  it('Spaltenbreiten ohne Gruppenspalte ergeben 375 mm', () => {
    for (const kind of ['terminalPlan', 'cablePlan', 'connectionList'] as const) {
      const cols = reportColumns(kind, 'de');
      const pageCols = kind === 'connectionList' ? cols : cols.slice(1);
      expect(
        pageCols.reduce((s, c) => s + c.width, 0),
        kind,
      ).toBe(37_500);
    }
  });
});

describe('reportTableToCsv', () => {
  it('wirft bei falscher Zeilenlänge', () => {
    const table: ReportTable = {
      kind: 'connectionList',
      language: 'de',
      title: 'Verbindungsliste',
      columns: reportColumns('connectionList', 'de'),
      groups: [{ key: '', title: '', rows: [{ kind: 'data', cells: ['1'] }] }],
    };
    expect(() => reportTableToCsv(table)).toThrow(/erwartet 11/);
  });

  it('Verbindungsnummern im Kabelplan eindeutig aus beiden Seiten', () => {
    const model = foerderbandCablePlan();
    const first = model.cables[0];
    const row = first?.rows[0];
    if (first === undefined || row === undefined) throw new Error('Testdaten');
    const t = (text: string, n: string) => ({
      text,
      cable: null,
      core: null,
      connectionNumber: n,
      pathReference: '',
    });
    const csv = reportTableToCsv(
      formatReportTable(
        {
          kind: 'cablePlan',
          cables: [
            {
              ...first,
              rows: [
                {
                  ...row,
                  sideA: [t('-X2:1', '101')],
                  sideB: [t('-M1:U1', '101'), t('-M2:U1', '102')],
                },
              ],
            },
          ],
        },
        de,
      ),
    );
    expect(csv.rows[0]?.[5]).toBe('-X2:1');
    expect(csv.rows[0]?.[6]).toBe('-M1:U1, -M2:U1');
    expect(csv.rows[0]?.[7]).toBe('101, 102');
  });
});
