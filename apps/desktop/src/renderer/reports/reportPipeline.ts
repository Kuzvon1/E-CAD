import {
  approximateTextMetrics,
  createStateDesignationFormatter,
  CsvDialectDefinitions,
  getOrderedPages,
  ReportExportLimits,
} from '@ecad/core';
import type {
  ConnectivityModel,
  CsvDialect,
  DocumentState,
  EntityId,
  Language,
  PageDisplayList,
  PdfBookmark,
  ProjectInfo,
  ReportCsvExportRequest,
  ReportKind,
  ReportModel,
  ReportPageLayout,
  ReportPdfExportRequest,
  ReportSceneContext,
  ReportTable,
  TextMetricsProvider,
} from '@ecad/core/contracts';
import { buildPageDisplayList, buildReportPageDisplayList } from '@ecad/render';
import { pageLabelMap } from '../flows/pageLabels';
import {
  createReportBuildContext,
  formatReportTable,
  layoutReportPages,
  reportTableToCsv,
  reportText,
} from '@ecad/reports';
import { reportModelBuilders, type ReportModelBuilders } from './reportModels';

/**
 * Berichtspipeline im Renderer (ADR 0032/0033): Modell → Tabelle → Seiten → Display-Listen und daraus
 * die Export-Anfragen. Rein (ohne React), damit Vorschau, Export und Tests dieselben Werte nutzen.
 */

export interface ReportInput {
  readonly state: DocumentState;
  readonly connectivity: ConnectivityModel;
  readonly projectInfo: ProjectInfo | null;
  readonly language: Language;
  /** Übersetzer der Oberfläche für Vorlagen-Beschriftungen (`TemplateGraphic.labelKey`). */
  readonly translate: (key: string) => string;
}

export interface ReportOptions {
  readonly kind: ReportKind;
  /** Nur diese Leisten/Kabel (Device-IDs); `null` = alle. Für die Verbindungsliste ohne Wirkung. */
  readonly deviceIds: readonly EntityId[] | null;
  readonly builders?: ReportModelBuilders;
  readonly metrics?: TextMetricsProvider;
}

/** Dezimaltrennzeichen der Seitenansicht (Vorschau/PDF) nach Berichtssprache. */
export function pageDecimalSeparator(language: Language): ',' | '.' {
  return language === 'de' ? ',' : '.';
}

export function buildReportModel(input: ReportInput, options: ReportOptions): ReportModel {
  const builders = options.builders ?? reportModelBuilders;
  const ctx = createReportBuildContext(input.state, input.connectivity);
  const filter = options.deviceIds === null ? undefined : { deviceIds: options.deviceIds };
  switch (options.kind) {
    case 'terminalPlan':
      return builders.terminalPlan(ctx, filter);
    case 'cablePlan':
      return builders.cablePlan(ctx, filter);
    case 'connectionList':
      return builders.connectionList(ctx);
    case 'billOfMaterials':
    case 'deviceList':
    case 'tableOfContents':
    case 'coverSheet':
      // M6: T11 (Berichtsfenster für Artikelberichte)
      throw new Error(`Berichtsart ${options.kind} noch nicht im Berichtsfenster (M6: T11)`);
  }
}

/**
 * Übersetzer der Berichtsseite: `reportKinds.<kind>` (Schriftfeld `page.kind`) aus dem Berichtskatalog in
 * Berichtssprache, alles andere (Vorlagen-Beschriftungen) über die Oberfläche.
 */
export function reportSceneContext(input: ReportInput): ReportSceneContext {
  const projectInfo: ProjectInfo = input.projectInfo ?? {
    projectId: '',
    name: '',
    description: '',
    createdAt: '',
    modifiedAt: '',
    createdWithAppVersion: '',
  };
  return {
    state: input.state,
    projectInfo,
    language: input.language,
    translate: (key) => {
      const kind = /^reportKinds\.(\w+)$/.exec(key)?.[1];
      return kind === undefined
        ? input.translate(key)
        : reportText(input.language, `titles.${kind}`);
    },
  };
}

export interface ReportPreview {
  readonly kind: ReportKind;
  readonly table: ReportTable;
  readonly layouts: readonly ReportPageLayout[];
  readonly pages: readonly PageDisplayList[];
}

function layout(input: ReportInput, table: ReportTable, metrics: TextMetricsProvider) {
  return layoutReportPages(table, {
    state: input.state,
    settings: input.state.settings.reports,
    metrics,
  });
}

/** Tabelle, Seitenmodell und Display-Listen für Vorschau und PDF. */
export function buildReportPreview(input: ReportInput, options: ReportOptions): ReportPreview {
  const metrics = options.metrics ?? approximateTextMetrics;
  const model = buildReportModel(input, options);
  const table = formatReportTable(model, {
    language: input.language,
    decimalSeparator: pageDecimalSeparator(input.language),
  });
  const layouts = layout(input, table, metrics);
  const scene = reportSceneContext(input);
  return {
    kind: options.kind,
    table,
    layouts,
    pages: layouts.map((page) => buildReportPageDisplayList(page, scene)),
  };
}

