import type { EcadResult } from './errors';
import type { PageDisplayList } from './render';
import type { CsvTable } from './reports';

/**
 * Export-Formate PDF und CSV (M5, packages/io). Entscheidung: docs/adr/0033-export-pdf-und-csv.md.
 *
 * io ist rein: Eingaben sind Daten (Display-Listen, Tabellen, Schriftbytes), Ausgabe sind Bytes. Dateien,
 * Dialoge und Kompression (node:zlib) liegen in apps/desktop Main; die Kompressionsfunktion wird injiziert.
 * Gleiche Eingabe → bytegleiche Ausgabe (Golden-Tests).
 */

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/**
 * Dialekte:
 * - `excelDe` (Standard): Trennzeichen `;`, Dezimalkomma (vom Berichtsformat, nicht von io), UTF-8 mit BOM
 *   (Excel erkennt damit Umlaute und `²`), Zeilenende CRLF, Formelschutz an.
 * - `rfc4180`: Trennzeichen `,`, UTF-8 ohne BOM, CRLF, kein Formelschutz (für Skripte/andere Programme).
 */
export const CsvDialects = ['excelDe', 'rfc4180'] as const;
export type CsvDialect = (typeof CsvDialects)[number];

export interface CsvDialectDefinition {
  readonly separator: ';' | ',';
  /** Dezimaltrennzeichen, mit dem der Aufrufer die Tabelle formatieren soll (`ReportFormatOptions`). */
  readonly decimalSeparator: ',' | '.';
  readonly lineEnding: '\r\n';
  readonly byteOrderMark: boolean;
  /**
   * Formelschutz: Zellen, die mit `=`, `+`, `-`, `@`, Tabulator oder CR beginnen, bekommen ein
   * vorangestelltes Hochkomma `'`, damit Tabellenprogramme sie als Text lesen (z. B. `=A1+S1-K1`, `-K1`).
   */
  readonly formulaGuard: boolean;
}

export const CsvDialectDefinitions: Readonly<Record<CsvDialect, CsvDialectDefinition>> = {
  excelDe: {
    separator: ';',
    decimalSeparator: ',',
    lineEnding: '\r\n',
    byteOrderMark: true,
    formulaGuard: true,
  },
  rfc4180: {
    separator: ',',
    decimalSeparator: '.',
    lineEnding: '\r\n',
    byteOrderMark: false,
    formulaGuard: false,
  },
};

/**
 * io `serializeCsv`: Kopfzeile + Zeilen, jede Zeile mit `lineEnding` abgeschlossen. Ein Feld wird in `"`
 * eingeschlossen, wenn es Trennzeichen, `"`, CR, LF oder führende/abschließende Leerzeichen enthält; `"`
 * wird verdoppelt. Formelschutz VOR dem Quoting. Kodierung UTF-8 (eigene Kodierung, kein TextEncoder in io).
 * Fehler (Zeilenlänge ≠ Kopf, Grenzen) → `VALIDATION_FAILED`.
 */
export type SerializeCsv = (table: CsvTable, dialect: CsvDialect) => EcadResult<Uint8Array>;

export const CsvLimits = {
  maxRows: 1_000_000,
  maxColumns: 256,
  maxCellLength: 10_000,
  maxBytes: 128 * 1024 * 1024,
} as const;

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

/** Kompression für Inhaltsströme und Schrift (Main: `zlib.deflateSync`, Stufe fest). `null` = unkomprimiert. */
export type DeflateFunction = (data: Uint8Array) => Uint8Array;

/**
 * Schriftprogramm für die logische Schrift `standard` (TrueType, z. B. die gebündelte Noto Sans Regular,
 * SIL OFL 1.1 – Einbetten und Teilmengen sind erlaubt).
 */
export interface PdfFontProgram {
  readonly bytes: Uint8Array;
}

export interface PdfMetadata {
  readonly title: string;
  readonly author: string;
  readonly subject: string;
  /** Erzeugendes Programm, z. B. `ECAD Studio`. */
  readonly creator: string;
  /** Erzeugungsdatum als ISO-8601 oder `null` (dann ohne Datum – Golden-Tests). */
  readonly creationDate: string | null;
}

/** Lesezeichen (M5 flach, ab M9 als Baum; Grenzen `PdfBookmarkLimits` in projectExport.ts). */
export interface PdfBookmark {
  readonly title: string;
  /** 0-basierter Seitenindex in `pages`. */
  readonly pageIndex: number;
  /** M9 (optional): Untereinträge; zugeklappt ab der zweiten Ebene. Fehlt = ohne. */
  readonly children?: readonly PdfBookmark[] | undefined;
}

export interface PdfDocumentInput {
  /** Je Display-Liste eine Seite; Seitengröße = `sheetWidth`×`sheetHeight` (1/100 mm → pt: × 72 / 2540). */
  readonly pages: readonly PageDisplayList[];
  readonly metadata: PdfMetadata;
  readonly font: PdfFontProgram;
  /** Nur die benutzten Glyphen einbetten (Standard `true`). */
  readonly subsetFont: boolean;
  readonly deflate: DeflateFunction | null;
  readonly bookmarks: readonly PdfBookmark[];
}

/**
 * io `writePdf`: PDF 1.7, reine Vektorausgabe aller `DrawCommand`s (Linien, Polylinien, Rechtecke, Kreise,
 * Bögen als Bézier, Strichmuster aus `LineType`), Text mit eingebetteter Schrift (CIDFontType2,
 * Identity-H, ToUnicode → Text kopierbar/durchsuchbar), Schriftgröße = `height / StandardFontMetrics.capHeightRatio`,
 * `scaleX` als horizontale Skalierung, Drehung über die Textmatrix. Deterministisch: keine Zufallswerte,
 * kein `/ID`, Datum nur aus `metadata.creationDate`, Teilmengen-Kennung aus einem Hash der Glyphenmenge,
 * Objektreihenfolge fest. Fehler (Schrift unlesbar, Grenzen) → `VALIDATION_FAILED`.
 */
export type WritePdf = (input: PdfDocumentInput) => EcadResult<Uint8Array>;

export const PdfLimits = {
  maxPages: 20_000,
  maxCommandsPerPage: 500_000,
  maxFontBytes: 20 * 1024 * 1024,
  maxBytes: 512 * 1024 * 1024,
} as const;
