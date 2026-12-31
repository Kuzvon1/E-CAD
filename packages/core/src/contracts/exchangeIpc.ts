import type { DxfDrawing, DxfWriteOptions } from './dxf';
import type { EcadResult } from './errors';
import type { PdfBookmark } from './exportFormats';
import type { LabelExchangeModel, LabelReadOutcome, XlsxSheet } from './labelExchange';
import type { EcadRendererApiM7 } from './plcIpc';
import type { Language } from './project';
import type { ExportTarget } from './projectExport';
import type { PageDisplayList } from './render';

/**
 * IPC-Erweiterung M9: Projektexport, DXF-Import, Excel, JSON-Ordner. Es gelten alle Regeln aus ipc.ts: Renderer
 * nicht vertrauenswürdig, strenge Prüfung in Main, Pfade nur aus Main-Dialogen, geschrieben wird atomar.
 * Schreiben und Lesen der Formate laufen im Worker (ioWorker.ts, ADR 0055).
 */
export const ExchangeIpcInvokeChannels = {
  exportBegin: 'export:begin',
  exportAppend: 'export:append',
  exportFinish: 'export:finish',
  exportCancel: 'export:cancel',
  exportXlsx: 'report:export-xlsx',
  importDxf: 'dxf:import',
  exportLabels: 'labels:export',
  importLabels: 'labels:import',
  exportProjectJson: 'project-json:export',
  importProjectJson: 'project-json:import',
} as const;
export type ExchangeIpcInvokeChannel =
  (typeof ExchangeIpcInvokeChannels)[keyof typeof ExchangeIpcInvokeChannels];

/**
 * Main öffnet den Dialog: PDF und Einzelseite → Datei, sonst → Ordner. Vorhandene Dateien im Ordner werden erst
 * nach Rückfrage überschrieben, vor dem ersten Schreiben und für alle zusammen.
 */
export interface ExportBeginRequest {
  readonly target: ExportTarget;
  /** 1..`ExportJobLimits.maxPages`; `finish` verlangt genau so viele Seiten. */
  readonly pageCount: number;
  /** Dokumenttitel (PDF-Metadaten), höchstens `ReportExportLimits.titleMaxLength`. */
  readonly title: string;
  /** Muster `ExportJobLimits.fileNamePattern`, sonst `export`. */
  readonly suggestedName: string;
  /** Dateinamen je Seite ohne Endung; leer bei PDF, sonst genau `pageCount` Einträge. */
  readonly fileNames: readonly string[];
  /** Nur bei `dxf`. */
  readonly dxf: DxfWriteOptions | null;
  /** M15 (optional): alle Bilder der Seiten; Main hält ihre Daten ab `begin` fest. */
  readonly imageHashes?: readonly string[] | undefined;
  /** M15 (optional, nur `pdf`): IDs der Seiten in der Reihenfolge der Ausgabe, Ziele der Sprünge. */
  readonly pageIds?: readonly string[] | undefined;
}

export type ExportAppendRequest = {
  readonly token: string;
} & (
  | { readonly type: 'pages'; readonly pages: readonly PageDisplayList[] }
  /** Nur bei `png`: vom Renderer gezeichnet. Main prüft Signatur, IHDR-Maße und Größe. */
  | { readonly type: 'png'; readonly images: readonly Uint8Array[] }
);

export interface ExportFinishRequest {
  readonly token: string;
  /** Nur bei `pdf`, sonst leer. */
  readonly bookmarks: readonly PdfBookmark[];
}

export interface DxfImportResponse {
  /** Nur der Dateiname, nie der Pfad. */
  readonly fileName: string;
  readonly drawing: DxfDrawing;
}

export interface LabelImportResponse {
  readonly fileName: string;
  readonly outcome: LabelReadOutcome;
}

export interface ProjectJsonExportResponse {
  readonly directoryName: string;
  readonly writtenCount: number;
  readonly unchangedCount: number;
  readonly removedCount: number;
}

