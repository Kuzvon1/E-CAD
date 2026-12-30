import {
  approximateTextMetrics,
  computeConnectionsSteps,
  createStateDesignationFormatter,
  CsvDialectDefinitions,
  getOrderedPages,
  ReportExportLimits,
} from '@ecad/core';
import type {
  AnyReportKind,
  ArticleReportBuildContext,
  ProjectPageOrder,
  ReportDefinition,
  ReportTemplateBody,
  ConnectivityModel,
  CsvDialect,
  DocumentState,
  EntityId,
  Language,
  Page,
  PageDisplayList,
  PdfBookmark,
  ProjectInfo,
  ReportCsvExportRequest,
  ReportKind,
  ReportModel,
  ReportPageLayout,
  ReportPageSet,
  ReportPdfExportRequest,
  ReportSceneContext,
  ReportTable,
  TextMetricsProvider,
} from '@ecad/core/contracts';
import { buildPageDisplayList, buildReportPageDisplayList } from '@ecad/render';
import { pageLabelMap } from '../flows/pageLabels';
import {
  buildReportPagesSteps,
  cablePlanSteps,
  connectionListSteps,
  createReportBuildContext,
  definitionTableSteps,
  drain,
  extendBuildContext,
  formatReportTable,
  formatReportTableSteps,
  lazyArticleUsages,
  layoutReportPages,
  layoutTemplateTableSteps,
  preparedBuild,
  reportTableToCsv,
  reportText,
  terminalPlanSteps,
  type Steps,
} from '@ecad/reports';
import { reportModelBuilders, type ReportModelBuilders } from './reportModels';
import {
  builtinTemplate,
  buildTemplateTable,
  reportBackend,
  type ReportBackend,
} from './reportBackend';

/**
 * Berichtspipeline im Renderer (ADR 0032/0033): Modell → Tabelle → Seiten → Display-Listen und daraus
 * die Export-Anfragen. Rein (ohne React), damit Vorschau, Export und Tests dieselben Werte nutzen.
 */

export interface ReportInput {
  readonly state: DocumentState;
  readonly connectivity: ConnectivityModel;
  readonly projectInfo: ProjectInfo | null;
  readonly language: Language;
  /** M10: Sprache von Revisionsdatum und -status, nur bei gewählter Ausgabesprache. */
  readonly textLanguage?: Language | undefined;
  /** Übersetzer der Oberfläche für Vorlagen-Beschriftungen (`TemplateGraphic.labelKey`). */
  readonly translate: (key: string) => string;
  /** M6 (optional): Seitenreihenfolge des Projekts inkl. Berichtsseiten (Blattnummern, Inhaltsverzeichnis). */
  readonly pageOrder?: ProjectPageOrder | undefined;
}

export interface ReportOptions {
  readonly kind: ReportKind;
  /** Nur diese Leisten/Kabel (Device-IDs); `null` = alle. Für die Verbindungsliste ohne Wirkung. */
  readonly deviceIds: readonly EntityId[] | null;
  readonly builders?: ReportModelBuilders;
  readonly metrics?: TextMetricsProvider;
  /** M6: Berichtsfunktionen für Artikelberichte (Standard: Anbindung an `@ecad/reports`). */
  readonly backend?: ReportBackend;
  /** M6: Vorlage der Art (Standard: mitgelieferte Standardvorlage der Art). */
  readonly template?: ReportTemplateBody;
}

/** Arten mit eigenem M5-Modell; alle übrigen (M6–M8) laufen über `buildDefinitionTable`. */
type ModelReportKind = 'terminalPlan' | 'cablePlan' | 'connectionList';

export function isDefinitionKind(kind: ReportKind): kind is Exclude<ReportKind, ModelReportKind> {
  return kind !== 'terminalPlan' && kind !== 'cablePlan' && kind !== 'connectionList';
}

/** Kontext der Artikel- und SPS-Berichte (Verwendungen der aktiven Variante, Seitenreihenfolge, Projektdaten). */
export function buildArticleContext(
  input: ReportInput,
  backend: ReportBackend,
): ArticleReportBuildContext {
  const base = createReportBuildContext(input.state, input.connectivity);
  const variant = input.state.settings.articles.activeVariant;
  const pageOrder: ProjectPageOrder = input.pageOrder ??
    backend.buildProjectPageOrder?.(input.state, new Map()) ?? { entries: [] };
  return extendBuildContext(base, {
    usages: lazyArticleUsages(input.state, variant),
    pageOrder,
    projectInfo: reportSceneContext(input).projectInfo,
    // M15: Sprungziele für das PDF; Bildschirm und CSV übergehen sie (ADR 0093).
    links: true,
  });
}

