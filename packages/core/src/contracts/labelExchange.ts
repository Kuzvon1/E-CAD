import type { Command, DocumentState } from './commands';
import type { EntityId } from './document';
import type { EcadResult } from './errors';
import type { DeflateFunction } from './exportFormats';
import type { Language } from './project';
import type { ReportTable } from './reports';
import type { InflateRawFunction } from './tabularImport';

/**
 * Excel: Berichte als XLSX und Beschriftungs-Roundtrip (M9). Entscheidung:
 * docs/adr/0053-excel-export-und-beschriftungen.md.
 */

// ---------------------------------------------------------------------------
// XLSX schreiben (io)
// ---------------------------------------------------------------------------

/** `number`: Dezimaltext mit Punkt (`12.5`). Text wird immer als Text gespeichert, nie als Formel. */
export type XlsxCell = { readonly kind: 'text' | 'number'; readonly value: string } | null;

export interface XlsxColumn {
  readonly header: string;
  /** Breite in Zeichen (1..100). */
  readonly width: number;
  readonly hidden?: boolean | undefined;
  /** Zum Bearbeiten gedacht: heller Hintergrund. Kein Blattschutz. */
  readonly editable?: boolean | undefined;
}

export interface XlsxSheet {
  /** 1..31 Zeichen, ohne `[]:*?/\`; eindeutig ohne Groß-/Kleinschreibung. */
  readonly name: string;
  readonly columns: readonly XlsxColumn[];
  readonly rows: readonly (readonly XlsxCell[])[];
}

export const XlsxWriteLimits = {
  maxSheets: 50,
  maxRows: 100_000,
  maxColumns: 200,
  maxCellLength: 10_000,
  maxCells: 1_000_000,
} as const;

/**
 * io `writeXlsx`: Kopfzeile fett und fixiert, AutoFilter, Text als Shared Strings mit Format „Text“. ZIP mit
 * festem Zeitstempel (1980-01-01) und fester Reihenfolge: gleiche Eingabe und Kompression → bytegleich.
 * `deflateRaw`: Rohstrom ohne zlib-Kopf (Main: `zlib.deflateRawSync`); `null` = ungepackt.
 */
export type WriteXlsx = (
  sheets: readonly XlsxSheet[],
  deflateRaw: DeflateFunction | null,
) => EcadResult<Uint8Array>;

/**
 * reports `reportTableToXlsx`: ein Blatt je Bericht, Spalten wie die CSV. Zahl nur, wo `ReportRow.values` eine
 * Zahl liefert und die Spalte eine Menge, Länge oder einen Geldbetrag zeigt; Kennzeichen und Nummern bleiben Text.
 */
export type ReportTableToXlsx = (table: ReportTable) => XlsxSheet;

// ---------------------------------------------------------------------------
// Beschriftungen (core)
// ---------------------------------------------------------------------------

/**
 * Bearbeitbare Texte, je Art ein Blatt:
 * - `device`: Funktionstext `Device.description`
 * - `terminal`: Bemerkung an Klemme oder Pin
 * - `groupMarker`: Beschriftung des Gruppenschilds in der Leiste
 * - `page`: Seitentitel
 * - `structure`: Beschreibung des Strukturknotens
 * Kennzeichen, Klemmennamen und Leitungsnummern stehen nur zur Information in der Datei. SPS-Texte laufen über
 * den SPS-Austausch (ADR 0042).
 */
export const LabelEntryKinds = ['device', 'terminal', 'groupMarker', 'page', 'structure'] as const;
export type LabelEntryKind = (typeof LabelEntryKinds)[number];

export interface LabelEntry {
  readonly kind: LabelEntryKind;
  /** Entitäts-ID; steht in einer ausgeblendeten Spalte und ist der einzige Schlüssel. */
  readonly id: EntityId;
  /** Vollständiges Kennzeichen bzw. Seitenkennung, nur Information. */
  readonly designation: string;
  /** Weitere Information (Ort, Leiste, Seitenart), schon übersetzt. */
  readonly info: string;
  /** Text beim Export. */
  readonly text: string;
}

export interface LabelExchangeModel {
  /** Nach Art, dann wie im Navigator. */
  readonly entries: readonly LabelEntry[];
}

/** Zeile aus der Datei. `exported` = Text beim Export (ausgeblendete Spalte). */
export interface LabelFileEntry {
  readonly kind: LabelEntryKind;
  readonly id: EntityId;
  readonly designation: string;
  readonly text: string;
  readonly exported: string;
  /** Blatt und Zeile (1-basiert) für Meldungen. */
  readonly sheet: string;
  readonly row: number;
}

