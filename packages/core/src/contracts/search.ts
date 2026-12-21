import type { EntityKind } from './changes';
import type { Command, DocumentState } from './commands';
import type { EntityId } from './document';

/**
 * Suchen/Ersetzen über das Projekt (FEATURES P1, M6). Rein in core (`packages/core/src/search`), Oberfläche
 * in apps/desktop. Ersetzt wird nur in freien Texten; Kennzeichen, Leitungsnummern, Klemmen-/Aderbezeichnungen
 * und Artikelschlüssel werden gefunden, aber nicht ersetzt (dafür gibt es die fachlichen Befehle mit ihren
 * Eindeutigkeitsprüfungen).
 */

/**
 * Suchbereiche. `replaceable` laut `ReplaceableSearchScopes`.
 * - `deviceDesignation`: Kennzeichen (formatiert, vollständig) – nur suchen
 * - `deviceDescription`: Funktionstext – ersetzbar
 * - `deviceProperty`: Eigenschaftswerte (`technicalData`, `remark`, eigene) – ersetzbar
 * - `pageTitle`: Seitentitel – ersetzbar
 * - `pageField`: seitenspezifische Schriftfeldwerte – ersetzbar
 * - `text`: Textobjekte auf Seiten – ersetzbar
 * - `wireNumber`: Leitungsnummern – nur suchen
 * - `stripEntry`: Klemmen-/Pinbezeichnungen und Bemerkungen (Bemerkung ersetzbar)
 * - `cableCore`: Aderbezeichnungen – nur suchen
 * - `article`: Projektartikel (Hersteller, Bestellnummer, Typ, Bezeichnung) – nur suchen
 * - `projectProperty`: Projekteigenschaften – ersetzbar
 */
export const SearchScopes = [
  'deviceDesignation',
  'deviceDescription',
  'deviceProperty',
  'pageTitle',
  'pageField',
  'text',
  'wireNumber',
  'stripEntry',
  'cableCore',
  'article',
  'projectProperty',
] as const;
export type SearchScope = (typeof SearchScopes)[number];

export const ReplaceableSearchScopes = [
  'deviceDescription',
  'deviceProperty',
  'pageTitle',
  'pageField',
  'text',
  'stripEntry',
  'projectProperty',
] as const satisfies readonly SearchScope[];

export interface ProjectSearchQuery {
  /** 1..`SearchLimits.queryMaxLength` Zeichen. Kein regulärer Ausdruck (bewusst: keine ReDoS-Gefahr). */
  readonly text: string;
  readonly matchCase: boolean;
  /** Ganzes Wort: Treffer an Wortgrenzen (Buchstabe/Ziffer/`_` gilt als Wortzeichen). */
  readonly wholeWord: boolean;
  readonly scopes: readonly SearchScope[];
  /** Nur diese Seiten (für Seitenobjekte und Darstellungen); fehlt = alle. */
  readonly pageIds?: readonly EntityId[] | undefined;
}

export interface ProjectSearchHit {
  /** Stabiler Schlüssel `scope|entityKind|entityId|field|start`. */
  readonly key: string;
  readonly scope: SearchScope;
  readonly entityKind: EntityKind;
  readonly entityId: EntityId;
  /** Feld innerhalb der Entität, z. B. `description`, `properties.remark`, `content`. */
  readonly field: string;
  /** Seite zum Hinspringen (Darstellung, Textobjekt), sonst `null`. */
  readonly pageId: EntityId | null;
  /** Objekt zum Auswählen, sonst `null`. */
  readonly objectId: EntityId | null;
  /** Ganzer Feldtext und Lage des Treffers (UTF-16-Indizes). */
  readonly value: string;
  readonly matchStart: number;
  readonly matchLength: number;
  readonly replaceable: boolean;
}

export interface ProjectSearchResult {
  /** Nach (Seitenreihenfolge, scope, entityId, field, start) sortiert. */
  readonly hits: readonly ProjectSearchHit[];
  /** `true`, wenn bei `SearchLimits.maxHits` abgebrochen wurde. */
  readonly truncated: boolean;
}

/** core `searchProject` (rein). */
export type SearchProject = (
  state: DocumentState,
  query: ProjectSearchQuery,
) => ProjectSearchResult;

/**
 * core `createReplaceCommand`: ersetzt in den genannten Treffern (nur `replaceable`, Treffer werden gegen
 * den aktuellen Zustand neu geprüft – geänderte Felder werden übersprungen), EIN ChangeSet. Ergebnis über
 * Grenzen (Längen) → `INVALID_DOCUMENT_CHANGE` mit `reason: 'tooLong'`.
 */
export type CreateReplaceCommand = (
  query: ProjectSearchQuery,
  hitKeys: readonly string[],
  replacement: string,
) => Command;

export const SearchLimits = {
  queryMaxLength: 200,
  maxHits: 10_000,
  /** Suche über ein Projekt mit 500 Seiten/50 000 Objekten, Median. */
  searchBudgetMs: 150,
} as const;