const PreviewDefinitionId = 'report-window-preview';

/**
 * Definition der Vorschau. Die Auswahl wirkt hier nur bei der Belegungsliste (Baugruppen); Adressübersicht
 * und Busteilnehmer kennen keine.
 */
function previewDefinition(
  kind: AnyReportKind,
  deviceIds: readonly EntityId[] | null = null,
): ReportDefinition {
  return {
    id: PreviewDefinitionId,
    reportKind: kind,
    section: 'back',
    sortIndex: 10,
    title: '',
    templateId: null,
    filter: kind === 'plcAssignmentList' && deviceIds !== null ? { deviceIds } : {},
    pageFormat: null,
    orientation: null,
    frameTemplateId: null,
    designationPrefix: '',
  };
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
    case 'plcAssignmentList':
    case 'plcAddressOverview':
    case 'busNodeList':
    case 'cabinetWiringList':
    case 'cabinetLabelList':
    case 'cabinetDuctList':
    case 'revisionList':
    case 'revisionComparison':
      // Laufen über `buildDefinitionReportTable` (Vorlage, `buildDefinitionTable`), nicht über Modelle.
      throw new Error(`Berichtsart ${options.kind} hat kein M5-Modell`);
  }
}

/**
 * Übersetzer der Berichtsseite: `reportKinds.<kind>` (Schriftfeld `page.kind`) aus dem Berichtskatalog in
 * Berichtssprache, alles andere (Vorlagen-Beschriftungen) über die Oberfläche.
 */
