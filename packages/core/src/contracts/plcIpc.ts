import type { EcadRendererApiM6 } from './articleIpc';
import type { EcadResult } from './errors';
import type { CsvDialect } from './exportFormats';
import type { PlcAddressStyle } from './plc';
import type { PlcAmlReadOutcome, PlcApcExportRequest } from './plcApc';
import type { PlcExchangeInfoMap, PlcExchangeModel, PlcReadOutcome } from './plcExchange';
import type { Language } from './project';

/**
 * IPC-Erweiterung M7: SPS-Belegung exportieren/importieren (ADR 0042). Regeln aus ipc.ts gelten.
 * Main prüft das Modell mit core `validatePlcExchange`, serialisiert selbst über io und schreibt atomar; Pfade
 * nur aus Main-Dialogen. Import: Dialog (`*.csv`, `*.aml`), Größe per `stat` und nach dem Lesen, io-Leser.
 * Übernommen wird erst im Renderer nach der Vorschau (`planPlcImport`, `createPlcImportCommand`).
 *
 * M9 T9 (ADR 0057): zweites AutomationML-Profil nach AR APC. Export mit `format: 'arApc'` und `PlcApcModel`
 * (Prüfung core `validatePlcApc`, Schreiber io `writePlcApc`, Dateiendung `.aml`). Import `.aml`: Das Profil
 * erkennt io `readPlcAmlAny` am Inhalt; übersetzt wird im Renderer (`resolvePlcApc`).
 */
export const PlcIpcInvokeChannels = {
  exportFile: 'plc:export',
  importFile: 'plc:import',
} as const;
export type PlcIpcInvokeChannel = (typeof PlcIpcInvokeChannels)[keyof typeof PlcIpcInvokeChannels];

type PlcExchangeExportRequest = {
  readonly model: PlcExchangeModel;
  /** Muster `ReportExportLimits.suggestedNamePattern`, sonst `plc`. */
  readonly suggestedName: string;
} & (
  | { readonly format: 'aml' }
  | {
      readonly format: 'csv';
      readonly dialect: CsvDialect;
      readonly language: Language;
      readonly addressStyle: PlcAddressStyle;
      readonly info: PlcExchangeInfoMap;
    }
);

export type PlcExportRequest = PlcExchangeExportRequest | PlcApcExportRequest;

export type PlcImportResponse = {
  /** Nur der Dateiname, nie der Pfad. */
  readonly fileName: string;
} & (
  | { readonly format: 'csv'; readonly outcome: PlcReadOutcome }
  | { readonly format: 'aml'; readonly outcome: PlcAmlReadOutcome }
);

export interface PlcIpcInvokeMap {
  'plc:export': { request: PlcExportRequest; response: null };
  'plc:import': { request: undefined; response: PlcImportResponse };
}

export type PlcIpcRequest<C extends PlcIpcInvokeChannel> = PlcIpcInvokeMap[C]['request'];
export type PlcIpcResponse<C extends PlcIpcInvokeChannel> = EcadResult<
  PlcIpcInvokeMap[C]['response']
>;

export type PlcIpcRequestValidators = {
  readonly [C in PlcIpcInvokeChannel]: (payload: unknown) => EcadResult<PlcIpcRequest<C>>;
};

export interface EcadPlcApi {
  /** Fehler: CANCELLED, VALIDATION_FAILED, FILE_ACCESS_DENIED, SAVE_FAILED. */
  exportFile(request: PlcExportRequest): Promise<PlcIpcResponse<'plc:export'>>;
  importFile(): Promise<PlcIpcResponse<'plc:import'>>;
}

/** Renderer-API ab M7 (`window.ecad`, `global.d.ts`). */
export interface EcadRendererApiM7 extends EcadRendererApiM6 {
  readonly plc: EcadPlcApi;
}
