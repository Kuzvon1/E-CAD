import type { EcadResult } from './errors';

/**
 * Tabellen-Import aus CSV und XLSX (M6, packages/io). Entscheidung:
 * docs/adr/0037-import-csv-und-xlsx.md.
 *
 * Importdateien sind NICHT vertrauenswürdig. io ist rein (keine Node-APIs, `types: []`): Main liest die Datei
 * (Größe vorher prüfen), übergibt Bytes und – für XLSX – eine Entpackfunktion (`node:zlib.inflateRawSync`
 * mit `maxOutputLength`). io liefert ein neutrales Tabellenmodell; die Bedeutung der Spalten kommt erst
 * über die Zuordnung (articleLibrary.ts `ArticleImportMapping`).
 *
 * Es werden ausschließlich offene Formate gelesen: CSV (RFC 4180 und übliche Excel-Varianten) und Office
 * Open XML SpreadsheetML (ECMA-376/ISO/IEC 29500) als Teilmenge. Keine herstellerspezifischen
 * Artikel-Exportformate.
 */

/** Zellart: XLSX unterscheidet Zahl/Text/Wahrheitswert/Fehler; CSV liefert immer `text`. */
export const TabularCellKinds = ['text', 'number', 'boolean', 'error'] as const;
export type TabularCellKind = (typeof TabularCellKinds)[number];

/**
 * Eine Zelle. `value`:
 * - `text`: der Text (CSV ohne Anführungszeichen; XLSX aus Shared Strings/Inline-Text, Rich-Text verkettet).
 * - `number`: XLSX-Rohwert als Dezimaltext mit Punkt, wie in der Datei (`12.5`, `1.2E-3`); KEINE Datums-
 *   oder Formatumrechnung (Anzeigeformate werden ignoriert).
 * - `boolean`: `'1'`/`'0'`. `error`: Fehlertext der Datei (`#N/A`).
 * Formeln: nur der zwischengespeicherte Wert zählt; Formeln werden nie ausgewertet.
 */
export interface TabularCell {
  readonly kind: TabularCellKind;
  readonly value: string;
}

/** Zeile: Zellen nach Spaltenindex (0-basiert); fehlende/leere Zellen sind `null`. */
export type TabularRow = readonly (TabularCell | null)[];

export interface TabularSheet {
  /** Blattname (XLSX) bzw. Dateiname ohne Endung (CSV). */
  readonly name: string;
  /** Zeilen ab Zeile 1 der Datei; leere Zeilen bleiben als leeres Array erhalten (Zeilennummern stimmen). */
  readonly rows: readonly TabularRow[];
  /** Größte Spaltenzahl über alle Zeilen. */
  readonly columnCount: number;
}

export const TabularImportWarningCodes = [
  /** CSV war nicht gültiges UTF-8 und wurde als Windows-1252 gelesen. */
  'decodedAsWindows1252',
  /** Ausgeblendete oder sehr große Blätter wurden übersprungen. */
  'sheetSkipped',
  /** Zellen mit Formel: nur der gespeicherte Wert wurde übernommen; fehlt er, ist die Zelle leer. */
  'formulaWithoutCachedValue',
  /** Zelltext auf `maxCellLength` gekürzt. */
  'cellTruncated',
] as const;
export type TabularImportWarningCode = (typeof TabularImportWarningCodes)[number];

export interface TabularImportWarning {
  readonly code: TabularImportWarningCode;
  readonly params: Readonly<Record<string, string | number>>;
}

export interface TabularWorkbook {
  readonly format: 'csv' | 'xlsx';
  readonly sheets: readonly TabularSheet[];
  readonly warnings: readonly TabularImportWarning[];
}

/**
 * Grenzen (gegen übergroße Dateien, Zip-Bomben, Entitätsangriffe). Verletzung → `VALIDATION_FAILED` mit
 * `detail`, nie ein Absturz. Main prüft `maxFileBytes` vor dem Lesen per `stat` UND nach dem Lesen.
 */
