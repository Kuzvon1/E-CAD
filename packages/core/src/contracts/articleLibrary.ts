import type { FunctionNotationErrorReason } from './articleFunctions';
import type { ListArticleCandidates } from './articleFunctionAids';
import type { ArticleData, ArticleKey, ArticleUnit } from './articles';
import type { EcadResult } from './errors';
import type { Logger } from './logger';
import type { Language } from './project';
import type { TabularSheet } from './tabularImport';

/**
 * Globaler Artikelstamm (M6). Entscheidung: docs/adr/0034-artikelstamm-speicherort-und-format.md,
 * Schema: docs/adr/0038-persistenz-migration-7.md (Abschnitt Artikelstamm).
 *
 * - Eigene SQLite-Datei (Standard `<userData>/articles.ecadparts`, `PRAGMA application_id = 0x45434150`
 *   „ECAP“), eigene Schemaversion und Migrationskette, getrennt von `.ecad`.
 * - Nur der Main-Prozess öffnet sie (`@ecad/db` `createArticleLibraryStore`, in `composition.ts`). Der
 *   Renderer sucht/ändert über IPC (articleIpc.ts). Anders als die Projektdatei gibt es KEINE Arbeitskopie:
 *   jede Änderung ist eine SQLite-Transaktion direkt auf der Datei (Stamm ist eine Datenbank, kein Dokument);
 *   vor einer Migration wird eine Sicherungskopie angelegt.
 * - Projekte bekommen Kopien (articles.ts). Der Stamm wird nie von einem Projekt aus still geändert.
 */

export const ArticleLibraryFile = {
  extension: '.ecadparts',
  defaultFileName: 'articles.ecadparts',
  applicationId: 0x45434150,
} as const;

/** Datensatz im Stamm. */
export interface ArticleLibraryRecord extends ArticleData {
  /** Stabile ID im Stamm (UUID v4); nur intern, Projekte verweisen über den Schlüssel. */
  readonly libraryId: string;
  /** ISO-8601 UTC der letzten Änderung (Anzeige; nicht Teil des Abgleichs). */
  readonly modifiedAt: string;
}

export interface ArticleSearchQuery {
  /**
   * Suchtext: alle Wörter (durch Leerzeichen getrennt) müssen in Hersteller, Bestellnummer, Typ,
   * Bezeichnung, Warengruppe oder ECLASS-Code vorkommen (ohne Groß-/Kleinschreibung, Teilwort). '' = alle.
   */
  readonly text: string;
  readonly manufacturer?: string | undefined;
  readonly category?: string | undefined;
  /** ECLASS-Präfix, z. B. `27-37` (Ebenen 1–2). */
  readonly eclassPrefix?: string | undefined;
  readonly offset: number;
  /** 1..`ArticleLibraryLimits.maxSearchLimit`. */
  readonly limit: number;
}

export interface ArticleSearchResult {
  /** Zahl der passenden Zeilen im Stamm (inkl. ungültiger), Grundlage für `offset`/`limit`. */
  readonly total: number;
  /** Sortiert nach Hersteller, Bestellnummer (natürlich, codepunktbasiert). */
  readonly items: readonly ArticleLibraryRecord[];
  /** Ungültige Datensätze dieser Seite, die in `items` fehlen (M6 Review W1). */
  readonly skippedInvalid?: number | undefined;
}

export const ArticleImportModes = ['addNew', 'addAndUpdate'] as const;
/** `addNew`: vorhandene Schlüssel bleiben unverändert (übersprungen); `addAndUpdate`: werden überschrieben. */
export type ArticleImportMode = (typeof ArticleImportModes)[number];

export interface ArticleUpsertReport {
  readonly added: number;
  readonly updated: number;
  readonly unchanged: number;
  readonly skipped: number;
}

export interface ArticleLibraryInfo {
  readonly path: string;
  readonly schemaVersion: number;
  readonly articleCount: number;
}

