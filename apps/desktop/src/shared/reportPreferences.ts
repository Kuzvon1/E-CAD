import {
  CsvDialects,
  type CsvDialect,
  type EcadRendererApiM5,
  type EcadResult,
} from '@ecad/core/contracts';

/**
 * App-Einstellung „CSV-Dialekt“ (M5 T11). `AppSettings` im Contract kennt bisher nur die Sprache; bis der
 * architect sie dort aufnimmt, führt die Desktop-App eine eigene, gleich strenge Kanalgruppe
 * `report-preferences:*` (Renderer nicht vertrauenswürdig, Validierung in Main, Antworten als
 * `EcadResult`). Gespeichert wird in `<userData>/settings.json` neben der Sprache.
 */
export const DefaultCsvDialect: CsvDialect = 'excelDe';

export interface ReportPreferences {
  readonly csvDialect: CsvDialect;
}

export const DefaultReportPreferences: ReportPreferences = { csvDialect: DefaultCsvDialect };

export const ReportPreferencesIpcInvokeChannels = {
  get: 'report-preferences:get',
  set: 'report-preferences:set',
} as const;

export type ReportPreferencesIpcInvokeChannel =
  (typeof ReportPreferencesIpcInvokeChannels)[keyof typeof ReportPreferencesIpcInvokeChannels];

export interface ReportPreferencesIpcInvokeMap {
  'report-preferences:get': { request: undefined; response: ReportPreferences };
  'report-preferences:set': { request: ReportPreferences; response: ReportPreferences };
}

export type ReportPreferencesIpcRequest<C extends ReportPreferencesIpcInvokeChannel> =
  ReportPreferencesIpcInvokeMap[C]['request'];
export type ReportPreferencesIpcResponse<C extends ReportPreferencesIpcInvokeChannel> = EcadResult<
  ReportPreferencesIpcInvokeMap[C]['response']
>;

export type ReportPreferencesIpcRequestValidators = {
  readonly [C in ReportPreferencesIpcInvokeChannel]: (
    payload: unknown,
  ) => EcadResult<ReportPreferencesIpcRequest<C>>;
};

export interface EcadReportPreferencesApi {
  get(): Promise<ReportPreferencesIpcResponse<'report-preferences:get'>>;
  set(
    preferences: ReportPreferences,
  ): Promise<ReportPreferencesIpcResponse<'report-preferences:set'>>;
}

/** `window.ecad` der Desktop-App: Contract-API M5 plus die App-Einstellungen der Berichte. */
export interface EcadDesktopApi extends EcadRendererApiM5 {
  readonly reportPreferences: EcadReportPreferencesApi;
}

export function isCsvDialect(value: unknown): value is CsvDialect {
  return CsvDialects.some((dialect) => dialect === value);
}
