import {
  computeConnectivity,
  createDocumentEditor,
  createDocumentState,
  reportDefinitionCommandFactories,
} from '@ecad/core';
import type { CsvTable, DocumentState, ReportKind } from '@ecad/core/contracts';
import { buildGoldenPlcDocument } from '@ecad/core/test-support';
import { validateCsvExportRequest, validatePdfExportRequest } from '@ecad/io';
import { getBuiltinReportTemplate } from '@ecad/reports';
import { describe, expect, it } from 'vitest';
import busGolden from '../../../../../packages/core/test/fixtures/m7/foerderband.bus-nodes.expected.json';
import addressGolden from '../../../../../packages/core/test/fixtures/m7/foerderband.plc-addresses.expected.json';
import assignmentGolden from '../../../../../packages/core/test/fixtures/m7/foerderband.plc-assignment.expected.json';
import {
  buildCsvExportRequest,
  buildPdfExportRequest,
  buildReportPreview,
  buildTemplatePreviewTable,
  hasReportFilter,
  reportFilterOptions,
  type ReportInput,
} from './reportPipeline';
import { ReportPageService } from './ReportPageService';

function plcState(): DocumentState {
  const r = createDocumentState(buildGoldenPlcDocument());
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const state = plcState();
const input: ReportInput = {
  state,
  connectivity: computeConnectivity(state),
  projectInfo: null,
  language: 'de',
  translate: (key) => key,
};

const kinds = [
  ['plcAssignmentList', assignmentGolden, 'SPS-Belegungsliste'],
  ['plcAddressOverview', addressGolden, 'Adressübersicht'],
  ['busNodeList', busGolden, 'Busteilnehmer'],
] as const;

describe('SPS-Berichte im Berichtsfenster', () => {
  it.each(kinds)('%s: CSV wie Golden, Vorschau und PDF gültig', (kind, golden, title) => {
    const csv = buildCsvExportRequest(input, { kind, deviceIds: null }, 'excelDe');
    expect(csv.table).toEqual(golden satisfies CsvTable);
    expect(validateCsvExportRequest(csv).ok).toBe(true);

    const preview = buildReportPreview(input, { kind, deviceIds: null });
    expect(preview.pages.length).toBeGreaterThan(0);
    expect(preview.table.title).toBe(title);
    const pdf = buildPdfExportRequest(input, preview);
    expect(validatePdfExportRequest(pdf).ok).toBe(true);
    for (const bookmark of pdf.bookmarks) {
      expect(bookmark.pageIndex).toBeLessThan(preview.pages.length);
    }
  });

  it('Belegungsliste: eine Seite und ein Lesezeichen je Baugruppe', () => {
    const preview = buildReportPreview(input, { kind: 'plcAssignmentList', deviceIds: null });
    expect(preview.pages).toHaveLength(4);
    expect(buildPdfExportRequest(input, preview).bookmarks.map((b) => b.pageIndex)).toEqual([
      0, 1, 2, 3,
    ]);
  });

  it('Auswahl gibt es nur bei der Belegungsliste (Baugruppen)', () => {
    expect(hasReportFilter('plcAssignmentList')).toBe(true);
    const options = reportFilterOptions(state, 'plcAssignmentList');
    expect(options.map((o) => o.label)).toEqual([
      '=A1+M1-A5',
      '=A1+S1-A1',
      '=A1+S1-A2',
      '=A1+S1-A3',
      '=A1+S1-A4',
    ]);
    for (const kind of ['plcAddressOverview', 'busNodeList'] as readonly ReportKind[]) {
      expect(hasReportFilter(kind)).toBe(false);
      expect(reportFilterOptions(state, kind)).toEqual([]);
    }

    const a2 = options.find((o) => o.label === '=A1+S1-A2');
    const deviceIds = [a2?.deviceId ?? ''];
    const csv = buildCsvExportRequest(input, { kind: 'plcAssignmentList', deviceIds }, 'excelDe');
    expect(csv.table.rows).toHaveLength(8);
    const preview = buildReportPreview(input, { kind: 'plcAssignmentList', deviceIds });
    expect(preview.pages).toHaveLength(1);
  });

  it.each(kinds)('%s: Vorschau des Vorlagen-Editors', (kind, golden) => {
    const template = getBuiltinReportTemplate(kind, 'de');
    const table = buildTemplatePreviewTable(input, template);
    expect(table?.groups.flatMap((g) => g.rows)).toHaveLength(golden.rows.length);
  });

  it('Definitionen: der Aktualisierungsdienst rechnet die SPS-Berichte', () => {
    let id = 0;
    const editor = createDocumentEditor(plcState(), {
      generateId: () => `00000000-0000-4000-8000-${String(++id).padStart(12, '0')}`,
    });
    for (const [kind] of kinds) {
      const created = editor.execute(
        reportDefinitionCommandFactories.createDefinition({
          reportKind: kind,
          section: 'back',
          title: '',
          templateId: null,
          filter: {},
          pageFormat: null,
          orientation: null,
          frameTemplateId: null,
          designationPrefix: '',
        }),
      );
      expect(created.ok).toBe(true);
    }
    const next = editor.getState();
    const service = new ReportPageService({
      source: {
        subscribe: () => () => undefined,
        onStateDelta: () => () => undefined,
        state: next,
        connectivity: computeConnectivity(next),
        generation: 0,
      },
      getContext: () => ({ projectInfo: null, language: 'de' }),
    });
    service.recompute();
    const designations = [...(service.getSnapshot().set?.pages.values() ?? [])].flatMap((pages) =>
      pages.map((p) => p.designation),
    );
    expect(designations.sort()).toEqual(
      ['ADR/1', 'BUS/1', 'SPS/1', 'SPS/2', 'SPS/3', 'SPS/4'].sort(),
    );
    service.dispose();
  });
});
