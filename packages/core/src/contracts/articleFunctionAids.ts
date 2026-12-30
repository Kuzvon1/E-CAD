import type { ArticleSuggestion, DrawnPole } from './deviceFunctions';
import type { ArticleData, ArticleKey } from './articles';
import type { EcadResult } from './errors';

/**
 * Bedienung, Regeln, Speicherung zu M14. Fachliche Contracts: `articleFunctions.ts`, `deviceFunctions.ts`.
 * Persistenz: docs/adr/0090, Kontaktspiegel und Regeln: docs/adr/0091.
 *
 * Schon eingetragen (optional, ohne Folgen für vorhandenen Code): `ArticleData.functions`, `ContactMirror.free`,
 * `PlaceSymbolInput.preferredFunctions`, `ArticleImportRowError.position`/`.notation`, `TerminalType.levelFunctions`,
 * `SymbolConnectivityFields.pathContactKinds`. Bis T1 lehnen die Prüfungen in core diese Felder in Dateien noch ab.
 *
 * Integrationsliste, vom architect freigegeben. Alles hier bricht erschöpfende Tabellen und gehört deshalb in T1, in
 * einem Schritt mit Tabellen und Texten:
 *   device.ts          – `FunctionKinds` um `thermalContactNO` hinter `thermalContactNC`
 *   crossReference.ts  – `CrossReferenceSettings.contactMirrorFreeContacts: boolean`, Vorgabe `false`
 *   ruleCheck.ts       – `RuleCodes` um `...ArticleFunctionRuleCodes` am Ende, Kategorie `article`
 *   articleLibrary.ts  – `ArticleImportFields` um `functions`, `ArticleImportRowErrorReasons` um `invalidFunctions`,
 *                        `ArticleLibrarySession.listCandidates` nach `ListArticleCandidates`
 *   projectJson.ts     – `ProjectJsonDocumentVersion` 12
 *   macro.ts           – `MacroFormat.version` 2, dazu `oldestVersion` 1
 *   documentIpc.ts     – `EditorMenuCommands` um `...ArticleFunctionMenuCommands`
 *   articleIpc.ts      – Kanal `ArticleFunctionIpcChannels.suggest` nach `ArticleFunctionIpcMap`
 */

/**
 * Standard-Schwere in Klammern. Bewertet wird nur die aktive Variante.
 * - `article.contactsExceeded` (warning): mehr Kontakte gezeichnet als vorhanden (`DrawnPoleStatus` `exceeded`).
 * - `article.connectionNameUnknown` (warning): Name gibt es am Artikel nicht (`nameUnknown`).
 * - `article.contactKindMismatch` (warning): Kontaktart passt nicht (`kindMismatch`).
 * - `article.duplicateConnectionName` (warning): zwei Funktionen des Geräts tragen denselben Namen.
 * - `article.withoutFunctions` (info, ab Werk aus): zugeordneter Artikel ohne Angabe zu Funktionen.
 */
export const ArticleFunctionRuleCodes = [
  'article.contactsExceeded',
  'article.connectionNameUnknown',
  'article.contactKindMismatch',
  'article.duplicateConnectionName',
  'article.withoutFunctions',
] as const;
export type ArticleFunctionRuleCode = (typeof ArticleFunctionRuleCodes)[number];

/** Menü-IDs `insert.device`, `tools.suggestArticle`, `tools.swapArticle`. Ohne Tastenkürzel. */
export const ArticleFunctionMenuCommands = [
  'insertDevice',
  'suggestArticle',
  'swapArticle',
] as const;
export type ArticleFunctionMenuCommand = (typeof ArticleFunctionMenuCommands)[number];

// ---------------------------------------------------------------------------
// Artikelstamm Stand 2
// ---------------------------------------------------------------------------

/** Notwendige Mindestzahlen; die genaue Prüfung macht `SuggestArticles`. */
export interface ArticleCandidateFilter {
  readonly changeovers: number;
  /** Schließer, Öffner: gedeckt durch gleichartige Kontakte oder Wechsler. */
  readonly normallyOpen: number;
  readonly normallyClosed: number;
}

/**
 * Artikel mit Funktionen, die den Filter erfüllen, dazu alle mit Zubehör und einer Angabe, auch der leeren (die Kontakte
 * des Zubehörs stehen nicht in den Zählspalten). Sortiert wie `search`. `truncated`, wenn mehr als `maxCandidates` passen.
 */
export interface ArticleCandidateList {
  readonly articles: readonly ArticleData[];
  readonly truncated: boolean;
}

export const ArticleFunctionIpcChannels = { suggest: 'article-library:suggest' } as const;

export interface ArticleFunctionIpcMap {
  'article-library:suggest': {
    request: { readonly required: readonly DrawnPole[] };
    response: ArticleSuggestResponse;
  };
}

export interface ArticleSuggestResponse {
  readonly suggestions: readonly (ArticleSuggestion & { readonly article: ArticleData })[];
  /** Abdeckende Artikel insgesamt; gezeigt werden höchstens `maxSuggestions`. */
  readonly total: number;
  readonly truncated: boolean;
  /** Zubehörschlüssel, die im Stamm fehlen; ihre Kontakte sind nicht berücksichtigt. */
  readonly missingAccessories: readonly ArticleKey[];
}

export const ArticleSuggestLimits = {
  maxRequiredPoles: 1_000,
  maxCandidates: 20_000,
  maxSuggestions: 50,
} as const;

/** Mediane auf dem Entwicklungsrechner; Annahmen bis zur ersten Messung. */
export const ArticleFunctionBudget = {
  /** Belegung aller Geräte, 5 000 Betriebsmittel mit je 8 Polen. */
  allOccupanciesMs: 40,
  /** Vergabe beim Klick, ein Gerät mit 50 Polen. */
  nameFromStockMs: 1,
  /** Import 1 000 Zeilen mit Funktionen, Vorschau. */
  import1000Ms: 300,
  /** Vorschlag bei 100 000 Artikeln im Stamm, davon 20 000 mit Funktionen. */
  suggestMs: 1_000,
} as const;

/** db `ArticleLibrarySession.listCandidates` (T1). */
export type ListArticleCandidates = (
  filter: ArticleCandidateFilter,
) => EcadResult<ArticleCandidateList>;
