import { describe, expect, it } from 'vitest';
import { createDocumentState, ReportKinds, XlsxWriteLimits } from '@ecad/core';
import type {
  AnyReportKind,
  ArticleReportBuildContext,
  DocumentSnapshot,
  ReportDefinition,
  ReportTable,
  XlsxSheet,
} from '@ecad/core';
import {
  buildGoldenArticleDocument,
  buildGoldenCabinetDocument,
  buildGoldenPlcDocument,
  buildGoldenTerminalCableDocument,
} from '@ecad/core/test-support';
import {
  applyReportTemplate,
  buildCoverSheet,
  buildDefinitionTable,
  buildRevisionComparison,
  formatReportTable,
  getBuiltinReportTemplate,
  reportTableToCsv,
  reportTableToXlsx,
} from '../src/index';
import { articleContext, defId } from './articles';
import { revisionSnapshot, revisionStands } from './revisionFixture';

/** Berichtstabelle → XLSX-Blatt (M9 T4, ADR 0053). */

const source: Readonly<Record<AnyReportKind, () => DocumentSnapshot>> = {
  terminalPlan: buildGoldenTerminalCableDocument,
  cablePlan: buildGoldenTerminalCableDocument,
  connectionList: buildGoldenTerminalCableDocument,
  billOfMaterials: buildGoldenArticleDocument,
  deviceList: buildGoldenArticleDocument,
  tableOfContents: buildGoldenArticleDocument,
  coverSheet: buildGoldenArticleDocument,
  plcAssignmentList: buildGoldenPlcDocument,
  plcAddressOverview: buildGoldenPlcDocument,
  busNodeList: buildGoldenPlcDocument,
  cabinetWiringList: buildGoldenCabinetDocument,
  cabinetLabelList: buildGoldenCabinetDocument,
  cabinetDuctList: buildGoldenCabinetDocument,
  revisionList: revisionSnapshot,
  revisionComparison: revisionSnapshot,
};

/** Von Hand: Menge, Länge, Geld. Alles andere ist Text. */
const numberColumns: Partial<Record<AnyReportKind, readonly string[]>> = {
  billOfMaterials: ['quantity', 'unitPrice', 'totalPrice'],
  plcAddressOverview: ['channelCount', 'usedCount', 'freeCount'],
  cabinetWiringList: ['estimatedLength'],
  cabinetLabelList: ['quantity'],
  cabinetDuctList: ['length', 'wireCount'],
};

function tableOf(kind: AnyReportKind, decimalSeparator: ',' | '.' = ','): ReportTable {
  const build: ArticleReportBuildContext = articleContext(source[kind]());
  if (kind === 'coverSheet') {
    const layout = getBuiltinReportTemplate('coverSheet', 'de').coverSheet;
    if (layout === null) throw new Error('Deckblattvorlage fehlt');
    return formatReportTable(buildCoverSheet(build, layout), {
      language: 'de',
      decimalSeparator,
    });
  }
  if (kind === 'revisionComparison') {
    const before = createDocumentState(revisionStands.before);
    if (!before.ok) throw new Error(before.error.detail);
    const model = buildRevisionComparison({
      before: before.value,
      after: build.state,
      beforeLabel: 'A',
      afterLabel: 'B',
    });
    return formatReportTable(model, { language: 'de', decimalSeparator });
  }
  const definition: ReportDefinition = {
    id: defId(1),
    reportKind: kind,
    section: 'back',
    sortIndex: 0,
    title: '',
    templateId: null,
    filter: {},
    pageFormat: null,
    orientation: null,
    frameTemplateId: null,
    designationPrefix: '',
  };
  const built = buildDefinitionTable(definition, build, 'de', decimalSeparator);
  if (built.table === null) throw new Error(`keine Tabelle: ${kind}`);
  return built.table;
}

/** Blatt und CSV zeigen dasselbe; Zahlen nur in den genannten Spalten. */
function expectSameAsCsv(table: ReportTable, sheet: XlsxSheet): void {
  const csv = reportTableToCsv(table);
  expect(sheet.columns.map((c) => c.header)).toEqual(csv.header);
  expect(sheet.rows).toHaveLength(csv.rows.length);
  const rows = table.groups.flatMap((g) => g.rows);
  sheet.rows.forEach((cells, r) => {
    cells.forEach((cell, c) => {
      const text = csv.rows[r]?.[c] ?? '';
      if (text === '') {
        expect(cell).toBeNull();
        return;
      }
      const key = table.columns[c]?.key ?? '';
      const kind = rows[r]?.kind;
      const isNumber =
        (numberColumns[table.kind]?.includes(key) ?? false) &&
        kind !== 'warning' &&
        /\d/.test(text);
      // Etikett der Summenzeile steht nie in einer Zahlenspalte.
      expect(cell, `${table.kind}.${key} Zeile ${r}`).toEqual(
        isNumber
          ? { kind: 'number', value: text.replace(',', '.') }
          : { kind: 'text', value: text },
      );
    });
  });
}