/** core `buildLabelExchange`. */
export type BuildLabelExchange = (state: DocumentState, language: Language) => LabelExchangeModel;

/**
 * - `update`: Projekttext entspricht dem Stand beim Export, die Datei hat einen neuen.
 * - `conflict`: Projekt und Datei haben den Text seit dem Export verschieden geändert.
 * - `missing`: Eintrag gibt es im Projekt nicht (mehr).
 * - `invalid`: zu lang, verbotene Zeichen oder Zeilenumbruch, wo keiner erlaubt ist.
 */
export const LabelImportActions = ['update', 'conflict', 'missing', 'invalid'] as const;
export type LabelImportAction = (typeof LabelImportActions)[number];

export interface LabelImportItem {
  readonly action: LabelImportAction;
  readonly kind: LabelEntryKind;
  readonly id: EntityId;
  readonly designation: string;
  readonly before: string;
  readonly after: string;
  readonly sheet: string;
  readonly row: number;
}

export interface LabelImportPlan {
  readonly items: readonly LabelImportItem[];
  readonly unchangedCount: number;
}

/** core `planLabelImport`. Im Projekt vorhandene, in der Datei fehlende Einträge bleiben unverändert. */
export type PlanLabelImport = (
  state: DocumentState,
  entries: readonly LabelFileEntry[],
) => LabelImportPlan;

/** core `createLabelImportCommand`: ein Undo-Schritt. Konflikte nur mit ausdrücklich gewählter ID. */
export type CreateLabelImportCommand = (
  entries: readonly LabelFileEntry[],
  options: { readonly overwriteConflictIds: readonly EntityId[] },
) => Command;

// ---------------------------------------------------------------------------
// Beschriftungsmappe (io)
// ---------------------------------------------------------------------------

/**
 * Blatt- und Spaltenköpfe. Der Leser erkennt beide Sprachen ohne Groß-/Kleinschreibung in beliebiger
 * Spaltenreihenfolge und ignoriert fremde Blätter und Spalten. Köpfe nie ändern, nur ergänzen.
 */
export const LabelSheetNames = {
  device: { de: 'Betriebsmittel', en: 'Devices' },
  terminal: { de: 'Klemmen und Pins', en: 'Terminals and pins' },
  groupMarker: { de: 'Gruppenschilder', en: 'Group markers' },
  page: { de: 'Seiten', en: 'Pages' },
  structure: { de: 'Struktur', en: 'Structure' },
} as const satisfies Readonly<Record<LabelEntryKind, { readonly de: string; readonly en: string }>>;

export const LabelColumns = {
  designation: { de: 'Kennzeichen', en: 'Designation' },
  info: { de: 'Information', en: 'Information' },
  text: { de: 'Text', en: 'Text' },
  /** Ausgeblendet. */
  id: { de: 'ID (nicht ändern)', en: 'ID (do not change)' },
  exported: { de: 'Stand beim Export', en: 'Text at export' },
} as const;
export type LabelColumn = keyof typeof LabelColumns;

export const LabelProblemCodes = [
  'fileTooLarge',
  'unreadable',
  /** Kein Blatt mit den Spalten Text, ID und Stand beim Export. */
  'noLabelSheet',
  'missingColumn',
  'invalidId',
  'duplicateId',
  /** Text oder Stand beim Export: Formel ohne gespeicherten Wert. */
  'formulaWithoutValue',
  /** Text oder Stand beim Export: Excel-Fehlerwert. */
  'errorValue',
] as const;
export type LabelProblemCode = (typeof LabelProblemCodes)[number];

export interface LabelImportProblem {
  readonly code: LabelProblemCode;
  readonly sheet: string | null;
  readonly row: number | null;
  readonly params: Readonly<Record<string, string | number>>;
}

/** Ganz oder gar nicht; leere Zeilen werden übergangen, höchstens 200 Probleme. */
export type LabelReadOutcome =
  | { readonly ok: true; readonly entries: readonly LabelFileEntry[] }
  | { readonly ok: false; readonly problems: readonly LabelImportProblem[] };

/** io `writeLabelWorkbook`: alle fünf Blätter, auch leere. */
export type WriteLabelWorkbook = (
  model: LabelExchangeModel,
  language: Language,
  deflateRaw: DeflateFunction | null,
) => EcadResult<Uint8Array>;

/** io `readLabelWorkbook`: über `readXlsxFile` mit dessen Grenzen. */
export type ReadLabelWorkbook = (
  bytes: Uint8Array,
  inflateRaw: InflateRawFunction,
) => LabelReadOutcome;
