import {
  buildBillOfMaterials,
  buildCoverSheet,
  buildDefinitionTable,
  buildDeviceList,
  buildProjectPageOrder,
  buildReportPages,
  buildReportPageSet,
  buildReportPageSetSteps,
  buildTableOfContents,
  getBuiltinReportTemplate,
  ReportKindDependencies,
} from '@ecad/reports';
import type { Steps } from '@ecad/reports';
import type {
  AnyReportKind,
  ArticleReportBuildContext,
  BuildBillOfMaterials,
  BuildCoverSheet,
  BuildDeviceList,
  BuildProjectPageOrder,
  BuildReportPages,
  BuildReportPageSet,
  BuildTableOfContents,
  Language,
  ReportDefinition,
  ReportKindDependencyMap,
  ReportTable,
  ReportTemplateBody,
} from '@ecad/core/contracts';

/**
 * Einzige Anbindungsstelle der Berichtsfunktionen von `packages/reports` (T5b, M6): Seitensatz,
 * Seitenreihenfolge, Abhängigkeiten, Tabellen der Berichtsarten. Der Renderer ruft sie ausschließlich über
 * `reportBackend` auf; Tests ersetzen das Objekt durch Attrappen.
 */
export interface ReportBackend {
  isAvailable(): boolean;
  readonly buildReportPageSet: BuildReportPageSet | null;
  /** `buildReportPageSet` in Schritten (ADR 0076); fehlt es, wird am Stück gerechnet. */
  readonly buildReportPageSetSteps?:
    | ((...args: Parameters<BuildReportPageSet>) => Steps<ReturnType<BuildReportPageSet>>)
    | undefined;
  readonly buildReportPages: BuildReportPages | null;
  readonly buildProjectPageOrder: BuildProjectPageOrder | null;
  readonly dependencies: ReportKindDependencyMap | null;
  readonly buildBillOfMaterials: BuildBillOfMaterials | null;
  readonly buildDeviceList: BuildDeviceList | null;
  readonly buildTableOfContents: BuildTableOfContents | null;
  readonly buildCoverSheet: BuildCoverSheet | null;
}

export const reportBackend: ReportBackend = {
  isAvailable: () => true,
  buildReportPageSet,
  buildReportPageSetSteps,
  buildReportPages,
  buildProjectPageOrder: (state, counts) => buildProjectPageOrder(state, counts),
  dependencies: ReportKindDependencies,
  buildBillOfMaterials,
  buildDeviceList,
  buildTableOfContents,
  buildCoverSheet,
};

/** Standardvorlage der Art (mitgeliefert). */
export function builtinTemplate(kind: AnyReportKind, language: Language): ReportTemplateBody {
  return getBuiltinReportTemplate(kind, language);
}

export interface TableOptions {
  readonly language: Language;
  readonly decimalSeparator: ',' | '.';
}

/**
 * Tabelle einer Art mit Vorlage – dieselbe Kette wie im Seitensatz und im ROADMAP-Golden
 * (`buildDefinitionTable`: Modell → `formatReportTable` → `applyReportTemplate`). `null` beim Deckblatt.
 */
export function buildTemplateTable(
  definition: ReportDefinition,
  ctx: ArticleReportBuildContext,
  template: ReportTemplateBody,
  options: TableOptions,
): ReportTable | null {
  return buildDefinitionTable(definition, ctx, options.language, options.decimalSeparator, template)
    .table;
}
