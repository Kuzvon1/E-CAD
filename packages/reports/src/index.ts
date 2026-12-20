/**
 * @ecad/reports – Berichte (ADR 0032): Berichtsmodell → Tabelle → Seitenmodell; CSV-Tabelle für io.
 * M5: Modelle (`buildTerminalPlan`, `buildCablePlan`, `buildConnectionList`), Textkatalog, Formatierung,
 * Seitenlayout, CSV-Tabelle.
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
