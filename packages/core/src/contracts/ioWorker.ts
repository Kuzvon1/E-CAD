import type { DxfDrawing, DxfWriteOptions } from './dxf';
import type { EcadResult } from './errors';
import type { ExtensionWorkerTaskMap } from './extensionIpc';
import type { ImageAsset, ImageWorkerTaskMap } from './images';
import type { PrintWorkerTaskMap } from './printing';
import type { LibraryWorkerTaskMap } from './userLibraries';
import type { PdfBookmark, PdfMetadata } from './exportFormats';
import type { MacroSummary } from './macro';
import type { LabelExchangeModel, LabelReadOutcome, XlsxSheet } from './labelExchange';
import type { PlcAmlReadOutcome } from './plcApc';
import type { PlcReadOutcome } from './plcExchange';
import type { Language } from './project';
import type { ProjectJsonContent, ProjectJsonFile } from './projectJson';
import type { QualityWorkerTaskMap } from './qualityIpc';
import type { PageDisplayList } from './render';
import type { TabularWorkbook } from './tabularImport';

/**
 * Aufgaben des Ein-/Ausgabe-Workers im Main-Prozess (M9, `node:worker_threads`). Entscheidung:
 * docs/adr/0055-ein-und-ausgabe-im-worker.md.
 *
 * Der Worker rechnet nur: Er bekommt Bytes und Daten und liefert Bytes und Daten. Dialoge, Pfade, Lesen und
 * Schreiben von Dateien bleiben in Main. Anfragen laufen nacheinander.
 */
export interface IoWorkerTaskMap
  extends
    QualityWorkerTaskMap,
    ExtensionWorkerTaskMap,
    ImageWorkerTaskMap,
    PrintWorkerTaskMap,
    LibraryWorkerTaskMap {
  /** Wie `readMacro`, aber nur die Angaben für die Liste: Das Makro wird nicht zurückkopiert. */
  summarizeMacro: { input: { readonly bytes: Uint8Array }; output: MacroSummary };
  /** Schrift wird einmal je Auftrag übergeben; höchstens ein PDF-Auftrag gleichzeitig. */
  pdfBegin: {
    input: {
      readonly metadata: PdfMetadata;
      readonly font: Uint8Array;
      /** M15 (optional): Seiten-IDs in Ausgabereihenfolge (Ziele der Sprünge) und Bilddaten. */
      readonly pageIds?: readonly string[] | undefined;
      readonly images?: readonly ImageAsset[] | undefined;
    };
    output: null;
  };
  pdfAppend: { input: { readonly pages: readonly PageDisplayList[] }; output: null };
  pdfFinish: { input: { readonly bookmarks: readonly PdfBookmark[] }; output: Uint8Array };
  pdfAbort: { input: null; output: null };
  /** Je Seite eine Datei. */
  writeDxf: {
    input: { readonly pages: readonly PageDisplayList[]; readonly options: DxfWriteOptions };
    output: readonly Uint8Array[];
  };
  writeSvg: {
    input: {
      readonly pages: readonly PageDisplayList[];
      /** M15 (optional): Bilddaten zum Einbetten. */
      readonly images?: readonly ImageAsset[] | undefined;
    };
    output: readonly Uint8Array[];
  };
  writeXlsx: { input: { readonly sheets: readonly XlsxSheet[] }; output: Uint8Array };
  writeLabels: {
    input: { readonly model: LabelExchangeModel; readonly language: Language };
    output: Uint8Array;
  };
  writeProjectJson: { input: ProjectJsonContent; output: readonly ProjectJsonFile[] };
  readDxf: { input: { readonly bytes: Uint8Array }; output: DxfDrawing };
  readLabels: { input: { readonly bytes: Uint8Array }; output: LabelReadOutcome };
  /** `csv` → `PlcReadOutcome`; `aml` → `PlcAmlReadOutcome` (Profil am Inhalt erkannt, ADR 0057). */
  readPlc: {
    input: { readonly bytes: Uint8Array; readonly format: 'csv' | 'aml' };
    output: PlcReadOutcome | PlcAmlReadOutcome;
  };
  readTable: {
    input: {
      readonly bytes: Uint8Array;
      readonly format: 'csv' | 'xlsx';
      readonly sheetName: string;
    };
    output: TabularWorkbook;
  };
  readProjectJson: {
    input: { readonly files: readonly ProjectJsonFile[] };
    output: ProjectJsonContent;
  };
}
export type IoWorkerTask = keyof IoWorkerTaskMap;

export type IoWorkerRequest = {
  [T in IoWorkerTask]: {
    readonly id: number;
    readonly task: T;
    readonly input: IoWorkerTaskMap[T]['input'];
  };
}[IoWorkerTask];

export interface IoWorkerResponse {
  readonly id: number;
  readonly result: EcadResult<IoWorkerTaskMap[IoWorkerTask]['output']>;
}

/**
 * Sicht der übrigen Main-Module. Absturz, Speichergrenze oder Zeitüberschreitung → `INTERNAL` mit
 * `params.reason` `workerFailed` für alle offenen Anfragen; die nächste Anfrage startet einen neuen Worker.
 */
export interface IoWorkerClient {
  run<T extends IoWorkerTask>(
    task: T,
    input: IoWorkerTaskMap[T]['input'],
  ): Promise<EcadResult<IoWorkerTaskMap[T]['output']>>;
  dispose(): Promise<void>;
}

export const IoWorkerLimits = {
  /** Je Anfrage. */
  timeoutMs: 5 * 60 * 1000,
  /** `resourceLimits.maxOldGenerationSizeMb`. */
  maxOldGenerationSizeMb: 2_048,
  /** Ohne Anfrage wird der Worker beendet. */
  idleMs: 60 * 1000,
} as const;
