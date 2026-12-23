import { approximateTextMetrics, CsvDialectDefinitions } from '@ecad/core';
import type {
  ConnectivityModel,
  CsvDialect,
  DocumentState,
  EcadExchangeApi,
  EcadReportApi,
  EcadSettingsApi,
  EcadResult,
  Language,
  ProjectInfo,
  ReportTable,
  RevisionComparison,
} from '@ecad/core/contracts';
import {
  buildRevisionComparison,
  formatReportTable,
  layoutReportPages,
  reportTableToCsv,
  reportTableToXlsx,
} from '@ecad/reports';
import { buildReportPageDisplayList } from '@ecad/render';
import {
  buildPdfExportRequest,
  pageDecimalSeparator,
  reportSceneContext,
  suggestedReportName,
  type ReportInput,
} from '../reports/reportPipeline';

export const ComparisonFormats = ['pdf', 'csv', 'xlsx'] as const;
export type ComparisonFormat = (typeof ComparisonFormats)[number];

export interface ComparisonApi {
  readonly reports: Pick<EcadReportApi, 'exportPdf' | 'exportCsv'>;
  readonly exchange: Pick<EcadExchangeApi, 'exportXlsx'>;
  readonly settings: Pick<EcadSettingsApi, 'get'>;
}

export interface ComparisonExport {
  readonly before: DocumentState;
  readonly after: DocumentState;
  readonly beforeLabel: string;
  readonly afterLabel: string;
  readonly comparison: RevisionComparison;
  readonly connectivity: ConnectivityModel;
  readonly projectInfo: ProjectInfo | null;
  readonly language: Language;
  readonly translate: (key: string) => string;
}

/** Vergleich als PDF (Berichtsseiten), CSV (Dialekt der App) oder XLSX. */
export async function exportComparison(
  api: ComparisonApi,
  source: ComparisonExport,
  format: ComparisonFormat,
): Promise<EcadResult<unknown>> {
  const model = buildRevisionComparison(source);
  const table = (decimalSeparator: ',' | '.'): ReportTable =>
    formatReportTable(model, { language: source.language, decimalSeparator });
  const input: ReportInput = {
    state: source.after,
    connectivity: source.connectivity,
    projectInfo: source.projectInfo,
    language: source.language,
    translate: source.translate,
  };
  const name = (built: ReportTable): string =>
    suggestedReportName(built, source.projectInfo?.name ?? null);

  if (format === 'csv') {
    const settings = await api.settings.get();
    const dialect: CsvDialect = settings.ok ? settings.value.csvDialect : 'excelDe';
    const built = table(CsvDialectDefinitions[dialect].decimalSeparator);
    return api.reports.exportCsv({
      table: reportTableToCsv(built),
      dialect,
      suggestedName: name(built),
    });
  }
  const built = table(pageDecimalSeparator(source.language));
  if (format === 'xlsx') {
    return api.exchange.exportXlsx({
      sheet: reportTableToXlsx(built),
      suggestedName: name(built),
    });
  }
  const layouts = layoutReportPages(built, {
    state: source.after,
    settings: source.after.settings.reports,
    metrics: approximateTextMetrics,
  });
  const scene = reportSceneContext(input);
  return api.reports.exportPdf(
    buildPdfExportRequest(input, {
      kind: 'revisionComparison',
      table: built,
      layouts,
      pages: layouts.map((page) => buildReportPageDisplayList(page, scene)),
    }),
  );
}