export function reportSceneContext(
  input: Pick<ReportInput, 'state' | 'projectInfo' | 'language' | 'translate'>,
): ReportSceneContext {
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

/** Tabelle, Seitenmodell und Display-Listen für Vorschau und PDF. */
export function buildReportPreview(input: ReportInput, options: ReportOptions): ReportPreview {
  return drain(buildReportPreviewSteps(input, options));
}

/**
 * `buildReportPreview` in Schritten (ADR 0076): Das Berichtsfenster steht bei großen Projekten nicht still.
 * Ergebnis wie am Stück.
 */
export function* buildReportPreviewSteps(
  input: ReportInput,
  options: ReportOptions,
): Steps<ReportPreview> {
  if (isDefinitionKind(options.kind)) {
    return yield* definitionPreviewSteps(input, options, options.kind);
  }
  const metrics = options.metrics ?? approximateTextMetrics;
  const model = yield* reportModelSteps(input, options);
  yield;
  const table = yield* formatReportTableSteps(model, {
    language: input.language,
    decimalSeparator: pageDecimalSeparator(input.language),
    links: true,
  });
  const layouts = yield* layoutTemplateTableSteps(table, {
    state: input.state,
    settings: input.state.settings.reports,
    metrics,
  });
  return {
    kind: options.kind,
    table,
    layouts,
    pages: yield* displayListSteps(input, layouts),
  };
}

function* displayListSteps(
  input: ReportInput,
  layouts: readonly ReportPageLayout[],
): Steps<PageDisplayList[]> {
  const scene = reportSceneContext(input);
  const pages: PageDisplayList[] = [];
  for (const page of layouts) {
    yield;
    pages.push(screenPage(buildReportPageDisplayList(page, scene)));
  }
  return pages;
}

/** Display-Liste ohne Sprünge: Am Bildschirm gibt es keine; das PDF baut seine Seiten aus den Layouts. */
export function screenPage(page: PageDisplayList): PageDisplayList {
  const { links: _links, ...shown } = page;
  return shown;
}

/** Modell der M5-Arten; mit den mitgelieferten Erzeugern in Schritten. */
function* reportModelSteps(input: ReportInput, options: ReportOptions): Steps<ReportModel> {
  if (options.builders !== undefined) return buildReportModel(input, options);
  const source = createReportBuildContext(input.state, input.connectivity);
  // Die Verbindungen zuerst in Schritten.
  const connections = yield* computeConnectionsSteps(input.state, input.connectivity);
  const ctx = extendBuildContext(source, { connections, links: true });
  const filter = options.deviceIds === null ? undefined : { deviceIds: options.deviceIds };
  switch (options.kind) {
    case 'terminalPlan':
      return yield* terminalPlanSteps(ctx, filter);
    case 'cablePlan':
      return yield* cablePlanSteps(ctx, filter);
    case 'connectionList':
      return yield* connectionListSteps(ctx);
    default:
      return buildReportModel(input, options);
  }
}

function layout(input: ReportInput, table: ReportTable, metrics: TextMetricsProvider) {
  return layoutReportPages(table, {
    state: input.state,
    settings: input.state.settings.reports,
    metrics,
  });
}

function articleTemplate(input: ReportInput, options: ReportOptions): ReportTemplateBody {
  return options.template ?? builtinTemplate(options.kind, input.language);
}

/** Tabelle (mit Vorlage) einer Berichtsart über den Seitensatz-Pfad; Deckblatt: `null`. */
export function buildDefinitionReportTable(
  input: ReportInput,
  options: ReportOptions,
  decimalSeparator: ',' | '.',
): ReportTable | null {
  const backend = options.backend ?? reportBackend;
  if (!backend.isAvailable()) return null;
  return buildTemplateTable(
    previewDefinition(options.kind, options.deviceIds),
    buildArticleContext(input, backend),
    articleTemplate(input, options),
    { language: input.language, decimalSeparator },
  );
}

function* definitionPreviewSteps(
  input: ReportInput,
  options: ReportOptions,
  kind: Exclude<ReportKind, ModelReportKind>,
): Steps<ReportPreview> {
  const backend = options.backend ?? reportBackend;
  const build = backend.buildReportPages;
  if (!backend.isAvailable() || build === null) {
    throw new Error(`Berichtsart ${kind} nicht verfügbar (Berichtsfunktionen fehlen)`);
  }
  const metrics = options.metrics ?? approximateTextMetrics;
  const decimalSeparator = pageDecimalSeparator(input.language);
  const definition = previewDefinition(kind, options.deviceIds);
  const context = {
    build: buildArticleContext(input, backend),
    layout: { state: input.state, settings: input.state.settings.reports, metrics },
    language: input.language,
    decimalSeparator,
  };
  let table: ReportTable | null;
  let layouts: readonly ReportPageLayout[];
  // Ersetzte Berichtsfunktionen (Tests) kennen keine Schritte.
  if (backend.buildReportPages === reportBackend.buildReportPages) {
    const prepared = preparedBuild(context.build);
    yield* prepared.prepare(kind);
    yield 'pause';
    table = (yield* definitionTableSteps(
      definition,
      prepared.base,
      input.language,
      decimalSeparator,
      articleTemplate(input, options),
    )).table;
    layouts = yield* buildReportPagesSteps(definition, { ...context, build: prepared.base });
  } else {
    table = buildDefinitionReportTable(input, options, decimalSeparator);
    layouts = build(definition, context);
  }
  return {
    kind,
    table: table ?? {
      kind,
      language: input.language,
      title: reportText(input.language, `titles.${kind}`),
      columns: [],
      groups: [],
    },
    layouts,
    pages: yield* displayListSteps(input, layouts),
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
  // Ohne „neue Seite je Gruppe“ gibt es keine Seitenzahl je Gruppe: ein Lesezeichen für den Bericht.
  const continuous =
    table.kind === 'connectionList' ||
    table.kind === 'plcAddressOverview' ||
    table.kind === 'busNodeList' ||
    table.kind === 'revisionList' ||
    table.kind === 'revisionComparison';
  if (continuous || table.groups.length <= 1) {
    const title = continuous ? '' : (table.groups[0]?.title ?? '');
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
  const scene = reportSceneContext(input);
  return {
    // M15: mit Sprüngen, anders als die Vorschau.
    pages: preview.layouts.map((layout) => buildReportPageDisplayList(layout, scene)),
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
  const decimalSeparator = CsvDialectDefinitions[dialect].decimalSeparator;
  const table = isDefinitionKind(options.kind)
    ? buildDefinitionReportTable(input, options, decimalSeparator)
    : formatReportTable(buildReportModel(input, options), {
        language: input.language,
        decimalSeparator,
      });
  if (table === null) throw new Error(`Berichtsart ${options.kind} ohne Tabelle (CSV)`);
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

/** Arten mit Auswahlliste im Berichtsfenster. */
export function hasReportFilter(kind: ReportKind): boolean {
  return kind === 'terminalPlan' || kind === 'cablePlan' || kind === 'plcAssignmentList';
}

/** Auswahlliste (Leisten, Kabel bzw. Baugruppen) nach Kennzeichen natürlich sortiert; sonst leer. */
export function reportFilterOptions(state: DocumentState, kind: ReportKind): ReportFilterOption[] {
  if (!hasReportFilter(kind)) return [];
  const format = createStateDesignationFormatter(state);
  const deviceIds =
    kind === 'terminalPlan'
      ? [...state.terminalStrips.values()].map((s) => s.deviceId)
      : kind === 'cablePlan'
        ? [...state.cables.values()].map((c) => c.deviceId)
        : [...state.plcModules.values()].map((m) => m.deviceId);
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
  input: PageExportInput,
  title: string,
): ReportPdfExportRequest {
  return buildPagesPdfRequest(input, getOrderedPages(input.state), title);
}

/** Eingaben für den Export gezeichneter Projektseiten (ohne Verbindungsmodell). */
export type PageExportInput = Pick<
  ReportInput,
  'state' | 'projectInfo' | 'language' | 'textLanguage' | 'translate'
>;

/**
 * M8: Aufbauplan – alle Seiten der Art `cabinetLayout` in Seitenbaum-Reihenfolge; `null`, wenn es keine gibt.
 */
export function buildCabinetPlanPdfRequest(
  input: PageExportInput,
  title: string,
): ReportPdfExportRequest | null {
  const pages = cabinetPlanPages(input.state);
  return pages.length === 0 ? null : buildPagesPdfRequest(input, pages, title);
}

export function cabinetPlanPages(state: DocumentState): Page[] {
  return getOrderedPages(state).filter((page) => page.kind === 'cabinetLayout');
}

/** Ausgewählte Projektseiten als PDF (Druckausgabe, ein Lesezeichen je Seite). */
export function buildPagesPdfRequest(
  input: PageExportInput,
  ordered: readonly Page[],
  title: string,
): ReportPdfExportRequest {
  const projectInfo = reportSceneContext(input).projectInfo;
  const labels = pageLabelMap(input.state);
  const pages = ordered.map((page) =>
    buildPageDisplayList(page.id, {
      state: input.state,
      projectInfo,
      translate: input.translate,
      language: input.language,
      textLanguage: input.textLanguage,
      purpose: 'print',
      links: true,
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

/**
 * P2: alle Berichtsseiten des Projekts (Seitensatz) als PDF über denselben Kanal. Reihenfolge wie im
 * Blattverzeichnis (vorn, hinten); je Bericht ein Lesezeichen auf der ersten Seite.
 */
export function buildReportPagesPdfRequest(
  input: PageExportInput,
  set: ReportPageSet,
  titleOf: (definitionId: EntityId) => string,
  documentTitle: string,
): ReportPdfExportRequest | null {
  const scene = reportSceneContext(input);
  const pages: PageDisplayList[] = [];
  const bookmarks: PdfBookmark[] = [];
  const seen = new Set<EntityId>();
  for (const entry of set.order.entries) {
    if (entry.ref.type !== 'report') continue;
    const layout = set.pages.get(entry.ref.definitionId)?.[entry.ref.index - 1];
    if (layout === undefined) continue;
    if (!seen.has(entry.ref.definitionId)) {
      seen.add(entry.ref.definitionId);
      bookmarks.push({
        title: titleOf(entry.ref.definitionId).slice(0, 500),
        pageIndex: pages.length,
      });
    }
    pages.push(buildReportPageDisplayList(layout, scene));
  }
  if (pages.length === 0) return null;
  const project = input.projectInfo?.name.trim() ?? '';
  return {
    pages,
    title: (project === '' ? documentTitle : `${documentTitle} – ${project}`).slice(
      0,
      ReportExportLimits.titleMaxLength,
    ),
    bookmarks,
    suggestedName: safeFileName(project === '' ? documentTitle : `${documentTitle}_${project}`),
  };
}

/**
 * Vorschau des Vorlagen-Editors: Tabelle der Art der Vorlage mit der Entwurfsvorlage. M5-Arten über ihre
 * Modelle (alle Leisten/Kabel), alle übrigen Arten über die Anbindung an die Berichtsfunktionen.
 */
export function buildTemplatePreviewTable(
  input: ReportInput,
  template: ReportTemplateBody,
): ReportTable | null {
  const kind: ReportKind = template.reportKind;
  return buildDefinitionReportTable(
    input,
    { kind, deviceIds: null, template },
    pageDecimalSeparator(input.language),
  );
}