export const TabularImportLimits = {
  maxFileBytes: 20 * 1024 * 1024,
  maxRows: 100_000,
  maxColumns: 200,
  maxCellLength: 10_000,
  /** M9 (Review M6 N5): Zellen der ganzen Datei (XLSX auch aufgefüllte leere Plätze, CSV nur
   * nicht leere); darüber `VALIDATION_FAILED`. */
  maxCells: 2_000_000,
  maxSheets: 50,
  /** XLSX: Einträge im ZIP-Verzeichnis. */
  maxZipEntries: 2_000,
  /** XLSX: größte entpackte Größe eines Eintrags und Summe aller gelesenen Einträge. */
  maxEntryUncompressedBytes: 64 * 1024 * 1024,
  maxTotalUncompressedBytes: 128 * 1024 * 1024,
  /** XLSX: größtes Verhältnis entpackt/gepackt je Eintrag (Zip-Bomben). */
  maxCompressionRatio: 200,
  /** XML: größte Verschachtelungstiefe und größte Zahl Shared Strings. */
  maxXmlDepth: 64,
  maxSharedStrings: 1_000_000,
} as const;

/**
 * CSV-Optionen. `separator: 'auto'` (Standard): Häufigkeit von `;`, `,`, Tabulator außerhalb von
 * Anführungszeichen in den ersten 50 Zeilen; Gleichstand → `;`.
 * Kodierung: BOM UTF-8 → UTF-8; gültiges UTF-8 → UTF-8; sonst Windows-1252 (übliche Ausgabe von Excel
 * „CSV (Trennzeichen-getrennt)“) mit Warnung `decodedAsWindows1252`. UTF-16 → Fehler mit Hinweis.
 */
export interface CsvParseOptions {
  readonly separator?: ';' | ',' | '\t' | 'auto' | undefined;
  /** Blattname im Ergebnis. */
  readonly sheetName: string;
}

/** io `parseCsvFile` (eigene Dekodierung, kein TextDecoder). */
export type ParseCsvFile = (
  bytes: Uint8Array,
  options: CsvParseOptions,
) => EcadResult<TabularWorkbook>;

/**
 * Entpacken eines Deflate-Rohstroms (ZIP-Methode 8). Main: `zlib.inflateRawSync(data, { maxOutputLength })`.
 * MUSS bei Überschreitung von `maxOutputLength` werfen; io fängt und meldet `VALIDATION_FAILED`.
 */
export type InflateRawFunction = (data: Uint8Array, maxOutputLength: number) => Uint8Array;

/**
 * io `readXlsxFile`: eigener Leser (ADR 0037), keine Fremdabhängigkeit.
 * ZIP: Ende-Verzeichnis suchen, zentrales Verzeichnis lesen; nur Methoden 0 (stored) und 8 (deflate); kein
 * ZIP64, keine Verschlüsselung, keine Datenträger-Aufteilung; Namen nur ASCII ohne `..`/absoluten Pfad;
 * CRC-32 prüfen; Grenzen aus `TabularImportLimits` vor und während des Entpackens.
 * XML: eigener Tokenizer; `<!DOCTYPE`/`<!ENTITY` → Fehler (keine externen oder internen Entitäten), nur die
 * fünf vordefinierten Entitäten und numerische Zeichenreferenzen; Namensräume über Präfix-Auflösung.
 * Gelesen werden nur `[Content_Types].xml`, `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`,
 * `xl/sharedStrings.xml` und die Arbeitsblätter (`c@r`, `c@t`, `v`, `is`). `xlsm`/Makros werden nie
 * ausgeführt (nur gelesen wie `xlsx`), `xls` (binär) wird abgelehnt.
 */
export type ReadXlsxFile = (
  bytes: Uint8Array,
  inflateRaw: InflateRawFunction,
) => EcadResult<TabularWorkbook>;
