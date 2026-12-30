import { ArticleFunctionIpcChannels, type ArticleFunctionIpcMap } from './articleFunctionAids';
import type {
  ArticleImportMapping,
  ArticleImportMode,
  ArticleImportPreview,
  ArticleLibraryInfo,
  ArticleLibraryRecord,
  ArticleSearchQuery,
  ArticleSearchResult,
  ArticleUpsertReport,
} from './articleLibrary';
import type { ArticleData, ArticleKey } from './articles';
import type { DrawnPole } from './deviceFunctions';
import type { EcadResult } from './errors';
import type { CsvDialect } from './exportFormats';
import type { EcadRendererApiM5 } from './reportIpc';
import type { ReportTemplateFile } from './reportTemplates';
import type { TabularImportWarning, TabularRow } from './tabularImport';

/**
 * IPC-Erweiterung M6: Artikelstamm, Import, Datenblatt-Link, Berichtsvorlagen-Dateien, App-Einstellungen.
 * Es gelten alle Regeln aus ipc.ts (Renderer nicht vertrauenswürdig, strenge Validierung in Main, unbekannte
 * Felder abgelehnt, Dateipfade nur aus Main-Dialogen, Antworten als EcadResult). Entscheidungen:
 * docs/adr/0034 (Stamm), 0037 (Import), 0036 (Vorlagendateien).
 *
 * Import-Ablauf (die Datei verlässt Main nie als Ganzes):
 *   `import-open` (Main: Dialog, `stat` ≤ Grenze, lesen, io `parseCsvFile`/`readXlsxFile` mit
 *   `zlib.inflateRawSync`) → Antwort mit Token, Blattübersicht, ersten Zeilen und Vorschlag der Zuordnung
 *   → Renderer zeigt Assistenten → `import-preview` (Main: io `mapArticleRows`) → `import-apply`
 *   (Main: db `upsert` in einer Transaktion) → `import-discard` bzw. automatisch nach 10 min oder beim
 *   nächsten `import-open` (höchstens ein offener Import).
 */

export const ArticleIpcInvokeChannels = {
  libraryInfo: 'article-library:info',
  search: 'article-library:search',
  getByKeys: 'article-library:get-by-keys',
  upsert: 'article-library:upsert',
  deleteByKeys: 'article-library:delete',
  listFacets: 'article-library:list-facets',
  chooseLibrary: 'article-library:choose',
  importOpen: 'article-library:import-open',
  importPreview: 'article-library:import-preview',
  importApply: 'article-library:import-apply',
  importDiscard: 'article-library:import-discard',
  openDatasheet: 'article:open-datasheet',
  importReportTemplate: 'report-template:import',
  exportReportTemplate: 'report-template:export',
  setCsvDialect: 'settings:set-csv-dialect',
  /** M14 (ADR 0089): passende Artikel aus dem Stamm. */
  ...ArticleFunctionIpcChannels,
} as const;

export type ArticleIpcInvokeChannel =
  (typeof ArticleIpcInvokeChannels)[keyof typeof ArticleIpcInvokeChannels];

export interface ArticleImportSheetPreview {
  readonly name: string;
  readonly rowCount: number;
  readonly columnCount: number;
  /** Erste `ArticleImportLimits.previewRows` Zeilen. */
  readonly rows: readonly TabularRow[];
}

export interface ArticleImportOpenResponse {
  /** Zufälliges Token (Main, `crypto.randomUUID`), gültig bis Abschluss/Verwerfen/10 min. */
  readonly token: string;
  /** Nur der Dateiname, nie der Pfad. */
  readonly fileName: string;
  readonly format: 'csv' | 'xlsx';
  readonly sheets: readonly ArticleImportSheetPreview[];
  readonly warnings: readonly TabularImportWarning[];
  readonly proposedMapping: ArticleImportMapping;
}

export interface ArticleImportRequest {
  readonly token: string;
  readonly mapping: ArticleImportMapping;
}

export interface ArticleImportPreviewResponse {
  /** Erste 200 gültige Datensätze (Anzeige) und Zähler. */
  readonly sample: readonly ArticleData[];
  readonly validCount: number;
  readonly errors: ArticleImportPreview['errors'];
  readonly errorCount: number;
  /** Wie viele gültige Schlüssel schon im Stamm sind (werden je nach Modus übersprungen/aktualisiert). */
  readonly existingCount: number;
  /** M14: Wechsler, deren Funktionsziffern der üblichen Reihenfolge widersprechen. Nur Hinweis, gesperrt wird nichts. */
  readonly changeoverHints: {
    readonly count: number;
    /** Die ersten `ArticleImportHintLimit`. */
    readonly items: readonly {
      readonly orderNumber: string;
      readonly found: string;
      readonly expected: string;
    }[];
  };
  /**
   * M14: Funktionen ohne Kontakt, deren Anschlüsse im Schaltzeichen anders heißen und deshalb nur der Reihe nach
   * zugeordnet werden. Nur Hinweis.
   */
  readonly uncertainHints: {
    readonly count: number;
    readonly items: readonly { readonly orderNumber: string; readonly names: string }[];
  };
}

export const ArticleImportHintLimit = 20;

export interface ArticleFacets {
  readonly manufacturers: readonly string[];
  readonly categories: readonly string[];
}

export interface ReportTemplateImportResponse {
  readonly file: ReportTemplateFile;
  /** Ladetoleranz (ADR 0023): entfernte unbekannte Felder/Schlüssel. */
  readonly warnings: readonly string[];
}

