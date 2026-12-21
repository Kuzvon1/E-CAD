import { CsvDialects, type CsvDialect, type EcadRendererApiM6 } from '@ecad/core/contracts';

/**
 * App-Einstellung „CSV-Dialekt“. Seit M6 (T10) Teil von `AppSettings` (`settings:get`,
 * `settings:set-csv-dialect`); die Kanäle `report-preferences:*` aus M5 sind entfernt. Die Einstellungsdatei
 * wird ladetolerant übernommen (ein vorhandener Dialekt bleibt).
 */
export const DefaultCsvDialect: CsvDialect = 'excelDe';

export interface ReportPreferences {
  readonly csvDialect: CsvDialect;
}

export const DefaultReportPreferences: ReportPreferences = { csvDialect: DefaultCsvDialect };

/** `window.ecad` der Desktop-App (Contract-API M6). */
export type EcadDesktopApi = EcadRendererApiM6;

export function isCsvDialect(value: unknown): value is CsvDialect {
  return CsvDialects.some((dialect) => dialect === value);
}
