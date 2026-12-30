// Öffentliche API von @ecad/io (M5: CSV- und PDF-Export, ADR 0033).
export { serializeCsv, guardFormula, quoteCsvField } from './csv';
export { writePdf, createPdfWriter } from './pdf/writer';
export {
  validatePdfExportRequest,
  validateCsvExportRequest,
  validateDisplayPages,
  ExportValueLimits,
} from './validate';
export { encodeUtf8 } from './bytes';

// M6 T3: Tabellen-Import (CSV/XLSX) und Artikelzuordnung, ADR 0037.
export { parseCsvFile } from './import/csvParse';
export { readXlsxFile } from './import/xlsx';
export {
  proposeArticleImportMapping,
  mapArticleRows,
  mapArticleRowsWith,
  validateArticleImportMapping,
} from './import/articleMapping';
export type { ArticleDataValidator } from './import/articleMapping';

// M7 T3: Austausch der SPS-Belegung als CSV und AutomationML, ADR 0042.
export { writePlcCsv, readPlcCsv } from './plc/csv';
export { writePlcAml } from './plc/amlWrite';
export { readPlcAml } from './plc/amlRead';
export { PlcImportProblemCodes } from './plc/problems';
export type { PlcImportProblemCode } from './plc/problems';

// M9 T9a: AutomationML nach AR APC 1.4.0, ADR 0057.
export { writePlcApc } from './plc/apcWrite';
export { readPlcAmlAny } from './plc/apcRead';

// M9 T1: DXF schreiben und lesen, ADR 0052.
export { writeDxf, countDxfOmittedImages } from './dxf/write';
export { readDxf } from './dxf/read';

// Excel, Beschriftungen und JSON-Ordner (M9, ADR 0053, 0054).
export { writeXlsx } from './xlsx';
export { writeLabelWorkbook, readLabelWorkbook } from './labels';
export { writeProjectJson, readProjectJson, upgradeProjectContent } from './projectJson';

// M10 T3: Übersetzungen als CSV und XLSX, ADR 0063.
export { writeTranslationXlsx, writeTranslationCsv, readTranslationFile } from './translations';

// M15 T2: Bildleser, Messleser für Druckdateien (ADR 0092–0094).
export { readImage, verifyImage } from './image/read';
export { measurePrintFile } from './pdf/measure';
