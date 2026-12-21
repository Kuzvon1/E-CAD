/**
 * @ecad/reports – Berichte (ADR 0032): Berichtsmodell → Tabelle → Seitenmodell; CSV-Tabelle für io.
 * M5: Modelle (`buildTerminalPlan`, `buildCablePlan`, `buildConnectionList`), Textkatalog, Formatierung,
 * Seitenlayout, CSV-Tabelle. M6 T5a: Berichtsvorlagen (`applyReportTemplate`, Standardvorlagen, Dateiprüfung).
 */
export { createReportBuildContext } from './context';
export { buildTerminalPlan, type TerminalPlanStripWithStructure } from './terminalPlan';
export { buildCablePlan, cableSides, type CablePlanCableWithStructure } from './cablePlan';
export { buildConnectionList } from './connectionList';
export { type ReportGroupStructure, groupStructureOf } from './structure';
export { reportTextCatalog, reportText, formatReportWarning } from './catalog';
export {
  formatScaled,
  formatCrossSection,
  joinList,
  joinUnique,
  targetTexts,
  targetCables,
  targetCores,
  targetNumbers,
} from './format';
export {
  ReportColumnDefaults,
  ArticleReportColumnDefaults,
  ReportHasGroupColumn,
  reportColumns,
  formatReportTable,
} from './table';
export {
  ReportPageConstants,
  type ReportContentArea,
  resolveReportTemplate,
  computeReportContentArea,
  distributeColumns,
  fitTextWidth,
  layoutReportPages,
} from './layout';
export { reportTableToCsv } from './csv';
// M6 T5a: Vorlagenstufe
export {
  ReportTemplateCapabilities,
  ReportGroupColumnKeys,
  ReportValueKinds,
  ReportValueScales,
  reportValueKindOf,
  type ReportValueKind,
} from './capabilities';
export { getBuiltinReportTemplate } from './builtinTemplates';
export {
  applyReportTemplate,
  foldReportText,
  parseScaledNumber,
  type ApplyReportTemplateOptions,
} from './applyTemplate';
export { validateReportTemplateFile } from './templateFile';
export {
  reportColumnKeysOf,
  type TemplateGroup,
  type TemplateRow,
  type TemplateRowKind,
  type TemplateTable,
} from './templateTypes';
export { layoutTemplateTable, type LayoutTableOptions } from './layout';
export { formatMoney, formatScaledBig } from './format';
export { connectionText } from './resolve';
