/**
 * @ecad/reports – Berichte (ADR 0032): Berichtsmodell → Tabelle → Seitenmodell; CSV-Tabelle für io.
 * M5: Modelle (`buildTerminalPlan`, `buildCablePlan`, `buildConnectionList`), Textkatalog, Formatierung,
 * Seitenlayout, CSV-Tabelle. M6 T5a: Berichtsvorlagen (`applyReportTemplate`, Standardvorlagen, Dateiprüfung).
 */
export {
  createReportBuildContext,
  extendBuildContext,
  lazyArticleUsages,
  withCabinetModels,
  withPlcAssignments,
} from './context';
// M7 T6: SPS-Belegungsliste, Adressübersicht, Busteilnehmer
export { buildPlcAssignmentList, buildPlcAddressOverview, buildBusNodeList } from './plcReports';
// M8 T6: Verdrahtungsliste, Beschriftungsliste, Kanalbelegung
export {
  buildCabinetWiringList,
  buildCabinetLabelList,
  buildCabinetDuctList,
} from './cabinetReports';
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
  PlcReportColumnDefaults,
  CabinetReportColumnDefaults,
  RevisionReportColumnDefaults,
  ReportHasGroupColumn,
  reportColumns,
  formatReportTable,
  formatReportTableSteps,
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
export { reportColumnKeysOf } from './templateTypes';
export { layoutTemplateTable, layoutTemplateTableSteps, type LayoutTableOptions } from './layout';
export { formatMoney, formatScaledBig } from './format';
export { connectionText } from './resolve';
// M6 T5b: Stückliste, Betriebsmittelliste, Inhaltsverzeichnis, Deckblatt, Berichtsseiten
export { buildBillOfMaterials, warningGroupKey, type BomReportWarning } from './bom';
export { connectionListSteps } from './connectionList';
export { terminalPlanSteps } from './terminalPlan';
export { cablePlanSteps } from './cablePlan';
export { buildDeviceList } from './deviceList';
export { buildTableOfContents, buildCoverSheet } from './tableOfContents';
export { buildProjectPageOrder, definitionPrefix, definitionTitle } from './pageOrder';
export {
  ReportKindDependencies,
  resolveDefinitionTemplate,
  bomOptionsOfTemplate,
  prepareBomTemplate,
  buildDefinitionTable,
  buildReportPages,
  buildReportPageSet,
  buildReportPageSetSteps,
  buildReportPagesSteps,
  definitionTableSteps,
  preparedBuild,
  type DefinitionTable,
  type ReportPageSetResult,
} from './pageSet';
export { CoverSheetConstants, layoutCoverSheet } from './layout';
export { drain, type Steps } from './steps';
export { type AnyReportModel } from './table';
// M9 T4: Lesezeichenbaum des Projekt-PDF, Berichtstabelle → XLSX-Blatt
export { buildProjectBookmarks } from './bookmarks';
export { reportTableToXlsx } from './xlsx';
// M10 T7: Revisionsliste und Revisionsvergleich
export {
  buildRevisionList,
  buildRevisionComparison,
  type RevisionComparisonInput,
} from './revisionReports';
export { revisionFieldLabel, isKnownRevisionField } from './revisionFieldLabels';
export { revisionValueText, revisionDesignationText, isKnownRevisionValue } from './revisionValues';
