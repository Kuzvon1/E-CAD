import type { Command, DocumentState } from './commands';
import type { EntityId } from './document';
import type { DeflateFunction } from './exportFormats';
import type { EcadResult } from './errors';
import type { Language, ProjectInfo } from './project';
import type { InflateRawFunction } from './tabularImport';

/**
 * Mehrsprachige Projekttexte (M10). Entscheidung: docs/adr/0063-projektwoerterbuch.md.
 *
 * Das Projekt hat EINE Quellsprache; Texte bleiben, wo sie sind. Übersetzungen stehen in einem Wörterbuch,
 * Schlüssel ist der Quelltext. Ausgegeben wird über eine Sprachsicht des Dokuments (`LocalizeDocument`), die
 * Zeichnung, Schriftfeld und Berichte unverändert verarbeiten.
 */

/** Sprachcode wie `de`, `en`, `pt-BR`. Unabhängig von den Sprachen der Oberfläche. */
export type LanguageCode = string;

/** Übersetzbare Texte. Kennzeichen, Klemmennamen, Nummern, Adressen und SPS-Symbolnamen gehören nie dazu. */
export const TranslatableTextKinds = [
  'device',
  'terminal',
  'groupMarker',
  'page',
  'structure',
  'graphicText',
  'plcChannel',
  'potential',
  'article',
  'cableType',
  'terminalType',
  'cabinet',
  'reportTitle',
  'project',
  'projectProperty',
  'revision',
  /** Feste Texte der Schriftfeldvorlagen, nicht die Platzhalterfelder. */
  'templateText',
  /** Bauart-Text der SPS-Baugruppe. */
  'plcModule',
] as const;
export type TranslatableTextKind = (typeof TranslatableTextKinds)[number];

/** `all` gilt überall; ein Eintrag für eine Textart geht ihm vor (z. B. „Ein“ am Taster und als Artikeltext). */
export type TranslationScope = 'all' | TranslatableTextKind;

/** Wörterbucheintrag (Entität `translation`). */
export interface Translation {
  readonly id: EntityId;
  readonly scope: TranslationScope;
  /** Zeichengenau wie am Objekt; eindeutig je `scope`. */
  readonly source: string;
  /** Nur nicht leere Übersetzungen. */
  readonly texts: Readonly<Record<LanguageCode, string>>;
}

/** `ProjectSettings.languages`. */
export interface LanguageSettings {
  readonly source: LanguageCode;
  /** Ohne `source`, ohne Doppelte. */
  readonly targets: readonly LanguageCode[];
}

export const DefaultLanguageSettings: LanguageSettings = { source: 'de', targets: [] };

export const TranslationLimits = {
  languagePattern: '^[a-z]{2}(-[A-Z]{2})?$',
  maxTargets: 20,
  maxEntries: 100_000,
  textMaxLength: 2_000,
} as const;

/** Feste Texte (Spaltenköpfe, Seitenarten) gibt es nur in `Language`: Zielsprache, sonst Englisch. */
export type ResolveFixedTextLanguage = (language: LanguageCode) => Language;

export interface LocalizedDocument {
  readonly state: DocumentState;
  readonly projectInfo: ProjectInfo;
  /** Verschiedene Texte, für die der Quelltext eingesetzt wurde. */
  readonly missingCount: number;
}

/**
 * core `localizeDocument`: nur zum Anzeigen und Ausgeben, nie Grundlage eines Befehls. Quellsprache → dieselben
 * Objekte zurück. Fehlende Übersetzung → Quelltext, nie leer. Zu lange Übersetzung wird schon beim Eingeben
 * abgelehnt, wenn sie die Grenze des Zielfelds überschreitet.
 */
export type LocalizeDocument = (
  state: DocumentState,
  projectInfo: ProjectInfo,
  language: LanguageCode,
) => LocalizedDocument;

/** Zeile im Übersetzungsmanager: jeder vorkommende Text einmal je Textart, dazu unbenutzte Einträge. */
export interface TranslationRow {
  readonly translationId: EntityId | null;
  readonly scope: TranslationScope;
  readonly source: string;
  readonly texts: Readonly<Record<LanguageCode, string>>;
  /** Vorkommen; 0 = unbenutzt. */
  readonly usageCount: number;
  readonly kinds: readonly TranslatableTextKind[];
  /** Erste Fundstelle zum Anspringen. */
  readonly firstUse: { readonly kind: TranslatableTextKind; readonly id: EntityId } | null;
}

export type CollectTranslationRows = (
  state: DocumentState,
  projectInfo: ProjectInfo,
) => readonly TranslationRow[];