export interface ArticleIpcInvokeMap extends ArticleFunctionIpcMap {
  'article-library:info': { request: undefined; response: ArticleLibraryInfo };
  'article-library:search': { request: ArticleSearchQuery; response: ArticleSearchResult };
  'article-library:get-by-keys': {
    request: { readonly keys: readonly ArticleKey[] };
    response: readonly ArticleLibraryRecord[];
  };
  'article-library:upsert': {
    request: { readonly records: readonly ArticleData[]; readonly mode: ArticleImportMode };
    response: ArticleUpsertReport;
  };
  'article-library:delete': { request: { readonly keys: readonly ArticleKey[] }; response: number };
  'article-library:list-facets': { request: undefined; response: ArticleFacets };
  /** Anderen Stamm wählen bzw. neu anlegen (Main-Dialog); Pfad landet in `AppSettings.articleLibraryPath`. */
  'article-library:choose': {
    request: { readonly mode: 'open' | 'create' | 'default' };
    response: ArticleLibraryInfo;
  };
  'article-library:import-open': { request: undefined; response: ArticleImportOpenResponse };
  'article-library:import-preview': {
    request: ArticleImportRequest;
    response: ArticleImportPreviewResponse;
  };
  'article-library:import-apply': { request: ArticleImportRequest; response: ArticleUpsertReport };
  'article-library:import-discard': { request: { readonly token: string }; response: null };
  /**
   * Main: core `validateDatasheetUrl` + `new URL` (nur http/https, ohne Benutzerdaten), native Rückfrage
   * „Link im Browser öffnen? <Host>“, dann `shell.openExternal`. Abbruch → CANCELLED.
   */
  'article:open-datasheet': { request: { readonly url: string }; response: null };
  /** Main: Dialog `*.ecadreport.json`, Größe ≤ `ReportTemplateLimits.maxFileBytes`, reports-Validator. */
  'report-template:import': { request: undefined; response: ReportTemplateImportResponse };
  'report-template:export': {
    request: { readonly file: ReportTemplateFile; readonly suggestedName: string };
    response: null;
  };
  'settings:set-csv-dialect': {
    request: { readonly csvDialect: CsvDialect };
    response: AppSettingsExtensionM6;
  };
}

export type ArticleIpcRequest<C extends ArticleIpcInvokeChannel> =
  ArticleIpcInvokeMap[C]['request'];
export type ArticleIpcResponse<C extends ArticleIpcInvokeChannel> = EcadResult<
  ArticleIpcInvokeMap[C]['response']
>;

export type ArticleIpcRequestValidators = {
  readonly [C in ArticleIpcInvokeChannel]: (payload: unknown) => EcadResult<ArticleIpcRequest<C>>;
};

export const ArticleIpcLimits = {
  maxKeysPerRequest: 2_000,
  maxRecordsPerUpsert: 5_000,
  importTokenTtlMs: 10 * 60 * 1000,
  suggestedNamePattern: '^[^\\\\/:*?"<>|\\x00-\\x1f]{1,100}$',
} as const;

/**
 * Ergänzung von `AppSettings` (Integration T10, ipc.ts). Gespeichert in `<userData>/settings.json`,
 * ladetolerant (fehlend/ungültig → Standard).
 */
export interface AppSettingsExtensionM6 {
  /** Ersetzt `report-preferences:*` aus M5 (Review M5 N1). */
  readonly csvDialect: CsvDialect;
  /** Pfad des Artikelstamms; `null` = Standard `<userData>/articles.ecadparts`. Nur Main setzt ihn (Dialog). */
  readonly articleLibraryPath: string | null;
}

export interface EcadArticleApi {
  libraryInfo(): Promise<ArticleIpcResponse<'article-library:info'>>;
  search(query: ArticleSearchQuery): Promise<ArticleIpcResponse<'article-library:search'>>;
  getByKeys(
    keys: readonly ArticleKey[],
  ): Promise<ArticleIpcResponse<'article-library:get-by-keys'>>;
  upsert(
    records: readonly ArticleData[],
    mode: ArticleImportMode,
  ): Promise<ArticleIpcResponse<'article-library:upsert'>>;
  deleteByKeys(keys: readonly ArticleKey[]): Promise<ArticleIpcResponse<'article-library:delete'>>;
  listFacets(): Promise<ArticleIpcResponse<'article-library:list-facets'>>;
  chooseLibrary(
    mode: 'open' | 'create' | 'default',
  ): Promise<ArticleIpcResponse<'article-library:choose'>>;
  importOpen(): Promise<ArticleIpcResponse<'article-library:import-open'>>;
  importPreview(
    request: ArticleImportRequest,
  ): Promise<ArticleIpcResponse<'article-library:import-preview'>>;
  importApply(
    request: ArticleImportRequest,
  ): Promise<ArticleIpcResponse<'article-library:import-apply'>>;
  importDiscard(token: string): Promise<ArticleIpcResponse<'article-library:import-discard'>>;
  openDatasheet(url: string): Promise<ArticleIpcResponse<'article:open-datasheet'>>;
  /** M14: Artikel, die alle geforderten Pole abdecken. */
  suggest(required: readonly DrawnPole[]): Promise<ArticleIpcResponse<'article-library:suggest'>>;
}

export interface EcadReportTemplateApi {
  importFile(): Promise<ArticleIpcResponse<'report-template:import'>>;
  exportFile(
    file: ReportTemplateFile,
    suggestedName: string,
  ): Promise<ArticleIpcResponse<'report-template:export'>>;
}

/** Renderer-API ab M6 (`window.ecad`, `global.d.ts`). */
export interface EcadRendererApiM6 extends EcadRendererApiM5 {
  readonly articles: EcadArticleApi;
  readonly reportTemplates: EcadReportTemplateApi;
  setCsvDialect(csvDialect: CsvDialect): Promise<ArticleIpcResponse<'settings:set-csv-dialect'>>;
}
