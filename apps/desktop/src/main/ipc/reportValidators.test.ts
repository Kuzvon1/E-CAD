import { ReportExportLimits, type PageDisplayList } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import {
  reportPreferencesRequestValidators,
  validateReportCsvExport,
  validateReportPdfExport,
} from './reportValidators';

const page: PageDisplayList = {
  pageId: 'report:cablePlan:1',
  sheetWidth: 42000,
  sheetHeight: 29700,
  items: [
    {
      source: { type: 'report' },
      layerId: null,
      bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
      commands: [
        {
          op: 'rect',
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          stroke: { color: '#000000', width: 18, lineType: 'solid' },
          fill: null,
        },
      ],
    },
  ],
};

const pdf = {
  pages: [page],
  title: 'Kabelplan',
  bookmarks: [{ title: '-W1', pageIndex: 0 }],
  suggestedName: 'Kabelplan_Förderband',
};
const csv = {
  table: { header: ['Kabel', 'Ader'], rows: [['-W1', '1']] },
  dialect: 'excelDe',
  suggestedName: 'Kabelplan_Förderband',
};

const failed = { ok: false, error: { code: 'VALIDATION_FAILED' } };

describe('report:export-pdf', () => {
  it('nimmt eine gültige Nutzlast an', () => {
    expect(validateReportPdfExport(pdf)).toEqual({ ok: true, value: pdf });
  });

  it('lehnt unbekannte Felder auf jeder Ebene ab', () => {
    expect(validateReportPdfExport({ ...pdf, font: [1, 2] })).toMatchObject(failed);
    expect(validateReportPdfExport({ ...pdf, pages: [{ ...page, extra: 1 }] })).toMatchObject(
      failed,
    );
    expect(
      validateReportPdfExport({ ...pdf, bookmarks: [{ title: 'a', pageIndex: 0, url: 'x' }] }),
    ).toMatchObject(failed);
  });

  it('lehnt fehlende Felder, Nicht-Ganzzahlen, unbekannte Befehle und falsche Seitenindizes ab', () => {
    const { title: _t, ...noTitle } = pdf;
    expect(validateReportPdfExport(noTitle)).toMatchObject(failed);
    expect(validateReportPdfExport(null)).toMatchObject(failed);
    expect(validateReportPdfExport([pdf])).toMatchObject(failed);
    expect(
      validateReportPdfExport({ ...pdf, pages: [{ ...page, sheetWidth: 1.5 }] }),
    ).toMatchObject(failed);
    const script = { ...page, items: [{ ...page.items[0], commands: [{ op: 'script' }] }] };
    expect(validateReportPdfExport({ ...pdf, pages: [script] })).toMatchObject(failed);
    expect(
      validateReportPdfExport({ ...pdf, bookmarks: [{ title: 'a', pageIndex: 1 }] }),
    ).toMatchObject(failed);
    expect(
      validateReportPdfExport({ ...pdf, title: 'x'.repeat(ReportExportLimits.titleMaxLength + 1) }),
    ).toMatchObject(failed);
  });

  it('lehnt eine Riesennutzlast ab (mehr Zeichenbefehle als erlaubt)', () => {
    const command = page.items[0]?.commands[0];
    const commands = new Array<unknown>(ReportExportLimits.maxCommandsTotal / 4 + 1).fill(command);
    const big = { ...page, items: [{ ...page.items[0], commands }] };
    expect(validateReportPdfExport({ ...pdf, pages: [big, big, big, big] })).toMatchObject(failed);
  });

  it('ersetzt einen ungültigen Dateinamenvorschlag durch report', () => {
    const result = validateReportPdfExport({ ...pdf, suggestedName: '..\\..\\evil:name' });
    expect(result).toMatchObject({ ok: true, value: { suggestedName: 'report' } });
  });
});

describe('report:export-csv', () => {
  it('nimmt eine gültige Nutzlast an', () => {
    expect(validateReportCsvExport(csv)).toEqual({ ok: true, value: csv });
  });

  it('lehnt unbekannte Felder, falschen Dialekt und ungleiche Zeilen ab', () => {
    expect(validateReportCsvExport({ ...csv, text: 'a;b' })).toMatchObject(failed);
    expect(validateReportCsvExport({ ...csv, table: { ...csv.table, footer: [] } })).toMatchObject(
      failed,
    );
    expect(validateReportCsvExport({ ...csv, dialect: 'tsv' })).toMatchObject(failed);
    expect(validateReportCsvExport({ ...csv, dialect: undefined })).toMatchObject(failed);
    expect(
      validateReportCsvExport({ ...csv, table: { header: ['a', 'b'], rows: [['1']] } }),
    ).toMatchObject(failed);
    expect(
      validateReportCsvExport({ ...csv, table: { header: ['a'], rows: [[1]] } }),
    ).toMatchObject(failed);
  });

  it('lehnt eine Riesennutzlast ab (Zelle zu lang)', () => {
    const table = { header: ['a'], rows: [['x'.repeat(20_000)]] };
    expect(validateReportCsvExport({ ...csv, table })).toMatchObject(failed);
  });
});

describe('report-preferences:*', () => {
  it('get ohne Nutzlast, set nur mit bekanntem Dialekt', () => {
    const v = reportPreferencesRequestValidators;
    expect(v['report-preferences:get'](undefined)).toMatchObject({ ok: true });
    expect(v['report-preferences:get']({ x: 1 })).toMatchObject(failed);
    expect(v['report-preferences:set']({ csvDialect: 'rfc4180' })).toEqual({
      ok: true,
      value: { csvDialect: 'rfc4180' },
    });
    expect(v['report-preferences:set']({ csvDialect: 'tsv' })).toMatchObject(failed);
    expect(v['report-preferences:set']({ csvDialect: 'excelDe', x: 1 })).toMatchObject(failed);
  });
});