// ---------------------------------------------------------------------------
// Austausch (CSV, XLSX)
// ---------------------------------------------------------------------------

/** Schlüssel ist (Bereich, Quelltext), keine ID: Die Datei passt auch in ein anderes Projekt. */
export const TranslationColumns = {
  scope: { de: 'Bereich', en: 'Scope' },
  source: { de: 'Quelltext', en: 'Source text' },
  usage: { de: 'Vorkommen', en: 'Occurrences' },
} as const;
/** Je Zielsprache eine Spalte mit dem Sprachcode als Kopf, dazu eine ausgeblendete mit diesem Zusatz. */
export const TranslationExportedSuffix = ' (Stand beim Export)';

export interface TranslationTable {
  readonly source: LanguageCode;
  readonly targets: readonly LanguageCode[];
  readonly rows: readonly TranslationTableRow[];
}

export interface TranslationTableRow {
  readonly scope: TranslationScope;
  readonly source: string;
  readonly texts: Readonly<Record<LanguageCode, string>>;
  /** Stand beim Export; `null` in Dateien ohne diese Spalten (dann ist jede Abweichung ein Konflikt). */
  readonly exported: Readonly<Record<LanguageCode, string>> | null;
  readonly usageCount: number;
  /** 1-basiert; 0 beim Schreiben. */
  readonly row: number;
}

export const TranslationProblemCodes = [
  'unreadable',
  'missingColumn',
  'noLanguageColumn',
  'unknownScope',
  'duplicateRow',
  'errorValue',
  'formulaWithoutValue',
] as const;
export type TranslationProblemCode = (typeof TranslationProblemCodes)[number];

export type TranslationReadOutcome =
  | { readonly ok: true; readonly table: TranslationTable }
  | {
      readonly ok: false;
      readonly problems: readonly {
        readonly code: TranslationProblemCode;
        readonly row: number | null;
        readonly params: Readonly<Record<string, string | number>>;
      }[];
    };

/** io `writeTranslationXlsx`/`writeTranslationCsv`: über `writeXlsx` und `serializeCsv`. */
export type WriteTranslationXlsx = (
  table: TranslationTable,
  language: Language,
  deflateRaw: DeflateFunction | null,
) => EcadResult<Uint8Array>;

/** io `readTranslationFile`: Format am Inhalt erkannt, über `readXlsxFile` bzw. `parseCsvFile`. */
export type ReadTranslationFile = (
  bytes: Uint8Array,
  inflateRaw: InflateRawFunction,
) => TranslationReadOutcome;

/**
 * `add`, `update` wie Beschriftungen; `conflict`: im Projekt und in der Datei verschieden geändert;
 * `unusedSource`: Quelltext kommt im Projekt nicht vor (Vorgabe: nicht übernehmen); `invalid`: zu lang oder
 * verbotene Zeichen. Leere Zellen ändern nie etwas; Löschen geht nur im Programm.
 */
export const TranslationImportActions = [
  'add',
  'update',
  'conflict',
  'unusedSource',
  'invalid',
] as const;
export type TranslationImportAction = (typeof TranslationImportActions)[number];

export interface TranslationImportItem {
  /** Stabil: Bereich, Quelltext, Sprache. */
  readonly key: string;
  readonly action: TranslationImportAction;
  readonly scope: TranslationScope;
  readonly source: string;
  readonly language: LanguageCode;
  readonly before: string;
  readonly after: string;
  readonly row: number;
}

export interface TranslationImportPlan {
  readonly items: readonly TranslationImportItem[];
  readonly unchangedCount: number;
  /** Sprachen der Datei, die im Projekt noch keine Zielsprache sind; werden mit angelegt. */
  readonly newLanguages: readonly LanguageCode[];
}

export type PlanTranslationImport = (
  state: DocumentState,
  table: TranslationTable,
  /** Ohne Angabe gelten Projektname und -beschreibung als nicht vorkommend. */
  projectInfo?: ProjectInfo,
) => TranslationImportPlan;

/** Ein Undo-Schritt. `conflict` und `unusedSource` nur mit ausdrücklich gewähltem `key`. */
export type CreateTranslationImportCommand = (
  table: TranslationTable,
  options: {
    readonly acceptKeys: readonly string[];
    /** Wie bei `PlanTranslationImport`. */
    readonly projectInfo?: ProjectInfo | undefined;
  },
) => Command;

export const TranslationPerformanceBudget = {
  /** 500 Seiten, 76 500 Objekte, 5 000 Einträge. */
  localizeMs: 300,
  collectMs: 300,
} as const;
