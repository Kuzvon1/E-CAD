import * as reportsPackage from '@ecad/reports';
import {
  applyReportTemplate,
  formatReportTable,
  getBuiltinReportTemplate,
  reportTableToCsv,
} from '@ecad/reports';
import type {
  AnyReportKind,
  ArticleReportBuildContext,
  BillOfMaterialsModel,
  BomOptions,
  BuildBillOfMaterials,
  BuildCoverSheet,
  BuildDeviceList,
  BuildProjectPageOrder,
  BuildReportPages,
  BuildReportPageSet,
  BuildTableOfContents,
  CoverSheetModel,
  CsvTable,
  DeviceListModel,
  Language,
  ReportDefinition,
  ReportKindDependencyMap,
  ReportModel,
  ReportTable,
  ReportTemplateBody,
  TableOfContentsModel,
} from '@ecad/core/contracts';

/**
 * Einzige Anbindungsstelle der Berichtsfunktionen von T5b (`packages/reports`, M6): Stückliste,
 * Betriebsmittelliste, Inhaltsverzeichnis, Deckblatt, Seitensatz, Seitenreihenfolge, Abhängigkeiten.
 * Der Renderer ruft sie ausschließlich über `reportBackend` auf. Solange T5b nicht in `@ecad/reports`
 * exportiert ist, liefert `isAvailable()` `false`; die Oberfläche zeigt dann keine berechneten Seiten
 * (Definitionen lassen sich trotzdem verwalten). Nach dem Merge von T5b genügt es, `loadReportBackend`
 * auf direkte Importe umzustellen (die Typen stehen in den Contracts).
 */

export type AnyReportModel =
  ReportModel | BillOfMaterialsModel | DeviceListModel | TableOfContentsModel;

export interface ReportBackend {
  /** `false`, solange die Berichtsfunktionen von T5b fehlen. */
  isAvailable(): boolean;
  readonly buildReportPageSet: BuildReportPageSet | null;
  readonly buildReportPages: BuildReportPages | null;
  readonly buildProjectPageOrder: BuildProjectPageOrder | null;
  readonly dependencies: ReportKindDependencyMap | null;
  readonly buildBillOfMaterials: BuildBillOfMaterials | null;
  readonly buildDeviceList: BuildDeviceList | null;
  readonly buildTableOfContents: BuildTableOfContents | null;
  readonly buildCoverSheet: BuildCoverSheet | null;
}

interface T5bExports {
  buildBillOfMaterials: BuildBillOfMaterials;
  buildDeviceList: BuildDeviceList;
  buildTableOfContents: BuildTableOfContents;
  buildCoverSheet: BuildCoverSheet;
  buildReportPages: BuildReportPages;
  buildReportPageSet: BuildReportPageSet;
  buildProjectPageOrder: BuildProjectPageOrder;
  ReportKindDependencies: ReportKindDependencyMap;
}

/** Liest die T5b-Exporte (tolerant, solange sie fehlen). */
export function loadReportBackend(source: object = reportsPackage): ReportBackend {
  const api = source as Partial<T5bExports>;
  const backend: ReportBackend = {
    isAvailable: () =>
      api.buildReportPageSet !== undefined && api.buildProjectPageOrder !== undefined,
    buildReportPageSet: api.buildReportPageSet ?? null,
    buildReportPages: api.buildReportPages ?? null,
    buildProjectPageOrder: api.buildProjectPageOrder ?? null,
    dependencies: api.ReportKindDependencies ?? null,
    buildBillOfMaterials: api.buildBillOfMaterials ?? null,
    buildDeviceList: api.buildDeviceList ?? null,
    buildTableOfContents: api.buildTableOfContents ?? null,
    buildCoverSheet: api.buildCoverSheet ?? null,
  };
  return backend;
}

export const reportBackend: ReportBackend = loadReportBackend();

/** Sicht auf die Spalten-/Sortier-/Gruppierungsmöglichkeiten einer Art (für den Vorlagen-Editor). */
export function builtinTemplate(kind: AnyReportKind, language: Language): ReportTemplateBody {
  return getBuiltinReportTemplate(kind, language);
}

export interface TableOptions {
  readonly language: Language;
  readonly decimalSeparator: ',' | '.';
  readonly variant?: string | undefined;
}

/**
 * Tabelle einer Tabellenart (alle außer Deckblatt) mit angewendeter Vorlage – dieselbe Kette wie im
 * Seitensatz und im ROADMAP-Golden (`applyReportTemplate(formatReportTable(build…(Fixture)))`).
 * `null`, wenn die Art nicht verfügbar ist (T5b fehlt) oder keine Tabelle liefert (Deckblatt).
 */
export function buildTemplateTable(
  backend: ReportBackend,
  kind: AnyReportKind,
  ctx: ArticleReportBuildContext,
  template: ReportTemplateBody,
  options: TableOptions,
): ReportTable | null {
  const model = modelOf(backend, kind, ctx, template, options);
  if (model === null) return null;
  const formatted = (
    formatReportTable as unknown as (m: AnyReportModel, o: unknown) => ReportTable
  )(model, { language: options.language, decimalSeparator: options.decimalSeparator });
  const keepsBomGrouping = kind === 'billOfMaterials';
  return applyReportTemplate(
    formatted,
    keepsBomGrouping ? { ...template, groupBy: null } : template,
    {
      decimalSeparator: options.decimalSeparator,
    },
  );
}

function modelOf(
  backend: ReportBackend,
  kind: AnyReportKind,
  ctx: ArticleReportBuildContext,
  template: ReportTemplateBody,
  options: TableOptions,
): AnyReportModel | null {
  switch (kind) {
    case 'billOfMaterials': {
      const bom: BomOptions = {
        grouping: bomGroupingOf(template.groupBy),
        includeAccessories: template.options['includeAccessories'] !== false,
        ...(options.variant === undefined ? {} : { variant: options.variant }),
      };
      return backend.buildBillOfMaterials?.(ctx, bom) ?? null;
    }
    case 'deviceList':
      return backend.buildDeviceList?.(ctx) ?? null;
    case 'tableOfContents':
      return backend.buildTableOfContents?.(ctx) ?? null;
    default:
      return null;
  }
}

const BomGroupingValues = ['none', 'location', 'function', 'manufacturer', 'category'] as const;

function bomGroupingOf(groupBy: string | null): BomOptions['grouping'] {
  const found = BomGroupingValues.find((g) => g === groupBy);
  return found ?? 'none';
}

/** CSV-Tabelle (io `CsvTable`) für Tabellenarten, sonst `null`. */
export function templateTableToCsv(table: ReportTable): CsvTable {
  return reportTableToCsv(table);
}

export type { CoverSheetModel, ReportDefinition };
