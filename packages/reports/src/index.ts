/**
 * @ecad/reports – Berichte (ADR 0032): Berichtsmodell → Tabelle → Seitenmodell; CSV-Tabelle für io.
 * M5 Phase a: Textkatalog, Formatierung, Seitenlayout, CSV-Tabelle. Phase b ergänzt die Modelle
 * (`buildTerminalPlan`, `buildCablePlan`, `buildConnectionList`).
 */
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