/** Sitzung auf einer Stammdatei (db, nur Main). Alle Methoden synchron wie `node:sqlite`. */
export interface ArticleLibrarySession {
  info(): EcadResult<ArticleLibraryInfo>;
  search(query: ArticleSearchQuery): EcadResult<ArticleSearchResult>;
  /**
   * Unbekannte Schlüssel fehlen im Ergebnis, ebenso ungültige Datensätze (sie gelten als nicht vorhanden und
   * lassen sich per `upsert` überschreiben oder per `deleteByKeys` löschen). Höchstens `maxKeysPerRequest`.
   */
  getByKeys(keys: readonly ArticleKey[]): EcadResult<readonly ArticleLibraryRecord[]>;
  /** In EINER Transaktion; jeder Datensatz wird mit core `validateArticleData` geprüft (Fehler → nichts geschrieben). */
  upsert(records: readonly ArticleData[], mode: ArticleImportMode): EcadResult<ArticleUpsertReport>;
  deleteByKeys(keys: readonly ArticleKey[]): EcadResult<number>;
  listManufacturers(): EcadResult<readonly string[]>;
  listCategories(): EcadResult<readonly string[]>;
  /** M14: Vorauswahl für den Artikelvorschlag (ADR 0089, 0090). */
  readonly listCandidates: ListArticleCandidates;
  close(): void;
}

export interface ArticleLibraryStoreOptions {
  readonly logger: Logger;
  /** Zeitquelle für `modifiedAt` (injiziert, Tests deterministisch). */
  readonly now: () => Date;
}

/**
 * db `createArticleLibraryStore`. `open` legt eine fehlende Datei an (`createIfMissing`), migriert ältere
 * Schemata (Sicherungskopie `<name>.bak-v<alt>` vorher), lehnt fremde `application_id` und neuere Schemata
 * ab (`FILE_CORRUPT` bzw. `SCHEMA_TOO_NEW`). `PRAGMA busy_timeout` gesetzt (zweite App-Instanz).
 */
export interface ArticleLibraryStore {
  open(
    path: string,
    options: { readonly createIfMissing: boolean },
  ): EcadResult<ArticleLibrarySession>;
}

export type ArticleLibraryStoreFactory = (
  options: ArticleLibraryStoreOptions,
) => ArticleLibraryStore;

export const ArticleLibraryLimits = {
  maxSearchLimit: 500,
  maxKeysPerRequest: 2_000,
  maxRecordsPerUpsert: 100_000,
  maxArticles: 1_000_000,
  /** Suche über 100 000 Artikel, Median. */
  searchBudgetMs: 200,
  /** Import 20 000 Zeilen inkl. Prüfung und Transaktion, Median. */
  import20kBudgetMs: 3_000,
} as const;

// ---------------------------------------------------------------------------
// Import-Zuordnung (io, rein)
// ---------------------------------------------------------------------------

/** Zielfelder einer Importspalte. Nur ergänzen. */
export const ArticleImportFields = [
  'manufacturer',
  'orderNumber',
  'typeDesignation',
  'description',
  'category',
  'unit',
  'price',
  'currency',
  'width',
  'height',
  'depth',
  'datasheetUrl',
  'eclassCode',
  'eclassVersion',
  'accessories',
  /** M14: Kurzschreibweise (ADR 0088). */
  'functions',
] as const;
export type ArticleImportField = (typeof ArticleImportFields)[number];

/**
 * Zuordnung Tabelle → Artikeldaten (vom Anwender im Import-Assistenten bestätigt).
 * Zahlen: XLSX-Zahlzellen immer mit Punkt; Textzellen nach `decimalSeparator`, Tausendertrennzeichen (das
 * jeweils andere Zeichen, Leerzeichen, schmales Leerzeichen) werden entfernt; Währungszeichen am Rand
 * (`€`, `EUR`) werden beim Preis ignoriert. Einheit: Text `Stk`, `St`, `pcs`, `piece` → `piece`; `m`,
 * `meter`, `Meter` → `meter`; sonst Fehler der Zeile. ECLASS: `27371401` oder `27-37-14-01` → normalisiert.
 * Zubehörspalte: Einträge durch `;` getrennt, je `Bestellnummer` oder `<Menge>x <Bestellnummer>` (Hersteller
 * = der des Artikels).
 */
