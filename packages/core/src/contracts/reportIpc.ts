import type { EcadResult } from './errors';
import type { CsvDialect, PdfBookmark } from './exportFormats';
import type { PageDisplayList } from './render';
import type { CsvTable } from './reports';
import type { EcadRendererApiM3 } from './wiringIpc';

/**
 * IPC-Erweiterung M5: Berichte exportieren (docs/adr/0033-export-pdf-und-csv.md).
 *
 * Eigene Kanalgruppe mit eigener Validator-Map (wie wiringIpc.ts). Es gelten alle Regeln aus ipc.ts
 * (Renderer nicht vertrauenswürdig, Dateipfade nur aus Main-Dialogen, Antworten als EcadResult).
 *
 * - Berichte (Modell, Tabelle, Seitenlayout, Display-Listen) berechnet der Renderer, weil das Modell dort
 *   lebt (ADR 0013).
 * - PDF: Renderer übergibt die Display-Listen der Seiten; Main prüft sie (io `validatePdfExportRequest`:
 *   Struktur, Zahlen ganzzahlig, Grenzen `PdfLimits`), lädt die gebündelte Schrift selbst (nie vom
 *   Renderer), schreibt mit io `writePdf` (Kompression `zlib.deflateSync`) und speichert über den Dialog
 *   (`*.pdf`).
 * - CSV: Renderer übergibt die flache Tabelle; Main prüft (io `validateCsvExportRequest`) und serialisiert
 *   selbst (io `serializeCsv`, NICHT einen vom Renderer gelieferten Text), Dialog `*.csv`.
 */

export const ReportIpcInvokeChannels = {
  exportPdf: 'report:export-pdf',
  exportCsv: 'report:export-csv',
} as const;

export type ReportIpcInvokeChannel =
  (typeof ReportIpcInvokeChannels)[keyof typeof ReportIpcInvokeChannels];

export interface ReportPdfExportRequest {
  readonly pages: readonly PageDisplayList[];
  /** Dokumenttitel (PDF-Metadaten), höchstens `ReportExportLimits.titleMaxLength`. */
  readonly title: string;
  readonly bookmarks: readonly PdfBookmark[];
  /** Dateinamenvorschlag ohne Pfad/Endung, Muster `ReportExportLimits.suggestedNamePattern`, sonst `report`. */
  readonly suggestedName: string;
}

export interface ReportCsvExportRequest {
  readonly table: CsvTable;
  readonly dialect: CsvDialect;
  readonly suggestedName: string;
}

export const ReportExportLimits = {
  suggestedNamePattern: '^[^\\\\/:*?"<>|\\x00-\\x1f]{1,100}$',
  titleMaxLength: 200,
  /** Obergrenze der IPC-Nutzlast (strukturiert geklont), grob über die Zahl der Zeichenbefehle geprüft. */
  maxCommandsTotal: 2_000_000,
} as const;

export interface ReportIpcInvokeMap {
  'report:export-pdf': { request: ReportPdfExportRequest; response: null };
  'report:export-csv': { request: ReportCsvExportRequest; response: null };
}

export type ReportIpcRequest<C extends ReportIpcInvokeChannel> = ReportIpcInvokeMap[C]['request'];
export type ReportIpcResponse<C extends ReportIpcInvokeChannel> = EcadResult<
  ReportIpcInvokeMap[C]['response']
>;

/** Laufzeitvalidierung in Main, vollständig je Kanal (Inhalt prüft io). */
export type ReportIpcRequestValidators = {
  readonly [C in ReportIpcInvokeChannel]: (payload: unknown) => EcadResult<ReportIpcRequest<C>>;
};

/** io: strenge Prüfung der Nutzlast (für Main). Fehler → `VALIDATION_FAILED` mit `detail`. */
export type ValidatePdfExportRequest = (payload: unknown) => EcadResult<ReportPdfExportRequest>;
export type ValidateCsvExportRequest = (payload: unknown) => EcadResult<ReportCsvExportRequest>;

export interface EcadReportApi {
  /** Fehler: CANCELLED, VALIDATION_FAILED, FILE_ACCESS_DENIED, SAVE_FAILED, INTERNAL (Schrift fehlt). */
  exportPdf(request: ReportPdfExportRequest): Promise<ReportIpcResponse<'report:export-pdf'>>;
  exportCsv(request: ReportCsvExportRequest): Promise<ReportIpcResponse<'report:export-csv'>>;
}

/**
 * Renderer-API ab M5. Der Preload exponiert dieses Objekt (eingefroren) als `window.ecad`;
 * `global.d.ts` typisiert `window.ecad` ab M5 als `EcadRendererApiM5`.
 */
export interface EcadRendererApiM5 extends EcadRendererApiM3 {
  readonly reports: EcadReportApi;
}
