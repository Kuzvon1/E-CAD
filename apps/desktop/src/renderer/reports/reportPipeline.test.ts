import { computeConnectivity, createDocumentState } from '@ecad/core';
import type {
  DocumentState,
  ReportTarget,
  TerminalPlanModel,
  TerminalPlanRow,
  TerminalPlanStrip,
} from '@ecad/core/contracts';
import { buildGoldenTerminalCableDocument } from '@ecad/core/test-support';
import { validateCsvExportRequest, validatePdfExportRequest } from '@ecad/io';
import { describe, expect, it } from 'vitest';
import {
  buildCsvExportRequest,
  buildPdfExportRequest,
  buildReportPreview,
  buildSchematicPdfRequest,
  reportFilterOptions,
  reportSceneContext,
  suggestedReportName,
  type ReportInput,
} from './reportPipeline';
import { reportModelBuilders, type ReportModelBuilders } from './reportModels';

function goldenState(): DocumentState {
  const r = createDocumentState(buildGoldenTerminalCableDocument());
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const state = goldenState();
const input: ReportInput = {
  state,
  connectivity: computeConnectivity(state),
  projectInfo: {
    projectId: 'p',
    name: 'Förderband',
    description: '',
    createdAt: '',
    modifiedAt: '',
    createdWithAppVersion: '',
  },
  language: 'de',
  translate: (key) => `ui:${key}`,
};

const target = (text: string): ReportTarget => ({
  text,
  cable: null,
  core: null,
  connectionNumber: '',
  pathReference: '',
});

function row(position: number, name: string): TerminalPlanRow {
  return {
    position,
    entryId: `e${String(position)}`,
    kind: 'terminal',
    name,
    level: 1,
    typeName: 'DK2,5',
    accessory: null,
    label: '',
    external: [target('-K1:1')],
    internal: [],
    bridge: null,
    pathReference: '/1.1',
  };
}

function strip(designation: string, rows: number): TerminalPlanStrip {
  return {
    stripId: designation,
    deviceId: designation,
    kind: 'terminalStrip',
    designation,
    description: '',
    rows: Array.from({ length: rows }, (_, i) => row(i + 1, String(i + 1))),
    warnings: [],
  };
}

/** Zwei Leisten: -X1 mit vielen Zeilen (mehrere Seiten), -X2 mit einer Zeile. */
const syntheticModel: TerminalPlanModel = {
  kind: 'terminalPlan',
  strips: [strip('=A1+S1-X1', 120), strip('=A1+S1-X2', 1)],
};
const builders: ReportModelBuilders = {
  ...reportModelBuilders,
  terminalPlan: () => syntheticModel,
};

describe('reportPipeline', () => {
  it('Vorschau: Seiten mit Rahmen und Berichtsinhalt, Seitenkennung aus dem Seitenmodell', () => {
    const preview = buildReportPreview(input, { kind: 'terminalPlan', deviceIds: null, builders });
    expect(preview.pages.length).toBeGreaterThan(2);
    expect(preview.pages).toHaveLength(preview.layouts.length);
    expect(preview.pages[0]?.pageId).toBe('report:terminalPlan:1');
    expect(preview.pages[0]?.items.some((i) => i.source.type === 'frame')).toBe(true);
    expect(preview.pages[0]?.items.some((i) => i.source.type === 'report')).toBe(true);
    expect(preview.table.title).toBe('Klemmenplan');
  });

  it('Lesezeichen je Leiste auf der ersten Seite der Leiste; PDF-Anfrage besteht die io-Prüfung', () => {
    const preview = buildReportPreview(input, { kind: 'terminalPlan', deviceIds: null, builders });
    const request = buildPdfExportRequest(input, preview);
    expect(request.bookmarks).toHaveLength(2);
    expect(request.bookmarks[0]).toMatchObject({ pageIndex: 0 });
    expect(request.bookmarks[0]?.title).toContain('=A1+S1-X1');
    expect(request.bookmarks[1]?.pageIndex).toBe(preview.pages.length - 1);
    expect(request.bookmarks[1]?.title).toContain('=A1+S1-X2');
    expect(request.title).toBe('Klemmenplan – Förderband');
    expect(request.suggestedName).toBe('Klemmenplan_Förderband');
    expect(validatePdfExportRequest(request).ok).toBe(true);
  });

  it('Beispielprojekt Kabelplan: eine Seite je Kabel, Lesezeichen je Kabel, Filter auf ein Kabel', () => {
    const preview = buildReportPreview(input, { kind: 'cablePlan', deviceIds: null });
    expect(preview.pages).toHaveLength(3);
    const bookmarks = buildPdfExportRequest(input, preview).bookmarks;
    expect(bookmarks.map((b) => b.pageIndex)).toEqual([0, 1, 2]);
    expect(bookmarks[0]?.title).toContain('-W1');
    const w2 = reportFilterOptions(state, 'cablePlan')[1];
    if (w2 === undefined) throw new Error('W2 fehlt');
    const one = buildReportPreview(input, { kind: 'cablePlan', deviceIds: [w2.deviceId] });
    expect(one.pages).toHaveLength(1);
    expect(one.layouts[0]?.title).toContain('-W2');
  });

  it('leerer Bericht: eine Seite mit Hinweis, ein Lesezeichen', () => {
    const empty: ReportModelBuilders = {
      ...reportModelBuilders,
      cablePlan: () => ({ kind: 'cablePlan', cables: [] }),
    };
    const preview = buildReportPreview(input, {
      kind: 'cablePlan',
      deviceIds: null,
      builders: empty,
    });
    expect(preview.pages).toHaveLength(1);
    expect(buildPdfExportRequest(input, preview).bookmarks).toEqual([
      { title: 'Kabelplan', pageIndex: 0 },
    ]);
  });

  it('CSV: Dezimaltrennzeichen und Dialekt aus der App-Einstellung, Gruppenspalte je Zeile', () => {
    const de = buildCsvExportRequest(
      input,
      { kind: 'terminalPlan', deviceIds: null, builders },
      'excelDe',
    );
    expect(de.dialect).toBe('excelDe');
    expect(de.table.header[0]).toBe('Klemmenleiste');
    expect(de.table.rows).toHaveLength(121);
    expect(de.table.rows[0]?.[0]).toBe('=A1+S1-X1');
    expect(de.table.rows[0]).toContain('DK2,5');
    expect(validateCsvExportRequest(de).ok).toBe(true);
    const std = buildCsvExportRequest(
      input,
      { kind: 'connectionList', deviceIds: null },
      'rfc4180',
    );
    expect(std).toMatchObject({ dialect: 'rfc4180', suggestedName: 'Verbindungsliste_Förderband' });
  });

  it('P2: Schaltplanseiten als PDF – eine Seite und ein Lesezeichen je Schaltplanseite', () => {
    const request = buildSchematicPdfRequest(input, 'Schaltplan');
    expect(request.pages).toHaveLength(2);
    expect(request.bookmarks.map((b) => b.pageIndex)).toEqual([0, 1]);
    expect(request.bookmarks[0]?.title).toContain('Hauptstrom');
    expect(request.bookmarks[1]?.title).toContain('Steuerung');
    expect(request.suggestedName).toBe('Schaltplan_Förderband');
    expect(validatePdfExportRequest(request).ok).toBe(true);
  });

  it('Filter wird an die Modellbildung durchgereicht (nicht bei der Verbindungsliste)', () => {
    const seen: unknown[] = [];
    const spy: ReportModelBuilders = {
      terminalPlan: (_ctx, filter) => {
        seen.push(filter);
        return { kind: 'terminalPlan', strips: [] };
      },
      cablePlan: (_ctx, filter) => {
        seen.push(filter);
        return { kind: 'cablePlan', cables: [] };
      },
      connectionList: () => ({ kind: 'connectionList', rows: [], warnings: [] }),
    };
    buildReportPreview(input, { kind: 'terminalPlan', deviceIds: ['d1'], builders: spy });
    buildReportPreview(input, { kind: 'cablePlan', deviceIds: null, builders: spy });
    expect(seen).toEqual([{ deviceIds: ['d1'] }, undefined]);
  });

  it('Schriftfeld page.kind aus dem Berichtskatalog, übrige Schlüssel über die Oberfläche', () => {
    const scene = reportSceneContext(input);
    expect(scene.translate('reportKinds.cablePlan')).toBe('Kabelplan');
    expect(
      reportSceneContext({ ...input, language: 'en' }).translate('reportKinds.terminalPlan'),
    ).toBe('Terminal diagram');
    expect(scene.translate('titleBlock.labels.drawn')).toBe('ui:titleBlock.labels.drawn');
  });

  it('Dateinamenvorschlag ohne unzulässige Zeichen', () => {
    const table = { title: 'Klemmenplan' } as Parameters<typeof suggestedReportName>[0];
    expect(suggestedReportName(table, 'Anlage: 1/2')).toBe('Klemmenplan_Anlage_ 1_2');
    expect(suggestedReportName(table, null)).toBe('Klemmenplan');
    expect(suggestedReportName(table, 'x'.repeat(200))).toHaveLength(100);
  });

  it('Auswahlliste: Leisten bzw. Kabel des Beispielprojekts, natürlich sortiert', () => {
    expect(reportFilterOptions(state, 'terminalPlan').map((o) => o.label)).toEqual([
      '=A1+M1-X10',
      '=A1+S1-X1',
      '=A1+S1-X2',
      '=A1+S1-X3',
    ]);
    expect(reportFilterOptions(state, 'cablePlan').map((o) => o.label)).toEqual([
      '=A1+S1-W1',
      '=A1+S1-W2',
      '=A1+S1-W3',
    ]);
    expect(reportFilterOptions(state, 'connectionList')).toEqual([]);
  });
});