export interface ArticleImportMapping {
  readonly sheetIndex: number;
  /** 1-basierte Zeile der Spaltenköpfe, 0 = keine Kopfzeile. */
  readonly headerRow: number;
  /** 1-basierte erste Datenzeile (> `headerRow`). */
  readonly firstDataRow: number;
  /** Zielfeld → 0-basierter Spaltenindex. `orderNumber` ist Pflicht; `manufacturer` Spalte oder Vorgabe. */
  readonly columns: Readonly<Partial<Record<ArticleImportField, number>>>;
  /** Zusätzliche Spalten als freie Merkmale (`ArticleData.properties`). */
  readonly propertyColumns: readonly { readonly column: number; readonly key: string }[];
  readonly defaults: {
    /** Hersteller, wenn keine Spalte oder Zelle leer ('' = Pflichtfehler). */
    readonly manufacturer: string;
    readonly currency: string;
    readonly unit: ArticleUnit;
  };
  readonly decimalSeparator: ',' | '.';
  /** Einheit der Maßspalten. */
  readonly dimensionUnit: 'mm' | 'cm' | 'm';
  readonly mode: ArticleImportMode;
}

export const ArticleImportRowErrorReasons = [
  'missingOrderNumber',
  'missingManufacturer',
  'invalidNumber',
  'invalidUnit',
  'invalidCurrency',
  'invalidUrl',
  'invalidEclass',
  'invalidAccessory',
  'tooLong',
  /** Schlüssel kommt in der Datei mehrfach vor: die LETZTE Zeile gilt, frühere werden gemeldet. */
  'duplicateInFile',
  /** M14: Spalte „Funktionen“, Stelle und Grund in `position` und `notation`. */
  'invalidFunctions',
] as const;
export type ArticleImportRowErrorReason = (typeof ArticleImportRowErrorReasons)[number];

export interface ArticleImportRowError {
  /** 1-basierte Zeile der Datei. */
  readonly row: number;
  readonly field: ArticleImportField | null;
  readonly reason: ArticleImportRowErrorReason;
  /** M14, Spalte „Funktionen“: 1-basierte Stelle in der Zelle und genauer Grund. */
  readonly position?: number | undefined;
  readonly notation?: FunctionNotationErrorReason | undefined;
  /** Das fehlerhafte Stück der Zelle, höchstens 40 Zeichen. Vorhanden genau dann, wenn `notation` vorhanden ist. */
  readonly found?: string | undefined;
}

export interface ArticleImportPreview {
  /** Gültige Datensätze (normalisiert, geprüft mit core `validateArticleData`). */
  readonly records: readonly ArticleData[];
  /** Zeilen mit Fehler werden nicht übernommen (höchstens `maxReportedErrors` einzeln, Rest gezählt). */
  readonly errors: readonly ArticleImportRowError[];
  readonly errorCount: number;
  /** Zeilen, die vollständig leer waren. */
  readonly emptyRows: number;
}

export const ArticleImportLimits = {
  maxReportedErrors: 500,
  /** Zeilen, die die Vorschau im Assistenten zeigt. */
  previewRows: 200,
} as const;

/**
 * io `proposeArticleImportMapping`: Vorschlag aus den Spaltenköpfen (eigene Synonymliste de/en wie
 * „Hersteller“, „Bestellnummer“, „Artikelnummer“, „Typ“, „Preis“, „Breite“ …; keine Nachbildung
 * herstellerspezifischer Exportformate). Kopfzeile = erste nichtleere Zeile.
 */
export type ProposeArticleImportMapping = (
  sheet: TabularSheet,
  language: Language,
) => ArticleImportMapping;

/** io `mapArticleRows` (rein). Ungültige Zuordnung (Spaltenindex außerhalb, Pflichtfeld fehlt) → `VALIDATION_FAILED`. */
export type MapArticleRows = (
  sheet: TabularSheet,
  mapping: ArticleImportMapping,
) => EcadResult<ArticleImportPreview>;

/** io: Zuordnung aus dem Renderer streng prüfen (unbekannte Felder abgelehnt). */
export type ValidateArticleImportMapping = (payload: unknown) => EcadResult<ArticleImportMapping>;
