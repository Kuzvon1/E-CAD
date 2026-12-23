import { approximateTextMetrics, CsvDialectDefinitions, localizeWithDictionary } from '@ecad/core';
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
import { nameWithLanguage, type OutputDocument } from '../translations/outputDocument';
import { safeCompare } from './revisionLogic';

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
  /** M10: Sprachsicht des aktuellen Projekts für Schriftfeld und feste Texte. */
  readonly output?: OutputDocument | undefined;
}

/**
 * Vergleich in der Ausgabesprache. WAS sich geändert hat, bestimmen immer die Originaltexte (zwei verschiedene
 * Texte mit gleicher Übersetzung bleiben eine Änderung); Bezeichnungen und Werte werden aus den Sprachsichten
 * beider Stände genommen, übersetzt mit dem heutigen Wörterbuch.
 */
export function inOutputLanguage(source: ComparisonExport): ComparisonExport {
  const { output, projectInfo, comparison } = source;
  const code = output?.code ?? null;
  if (output === undefined || code === null || projectInfo === null) return source;
  const dictionary = {
    source: output.state.settings.languages.source,
    translations: [...output.translations],
  };
  if (code === dictionary.source) return source;
  const view = (state: DocumentState): DocumentState =>
    localizeWithDictionary(state, projectInfo, code, dictionary).state;
  const before = view(source.before);
  const after = view(source.after);
  // core ordnet je Entität zu: Jede Zeile behält die Werte ihrer eigenen Klemme, ihres Kanals, ihrer Ader.
  const shown = safeCompare(source.before, source.after, undefined, { before, after });
  const translated = new Map((shown?.changes ?? []).map((c) => [`${c.subject}:${c.subjectId}`, c]));
  const changes = comparison.changes.map((change) => {
    const other = translated.get(`${change.subject}:${change.subjectId}`);
    // Nicht sicher zugeordnet (oder Projektangaben): das Original bleibt stehen.
    return other?.fields.length === change.fields.length
      ? { ...change, designation: other.designation, fields: other.fields }
      : change;
  });
  const titles = new Map((shown?.pages ?? []).map((p) => [p.pageId, p.title]));
  const pages = comparison.pages.map((p) => ({ ...p, title: titles.get(p.pageId) ?? p.title }));
  return { ...source, before, after, comparison: { ...comparison, changes, pages } };
}

/** Vergleich als PDF (Berichtsseiten), CSV (Dialekt der App) oder XLSX. */
export async function exportComparison(
  api: ComparisonApi,
  source: ComparisonExport,
  format: ComparisonFormat,
): Promise<EcadResult<unknown>> {
  const { output } = source;
  const language = output?.language ?? source.language;
  const projectInfo = output?.projectInfo ?? source.projectInfo;
  const frame = output?.state ?? source.after;
  const model = buildRevisionComparison(inOutputLanguage(source));
  const table = (decimalSeparator: ',' | '.'): ReportTable =>
    formatReportTable(model, { language, decimalSeparator });
  const input: ReportInput = {
    state: frame,
    connectivity: source.connectivity,
    projectInfo,
    language,
    textLanguage: output?.textLanguage,
    translate: source.translate,
  };
  const name = (built: ReportTable): string =>
    nameWithLanguage(
      suggestedReportName(built, source.projectInfo?.name ?? null),
      output?.code ?? null,
    );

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
  const built = table(pageDecimalSeparator(language));
  if (format === 'xlsx') {
    return api.exchange.exportXlsx({
      sheet: reportTableToXlsx(built),
      suggestedName: name(built),
    });
  }
  const layouts = layoutReportPages(built, {
    state: frame,
    settings: frame.settings.reports,
    metrics: approximateTextMetrics,
  });
  const scene = reportSceneContext(input);
  const request = buildPdfExportRequest(input, {
    kind: 'revisionComparison',
    table: built,
    layouts,
    pages: layouts.map((page) => buildReportPageDisplayList(page, scene)),
  });
  return api.reports.exportPdf({
    ...request,
    suggestedName: nameWithLanguage(request.suggestedName, output?.code ?? null),
  });
}
