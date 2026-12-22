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

// M9 T1: DXF schreiben und lesen, ADR 0052.
export { writeDxf } from './dxf/write';
export { readDxf } from './dxf/read';