export interface ExchangeIpcInvokeMap {
  'export:begin': { request: ExportBeginRequest; response: { readonly token: string } };
  'export:append': { request: ExportAppendRequest; response: null };
  /** `brokenImages`: Bilder, an deren Stelle der Rahmen mit Kreuz steht. */
  'export:finish': {
    request: ExportFinishRequest;
    response: { readonly fileCount: number; readonly brokenImages?: number };
  };
  /** Auch nach Ablauf erfolgreich. */
  'export:cancel': { request: { readonly token: string }; response: null };
  'report:export-xlsx': {
    request: { readonly sheet: XlsxSheet; readonly suggestedName: string };
    response: null;
  };
  'dxf:import': { request: undefined; response: DxfImportResponse };
  'labels:export': {
    request: {
      readonly model: LabelExchangeModel;
      readonly language: Language;
      readonly suggestedName: string;
    };
    response: null;
  };
  'labels:import': { request: undefined; response: LabelImportResponse };
  /**
   * Main: Flush wie beim Speichern, `loadDocument`, Ordner wählen, darin `<Name>.ecadjson`. Regeln für
   * vorhandene Ordner und das Entfernen alter Seitendateien: ADR 0054.
   */
  'project-json:export': { request: undefined; response: ProjectJsonExportResponse };
  /** Öffnet den Inhalt als neues, ungespeichertes Projekt (Rückfrage bei ungespeicherten Änderungen). */
  'project-json:import': { request: undefined; response: null };
}

export type ExchangeIpcRequest<C extends ExchangeIpcInvokeChannel> =
  ExchangeIpcInvokeMap[C]['request'];
export type ExchangeIpcResponse<C extends ExchangeIpcInvokeChannel> = EcadResult<
  ExchangeIpcInvokeMap[C]['response']
>;
export type ExchangeIpcRequestValidators = {
  readonly [C in ExchangeIpcInvokeChannel]: (payload: unknown) => EcadResult<ExchangeIpcRequest<C>>;
};

export interface EcadExchangeApi {
  /** Fehler: CANCELLED, VALIDATION_FAILED (`exportBusy`: es läuft schon ein Auftrag), FILE_ACCESS_DENIED. */
  exportBegin(request: ExportBeginRequest): Promise<ExchangeIpcResponse<'export:begin'>>;
  exportAppend(request: ExportAppendRequest): Promise<ExchangeIpcResponse<'export:append'>>;
  exportFinish(request: ExportFinishRequest): Promise<ExchangeIpcResponse<'export:finish'>>;
  exportCancel(token: string): Promise<ExchangeIpcResponse<'export:cancel'>>;
  exportXlsx(
    request: ExchangeIpcRequest<'report:export-xlsx'>,
  ): Promise<ExchangeIpcResponse<'report:export-xlsx'>>;
  importDxf(): Promise<ExchangeIpcResponse<'dxf:import'>>;
  exportLabels(
    request: ExchangeIpcRequest<'labels:export'>,
  ): Promise<ExchangeIpcResponse<'labels:export'>>;
  importLabels(): Promise<ExchangeIpcResponse<'labels:import'>>;
  exportProjectJson(): Promise<ExchangeIpcResponse<'project-json:export'>>;
  importProjectJson(): Promise<ExchangeIpcResponse<'project-json:import'>>;
}

/** Renderer-API ab M9 (`window.ecad`, `global.d.ts`). */
export interface EcadRendererApiM9 extends EcadRendererApiM7 {
  readonly exchange: EcadExchangeApi;
}

/**
 * Neue Menübefehle. Integration durch T6: documentIpc.ts – `EditorMenuCommands` um `...ExchangeMenuCommands` am
 * Ende. JSON-Import geht auch ohne offenes Projekt.
 */
export const ExchangeMenuCommands = [
  'exportProjectPdf',
  'exportPages',
  'importDxf',
  'exportLabels',
  'importLabels',
  'exportProjectJson',
  'importProjectJson',
] as const;
export type ExchangeMenuCommand = (typeof ExchangeMenuCommands)[number];