describe('reportTableToXlsx', () => {
  it.each([...ReportKinds])('%s: ein Blatt wie die CSV (Abnahme 3)', (kind) => {
    const table = tableOf(kind);
    const sheet = reportTableToXlsx(table);
    expect(sheet.rows.length).toBeGreaterThan(0);
    expectSameAsCsv(table, sheet);
    expect(sheet.name).toBe(table.title);
    expect(sheet.name.length).toBeLessThanOrEqual(31);
    for (const column of sheet.columns) {
      expect(column.width).toBeGreaterThanOrEqual(1);
      expect(column.width).toBeLessThanOrEqual(100);
    }
    expect(sheet.columns.length).toBeLessThanOrEqual(XlsxWriteLimits.maxColumns);
    // Punkt statt Komma ändert nichts am Blattinhalt der Zahlen.
    const dot = reportTableToXlsx(tableOf(kind, '.'));
    const numbers = (s: XlsxSheet) =>
      s.rows.flatMap((row) => row.flatMap((c) => (c?.kind === 'number' ? [c.value] : [])));
    expect(numbers(dot)).toEqual(numbers(sheet));
    expect(reportTableToXlsx(table)).toEqual(sheet);
  });

  const column = (key: string) => ({ key, header: key, align: 'left' as const, width: 1_000 });
  const handTable: ReportTable = {
    kind: 'billOfMaterials',
    language: 'de',
    title: 'Stückliste: =A1/[S1]? *Teil* mit sehr langem Titel',
    columns: ['group', 'position', 'quantity', 'unitPrice', 'totalPrice', 'devices'].map(column),
    groups: [
      {
        key: '',
        title: '',
        rows: [
          {
            kind: 'data',
            cells: ['=A1+S1-K1', '1', '12,5', '0,0125', '-1234,50', '-K1'],
            values: [
              '=A1+S1-K1',
              1,
              12_500,
              { amount: 125, currency: 'EUR' },
              { amount: -12_345_000, currency: 'EUR' },
              '-K1',
            ],
          },
          {
            kind: 'data',
            cells: ['007', '2', '9007199254740,993', '', '90071992547409,93', '12'],
            values: ['007', 2, 1, null, { amount: 1, currency: 'EUR' }, '12'],
          },
          { kind: 'warning', cells: ['', 'Artikel fehlt', '', '', '', ''] },
        ],
      },
    ],
  };

  it('Mengen und Preise exakt, Kennzeichen und Nummern als Text (Abnahme 3)', () => {
    const text = (value: string) => ({ kind: 'text', value });
    const num = (value: string) => ({ kind: 'number', value });
    expect(reportTableToXlsx(handTable).rows).toEqual([
      [text('=A1+S1-K1'), text('1'), num('12.5'), num('0.0125'), num('-1234.50'), text('-K1')],
      [
        text('007'),
        text('2'),
        num('9007199254740.993'),
        null,
        num('90071992547409.93'),
        text('12'),
      ],
      [null, text('Artikel fehlt'), null, null, null, null],
    ]);
  });

  it('Blattname ohne verbotene Zeichen, höchstens 31 Zeichen, sonst Katalogtitel', () => {
    expect(reportTableToXlsx(handTable).name).toBe('Stückliste  =A1  S1    Teil  mi');
    expect(reportTableToXlsx({ ...handTable, title: "'[]'" }).name).toBe('Stückliste');
    expect(reportTableToXlsx({ ...handTable, title: 'History' }).name).toBe('Stückliste');
  });

  it('Summenzeilen der Vorlagenstufe: Mengen und Geld als Zahl', () => {
    const template = getBuiltinReportTemplate('billOfMaterials', 'de');
    const table = applyReportTemplate(
      tableOf('billOfMaterials'),
      { ...template, sums: ['quantity', 'totalPrice'] },
      { decimalSeparator: ',' },
    );
    const sheet = reportTableToXlsx(table);
    const sumRows = table.groups.flatMap((g) => g.rows).filter((r) => r.kind === 'sum');
    expect(sumRows.length).toBeGreaterThan(0);
    expectSameAsCsv(table, sheet);
  });
});
