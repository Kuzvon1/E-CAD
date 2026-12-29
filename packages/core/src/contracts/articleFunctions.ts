import type { ContactCircuit } from './crossReference';
import type { ContactKind, FunctionKind } from './device';
import type { EcadResult } from './errors';
import type { Language } from './project';

/**
 * Funktionen am Artikel (M14): was ein Gerät elektrisch kann. Datenform und Grenzen: docs/adr/0085, Kurzschreibweise:
 * docs/adr/0088. Vorrat, Belegung, Vorschlag und Tausch: `deviceFunctions.ts`. Integrationsliste:
 * `articleFunctionAids.ts`.
 */

/** Bevorzugtes Schaltzeichen. Fehlt es in den Bibliotheken und im Projekt, gilt die Vorgabe der Funktionsart. */
export interface ArticleFunctionSymbol {
  readonly libraryId: string;
  readonly key: string;
}

/**
 * Eine Funktion = was als EIN Schaltzeichen gezeichnet werden kann, z. B. eine Spule, ein Schließer oder die drei
 * Hauptkontakte eines Schützes. Zwei Schließer sind zwei Funktionen. Reihenfolge in der Liste = Reihenfolge der Vergabe.
 */
export interface ArticleFunction {
  readonly kind: FunctionKind;
  /** Gespeichert statt abgeleitet, damit spätere Tabellenänderungen alte Artikel nicht umdeuten. */
  readonly contactKind: ContactKind | null;
  /** `null` genau dann, wenn `contactKind` `null` ist. */
  readonly circuit: ContactCircuit | null;
  /**
   * Anschlussbezeichnungen je Pol, 1..`maxPoles` Pole. Schließer und Öffner: zwei Namen. Wechsler: drei Namen in der
   * ÜBLICHEN Schreibweise [gemeinsam, Öffner, Schließer], z. B. `['11','12','14']`. `ContactPole` (ADR 0026) führt
   * [gemeinsam, Schließer, Öffner]; umgesetzt wird nur in `SwapChangeoverOrder`.
   * Ohne Kontaktart: beliebig viele Namen je Pol, in der Reihenfolge der Anschlüsse des Schaltzeichens.
   */
  readonly poles: readonly (readonly string[])[];
  readonly symbol?: ArticleFunctionSymbol | undefined;
  /** Kurzer Text für Listen, z. B. `Rückmeldung`. Nicht leer, wird nicht übersetzt. */
  readonly text?: string | undefined;
}

export const ArticleFunctionLimits = {
  maxFunctions: 64,
  maxPoles: 16,
  /** Anschlüsse eines Pols ohne Kontaktart (Netzteil, Umrichter). */
  maxNamesPerPole: 32,
  /** Summe aller Anschlüsse eines Artikels. */
  maxNames: 256,
  nameMaxLength: 16,
  /** Ohne Leer- und Steuerzeichen und ohne die Trennzeichen der Kurzschreibweise. */
  namePattern: '^[^\\s/;"\\x00-\\x1f\\x7f]{1,16}$',
  textMaxLength: 60,
  /** Kurzschreibweise einer Zelle. */
  notationMaxLength: 4_000,
} as const;

/**
 * core `rules/changeoverOrder.ts`: [a, b, c] → [a, c, b], sonst unverändert. EINZIGE Stelle der Umsetzung, in beide
 * Richtungen dieselbe Funktion.
 */
export type SwapChangeoverOrder = (names: readonly string[]) => readonly string[];

// ---------------------------------------------------------------------------
// Kurzschreibweise (core `articles/functionNotation.ts`, ADR 0088)
// ---------------------------------------------------------------------------

export const FunctionNotationErrorReasons = [
  /** Text am Anfang eines Eintrags ist kein Schlüsselwort. */
  'unknownKeyword',
  /** Schlüsselwort ohne Anschlüsse. */
  'missingNames',
  /** Falsche Zahl von Namen im Pol, z. B. `S 13` oder `W 11/12`. */
  'wrongNameCount',
  /** Leerer, zu langer oder unzulässiger Name. */
  'invalidName',
  /** Derselbe Name zweimal in einer Funktion. */
  'duplicateName',
  'unclosedText',
  'textTooLong',
  /** Zeichen nach dem Text oder an einer Stelle, an der ein Pol erwartet wird. */
  'unexpectedText',
  'tooMany',
] as const;
export type FunctionNotationErrorReason = (typeof FunctionNotationErrorReasons)[number];

export interface FunctionNotationError {
  readonly reason: FunctionNotationErrorReason;
  /** 1-basierte Stelle im Zelltext (UTF-16-Einheiten), an der das fehlerhafte Stück beginnt. */
  readonly position: number;
  /** Das fehlerhafte Stück, höchstens 40 Zeichen. */
  readonly found: string;
}

/**
 * `null` = Zelle leer, Funktionen nicht erfasst. `-` = leere Liste, ausdrücklich ohne elektrische Funktion.
 * Der erste Fehler von links zählt; eine Zelle wird ganz oder gar nicht übernommen.
 */
export type ParseFunctionNotation = (
  text: string,
) =>
  | { readonly ok: true; readonly functions: readonly ArticleFunction[] | null }
  | { readonly ok: false; readonly error: FunctionNotationError };

/**
 * Umkehrung mit den Schlüsselwörtern der Sprache. `parse(format(f))` ergibt `f` ohne `symbol`; das bevorzugte
 * Schaltzeichen steht nicht in der Kurzschreibweise.
 */
export type FormatFunctionNotation = (
  functions: readonly ArticleFunction[],
  language: Language,
) => string;

// ---------------------------------------------------------------------------
// Neutrale Vorlagen (core `articles/functionTemplates.ts`)
// ---------------------------------------------------------------------------

/** i18n `articleFunctions.template.<id>`. Selbst erstellt, ohne Herstellerbezug. Nur ergänzen. */
export const ArticleFunctionTemplateIds = [
  'contactor3pNo',
  'contactor3pNc',
  'contactor3pNoNc',
  'auxContactor4No',
  'auxContactor3No1Nc',
  'auxContactor2No2Nc',
  'relay1Co',
  'relay2Co',
  'relay4Co',
  'motorProtector',
  'motorProtectorNoNc',
  'overloadRelay',
  'breaker1p',
  'breaker2p',
  'breaker3p',
  'breaker4p',
  'rcd2p',
  'rcd4p',
  'fuse1p',
  'powerSupply',
  'pushbuttonNo',
  'pushbuttonNc',
  'lamp',
  'emergencyStop1Nc',
  'emergencyStop2Nc',
  'auxBlock2No',
  'auxBlockNoNc',
  'auxBlock2Nc',
] as const;
export type ArticleFunctionTemplateId = (typeof ArticleFunctionTemplateIds)[number];

export type GetArticleFunctionTemplate = (
  id: ArticleFunctionTemplateId,
) => readonly ArticleFunction[];

/**
 * Prüfung und Normalform von `ArticleData.functions` (core `articles/validateFunctions.ts`), aufgerufen von
 * `validateArticleData`. `undefined` bleibt „nicht erfasst“ und erscheint nicht als Schlüssel im Ergebnis.
 */
export type ValidateArticleFunctions = (value: unknown) => EcadResult<readonly ArticleFunction[]>;