// eslint-disable-next-line no-control-regex -- Steuerzeichen sind in Dateinamen ungültig
const InvalidNameChars = /[\\/:*?"<>|\u0000-\u001f]/g;
const SuggestedNameRe = new RegExp(ReportExportLimits.suggestedNamePattern);

/** Dateinamenvorschlag `Klemmenplan_<Projekt>` (ungültige Zeichen → `_`, höchstens 100 Zeichen). */
export function suggestedReportName(table: ReportTable, projectName: string | null): string {
  const project = (projectName ?? '').trim();
  return safeFileName(project === '' ? table.title : `${table.title}_${project}`);
}

/**
 * Lesezeichen je Leiste/Kabel auf der ersten Seite der Gruppe. Klemmen-/Kabelplan beginnen jede Gruppe
 * auf einer neuen Seite (ADR 0032), daher ergibt das Seitenlayout je Gruppe die Seitenzahl. Die
 * Verbindungsliste (eine Gruppe) bekommt ein Lesezeichen mit dem Berichtstitel.
 */
export function reportBookmarks(
  input: ReportInput,
  preview: ReportPreview,
  metrics: TextMetricsProvider = approximateTextMetrics,
): PdfBookmark[] {
  const { table } = preview;
  if (preview.pages.length === 0) return [];
  if (table.kind === 'connectionList' || table.groups.length <= 1) {
    const title = table.groups[0]?.title ?? '';
    return [{ title: title === '' ? table.title : title, pageIndex: 0 }];
  }
  const bookmarks: PdfBookmark[] = [];
  let pageIndex = 0;
  for (const group of table.groups) {
    if (pageIndex >= preview.pages.length) break;
    bookmarks.push({ title: (group.title || group.key).slice(0, 500), pageIndex });
    pageIndex += layout(input, { ...table, groups: [group] }, metrics).length;
  }
  return bookmarks;
}

export function buildPdfExportRequest(
  input: ReportInput,
  preview: ReportPreview,
): ReportPdfExportRequest {
  const project = input.projectInfo?.name ?? null;
  const title =
    project === null || project === ''
      ? preview.table.title
      : `${preview.table.title} – ${project}`;
  return {
    pages: preview.pages,
    title: title.slice(0, ReportExportLimits.titleMaxLength),
    bookmarks: reportBookmarks(input, preview),
    suggestedName: suggestedReportName(preview.table, project),
  };
}

/** CSV: Tabelle mit dem Dezimaltrennzeichen des Dialekts; Main serialisiert (io `serializeCsv`). */
export function buildCsvExportRequest(
  input: ReportInput,
  options: ReportOptions,
  dialect: CsvDialect,
): ReportCsvExportRequest {
  const model = buildReportModel(input, options);
  const table = formatReportTable(model, {
    language: input.language,
    decimalSeparator: CsvDialectDefinitions[dialect].decimalSeparator,
  });
  return {
    table: reportTableToCsv(table),
    dialect,
    suggestedName: suggestedReportName(table, input.projectInfo?.name ?? null),
  };
}

export interface ReportFilterOption {
  readonly deviceId: EntityId;
  readonly label: string;
}

/** Auswahlliste (Leisten bzw. Kabel) nach Kennzeichen natürlich sortiert; Verbindungsliste: leer. */
export function reportFilterOptions(state: DocumentState, kind: ReportKind): ReportFilterOption[] {
  if (kind === 'connectionList') return [];
  const format = createStateDesignationFormatter(state);
  const deviceIds =
    kind === 'terminalPlan'
      ? [...state.terminalStrips.values()].map((s) => s.deviceId)
      : [...state.cables.values()].map((c) => c.deviceId);
  const options: ReportFilterOption[] = [];
  for (const deviceId of deviceIds) {
    const device = state.devices.get(deviceId);
    if (device === undefined) continue;
    options.push({ deviceId, label: format(device, { mode: 'full' }) });
  }
  const collator = new Intl.Collator('de', { numeric: true });
  return options.sort((a, b) => collator.compare(a.label, b.label));
}

function safeFileName(raw: string): string {
  const name = raw.replace(InvalidNameChars, '_').slice(0, 100).trim();
  return SuggestedNameRe.test(name) ? name : 'report';
}

/**
 * P2: Schaltplanseiten des Projekts als PDF über denselben Kanal (ohne Lesezeichenbaum: ein Lesezeichen je
 * Seite mit Seitenkennung und Titel). Druckausgabe (`purpose: 'print'`), Seitenreihenfolge wie im
 * Seitenbaum. `title`: übersetzter Dokumenttitel (z. B. „Schaltplan“).
 */
export function buildSchematicPdfRequest(
  input: ReportInput,
  title: string,
): ReportPdfExportRequest {
  const projectInfo = reportSceneContext(input).projectInfo;
  const labels = pageLabelMap(input.state);
  const ordered = getOrderedPages(input.state);
  const pages = ordered.map((page) =>
    buildPageDisplayList(page.id, {
      state: input.state,
      projectInfo,
      translate: input.translate,
      language: input.language,
      purpose: 'print',
    }),
  );
  const bookmarks = ordered.map((page, pageIndex) => {
    const label = labels.get(page.id) ?? String(page.number);
    return { title: `${label} ${page.title}`.trim().slice(0, 500), pageIndex };
  });
  const project = input.projectInfo?.name.trim() ?? '';
  return {
    pages,
    title: (project === '' ? title : `${title} – ${project}`).slice(
      0,
      ReportExportLimits.titleMaxLength,
    ),
    bookmarks,
    suggestedName: safeFileName(project === '' ? title : `${title}_${project}`),
  };
}
