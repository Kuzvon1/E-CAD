import {
  CsvDialects,
  type CsvDialect,
  type EcadRendererApiM6,
  type EcadResult,
} from '@ecad/core/contracts';

/**
 * App-Einstellung „CSV-Dialekt“. Seit M6 (T10) Teil von `AppSettings` (`settings:get`,
 * `settings:set-csv-dialect`); die Kanäle `report-preferences:*` aus M5 sind entfernt. Die Einstellungsdatei
 * wird ladetolerant übernommen (ein vorhandener Dialekt bleibt).
 *
 * `EcadDesktopApi.reportPreferences` ist nur noch eine Übergangsfassung für das Berichtsfenster (M5), die der
 * Preload auf `settings:get`/`settings:set-csv-dialect` abbildet. Das Berichtsfenster soll auf
 * `api.settings.get()` und `api.setCsvDialect()` umgestellt werden; danach entfällt dieses Objekt.
 */
export const DefaultCsvDialect: CsvDialect = 'excelDe';

export interface ReportPreferences {
  readonly csvDialect: CsvDialect;
}

export const DefaultReportPreferences: ReportPreferences = { csvDialect: DefaultCsvDialect };

export interface EcadReportPreferencesApi {
  get(): Promise<EcadResult<ReportPreferences>>;
  set(preferences: ReportPreferences): Promise<EcadResult<ReportPreferences>>;
}

/** `window.ecad` der Desktop-App: Contract-API M6 plus die Übergangsfassung der Berichtseinstellungen. */
export interface EcadDesktopApi extends EcadRendererApiM6 {
  readonly reportPreferences: EcadReportPreferencesApi;
}

export function isCsvDialect(value: unknown): value is CsvDialect {
  return CsvDialects.some((dialect) => dialect === value);
}
