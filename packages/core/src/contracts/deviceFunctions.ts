import type { ArticleFunction } from './articleFunctions';
import type {
  AssignArticleInput,
  Article,
  ArticleAssignment,
  ArticleData,
  ArticleKey,
} from './articles';
import type { Command, DocumentState } from './commands';
import type { ContactCircuit } from './crossReference';
import type { ContactKind, FunctionKind } from './device';
import type { EntityId } from './document';
import type { PlaceSymbolInput } from './editing';
import type { EcadResult } from './errors';
import type { SymbolDefinition } from './symbol';

/**
 * Vorrat eines Betriebsmittels aus seinen Artikeln, Belegung, Vergabe, Vorschlag und Tausch (M14).
 * Entscheidungen: docs/adr/0086 (Vorrat, Belegung), 0087 (Vergabe), 0089 (Vorschlag, Tausch).
 * Umsetzung in core `src/deviceFunctions/`, alles rein und deterministisch. Nichts davon wird gespeichert.
 */

// ---------------------------------------------------------------------------
// Vergleichsklassen
// ---------------------------------------------------------------------------

/**
 * Bauart eines Kontakts. Nur gleiche Klassen vertreten einander: Ein verzögerter Schließer ersetzt keinen gewöhnlichen.
 * Wechsler mit Zeitfunktion tragen in der Bibliothek dieselbe Funktionsart wie gewöhnliche; sie werden an den
 * Funktionsziffern 5, 6, 8 erkannt (15/16/18) und heißen `timed`, weil die Verzögerungsart dort nicht steht.
 */
export const ContactClasses = [
  'standard',
  'early',
  'late',
  'onDelay',
  'offDelay',
  'timed',
  'overload',
] as const;
export type ContactClass = (typeof ContactClasses)[number];

/** Wie gut ein Pol des Vorrats zum gezeichneten passt, beste Stufe zuerst. */
export const FunctionMatchLevels = [
  /** Gleiche Funktionsart, Kontaktart, Stromkreis und Klasse. */
  'exact',
  /** Andere Funktionsart, sonst gleich (Schließer eines Tasters aus einem Hilfskontaktblock). */
  'equivalent',
  /**
   * Einzelner Schließer oder Öffner aus einem Wechsler; die andere Seite bleibt ungenutzt. `standard` aus `standard`,
   * `onDelay` und `offDelay` aus `timed`, sonst nie.
   */
  'changeoverHalf',
] as const;
export type FunctionMatchLevel = (typeof FunctionMatchLevels)[number];

// ---------------------------------------------------------------------------
// Vorrat
// ---------------------------------------------------------------------------

/** Was die Rechnung aus dem Dokument braucht; `DocumentState` und der Entwurf eines Befehls liefern es. */
export interface DeviceFunctionLookup {
  /** Alle Zuordnungen des Betriebsmittels (Besitzer `device`). */
  assignmentsOfDevice(deviceId: EntityId): readonly ArticleAssignment[];
  article(id: EntityId): Article | undefined;
  findArticle(key: ArticleKey): Article | undefined;
  /** Leiste, Kabel oder SPS-Baugruppe: kein Vorrat, ihre Namen kommen aus dem Modell. */
  hasOwnModel(deviceId: EntityId): boolean;
  readonly activeVariant: string;
}

/** Ein Pol des Vorrats. */
export interface StockPole {
  /** Stabil, solange Zuordnung und Artikel gleich bleiben. Nur zur Laufzeit, nie speichern. */
  readonly key: string;
  /** Gleich für alle Pole derselben Funktion desselben Stücks. */
  readonly functionKey: string;
  readonly articleId: EntityId;
  readonly assignmentId: EntityId;
  readonly origin: 'own' | 'accessory';
  /** Stück der Menge, ab 1. */
  readonly piece: number;
  readonly functionIndex: number;
  readonly poleIndex: number;
  readonly kind: FunctionKind;
  readonly contactKind: ContactKind | null;
  readonly circuit: ContactCircuit | null;
  readonly contactClass: ContactClass | null;
  /** Schreibweise des Artikels (Wechsler: gemeinsam, Öffner, Schließer). */
  readonly names: readonly string[];
}

export interface DeviceFunctionStock {
  readonly deviceId: EntityId;
  /**
   * Reihenfolge der Vergabe: Zuordnung (`sortIndex`, `id`), eigene vor Zubehör, Zubehör in Listenreihenfolge, Stück,
   * Funktion, Pol.
   */
  readonly poles: readonly StockPole[];
  /**
   * `false`, sobald ein direkt zugeordneter Artikel keine Angabe hat (`functions` fehlt) oder Zubehör eines wirksamen
   * Artikels im Projekt fehlt. Dann ist der Vorrat nur ein
   * Teil des Geräts, und „zu viele“ sowie „Name unbekannt“ werden nicht gemeldet.
   */
  readonly complete: boolean;
  /** Namen, die mehr als eine Funktion trägt, natürlich sortiert. */
  readonly duplicateNames: readonly string[];
  /** Obergrenze `DeviceFunctionLimits` erreicht. */
  readonly truncated: boolean;
}

export const DeviceFunctionLimits = {
  /** Stück je Zuordnung, die Funktionen beitragen. Mehr zählt nur in der Stückliste. */
  maxPiecesPerAssignment: 50,
  maxPolesPerDevice: 1_000,
} as const;

/** `null`: kein Artikel mit Funktionen (Verhalten wie M13) oder `hasOwnModel`. */
export type ResolveDeviceStock = (
  lookup: DeviceFunctionLookup,
  deviceId: EntityId,
) => DeviceFunctionStock | null;

// ---------------------------------------------------------------------------
// Belegung (aus gezeichneten Symbolen berechnet)
// ---------------------------------------------------------------------------

/** Pol einer Darstellung auf einer elektrischen Seite. */
export interface DrawnPole {
  readonly objectId: EntityId;
  readonly poleIndex: number;
  readonly connectionIds: readonly string[];
  readonly kind: FunctionKind;
  readonly contactKind: ContactKind | null;
  readonly circuit: ContactCircuit | null;
  readonly contactClass: ContactClass | null;
  /** Wirksame Namen in der Schreibweise des Artikels (Wechsler umgesetzt). */
  readonly names: readonly string[];
}

export const DrawnPoleStatuses = [
  /** Name und Art stimmen. */
  'matched',
  /**
   * Name vorhanden, Kontaktart, Stromkreis oder Klasse passt nicht, oder die Namen stehen an vertauschten Anschlüssen.
   * Der Pol gilt trotzdem als belegt.
   */
  'kindMismatch',
  /** Name nicht am Artikel, ein passender Pol ist noch frei. */
  'nameUnknown',
  /** Name nicht am Artikel, und kein passender Pol mehr frei. */
  'exceeded',
  /** Derselbe Name ist schon gezeichnet; das meldet `device.duplicateConnectionName`. */
  'repeated',
  /** Nicht bewertet: Vorrat unvollständig, oder kein Kontakt. */
  'unchecked',
] as const;
export type DrawnPoleStatus = (typeof DrawnPoleStatuses)[number];

export interface DrawnPoleResult {
  readonly drawn: DrawnPole;
  readonly status: DrawnPoleStatus;
  /** Pol des Vorrats bei `matched` und `kindMismatch`, sonst `null`. */
  readonly stockKey: string | null;
}

export interface DeviceFunctionOccupancy {
  readonly stock: DeviceFunctionStock;
  /** Reihenfolge: Seitenbaum, x, y, Objekt-ID, Pol. */
  readonly drawn: readonly DrawnPoleResult[];
  /** Pole des Vorrats ohne Darstellung, in der Reihenfolge des Vorrats. */
  readonly free: readonly StockPole[];
}

/**
 * Belegt ist ein Pol des Vorrats genau dann, wenn seine Namen am Betriebsmittel gezeichnet sind. Zuordnung nur über
 * Namen, passende Art vor unpassender, dann Reihenfolge des Vorrats. Ein Wechsler darf von einem Schließer und einem
 * Öffner mit gemeinsamem Anschluss je halb belegt sein.
 */
export type ComputeDeviceOccupancy = (
  state: DocumentState,
  deviceId: EntityId,
) => DeviceFunctionOccupancy | null;

/** Alle Betriebsmittel mit Vorrat in einem Durchgang (Regelprüfung, Navigator). */
export type ComputeAllOccupancies = (
  state: DocumentState,
) => ReadonlyMap<EntityId, DeviceFunctionOccupancy>;

// ---------------------------------------------------------------------------
// Vergabe beim Hinzukommen eines Symbols
// ---------------------------------------------------------------------------

export interface StockNamingRequest {
  readonly definition: SymbolDefinition;
  /** Namen der Instanz vor der Zuordnung (beim Platzieren leer). */
  readonly connectionNames: Readonly<Record<string, string>>;
  readonly stock: DeviceFunctionStock;
  /** Pole aller anderen Darstellungen des Geräts auf elektrischen Seiten. */
  readonly occupied: readonly DrawnPole[];
  /** `StockPole.key`, die der Anwender ausdrücklich gewählt hat (Ziehen aus der Liste). */
  readonly preferred?: readonly string[] | undefined;
}

export interface StockNamingResult {
  /** Nur Abweichungen von `defaultName`, wie bei `ContactNumberingResult`. */
  readonly connectionNames: Readonly<Record<string, string>>;
  /** Je Pol des Symbols: Pol des Vorrats oder `null` (keiner frei oder Name von Hand). */
  readonly taken: readonly (string | null)[];
  /** `true`: mindestens ein Pol ging leer aus; für ihn gilt danach `NumberContacts`. */
  readonly exhausted: boolean;
  /**
   * Schaltzeichen ohne Kontakt: Mehrere Anschlüsse heißen am Artikel anders und sind nur der Reihe nach zugeordnet. Die
   * Oberfläche weist darauf hin.
   */
  readonly uncertain?: true | undefined;
}

/**
 * core `deviceFunctions/naming.ts`. Aufgerufen NUR in `numberNewContacts` (commands/deviceSupport.ts), damit Platzieren,
 * Zuordnen, Einfügen, Makro und Seite duplizieren gleich rechnen. Ohne Vorrat → `NumberContacts` wie in M13.
 */
export type NameFromStock = (request: StockNamingRequest) => StockNamingResult;

// ---------------------------------------------------------------------------
// Vorschlag
// ---------------------------------------------------------------------------

/** Bedarf: was gezeichnet ist und die bleibenden Artikel nicht abdecken. */
export type GetRequiredPoles = (
  state: DocumentState,
  deviceId: EntityId,
  /** Zuordnungen, die bleiben; ihre Funktionen decken zuerst. */
  keepAssignmentIds: readonly EntityId[],
) => readonly DrawnPole[];

export interface ArticleCandidate {
  readonly article: ArticleData;
  /** Zubehör des Artikels, soweit im Stamm vorhanden (eine Ebene). */
  readonly accessories: readonly ArticleData[];
}

export interface ArticleSuggestion {
  readonly key: ArticleKey;
  /** Kontakte, die übrig bleiben; ein Wechsler zählt einmal. */
  readonly surplusContacts: number;
  /** Andere Funktionen, die übrig bleiben (Spule, Leuchtmelder). */
  readonly surplusOther: number;
  /** Gezeichnete Pole, deren Namen der Artikel nicht kennt und die beim Zuordnen umbenannt würden. */
  readonly renamed: number;
}

/**
 * Nur Artikel, die jeden geforderten Pol abdecken. Reihenfolge: `surplusContacts`, `surplusOther`, `renamed`,
 * Hersteller, Bestellnummer (natürlich). Kein Bedarf → leere Liste. Verglichen werden nur Kontakte und Anschlüsse,
 * nie Strom, Spannung, Leistung oder Kurzschlussfestigkeit.
 */
export type SuggestArticles = (
  required: readonly DrawnPole[],
  candidates: readonly ArticleCandidate[],
) => readonly ArticleSuggestion[];

// ---------------------------------------------------------------------------
// Tausch
// ---------------------------------------------------------------------------

export interface SwapArticleInput {
  readonly deviceId: EntityId;
  /** Zuordnung, deren Artikel wechselt; `null` = zusätzlich zuordnen. Menge, Zweck und Variante bleiben. */
  readonly assignmentId: EntityId | null;
  readonly article: ArticleData;
  readonly accessories: readonly ArticleData[];
}

export interface ArticleSwapRow {
  readonly drawn: DrawnPole;
  /** `kept`: Name bleibt; `renamed`: neuer Name `toNames`; `uncovered`: kein passender Pol, Name bleibt. */
  readonly action: 'kept' | 'renamed' | 'uncovered';
  readonly toNames: readonly string[] | null;
  /**
   * Nur bei `renamed` ohne Kontakt: Mehrere Anschlüsse haben am Artikel kein gleichnamiges Gegenstück und wurden der
   * Reihe nach zugeordnet. Die Oberfläche wählt solche Umbenennungen nicht vor.
   */
  readonly uncertain?: true | undefined;
}

export interface ArticleSwapPlan {
  readonly rows: readonly ArticleSwapRow[];
  /** Pole, die danach frei sind. */
  readonly freeAfter: readonly StockPole[];
  /** Der Artikel hat keine Angabe zu Funktionen: nichts wird umbenannt, der Dialog sagt das. */
  readonly withoutFunctions: boolean;
}

/** Vorschau und Befehl benutzen denselben Plan. */
export type PlanArticleSwap = (
  state: DocumentState,
  input: SwapArticleInput,
) => EcadResult<ArticleSwapPlan>;

// ---------------------------------------------------------------------------
// Befehle (core `commands/deviceFunctions.ts`), je ein ChangeSet
// ---------------------------------------------------------------------------

export interface DeviceFunctionCommandFactories {
  /**
   * Gerät aus Artikel: neues Betriebsmittel, Artikel samt Zubehör zugeordnet, Hauptsymbol mit den Namen des Artikels.
   * `place.device` muss `new` sein.
   */
  placeDeviceFromArticle(input: {
    readonly place: PlaceSymbolInput;
    readonly article: Omit<AssignArticleInput, 'owners'>;
  }): Command;
  /** `keepNames`: Zeilen der Vorschau (`objectId`, `poleIndex`), die nicht umbenannt werden sollen. */
  swapArticle(
    input: SwapArticleInput & {
      readonly keepNames?:
        readonly { readonly objectId: EntityId; readonly poleIndex: number }[] | undefined;
    },
  ): Command;
}

/** Vorlage auf mehrere Artikel: vorhandene Funktionen werden nie still überschrieben. */
export interface ApplyFunctionsPreview {
  readonly key: ArticleKey;
  /** `set`: bisher keine Angabe; `equal`: schon gleich; `conflict`: andere Funktionen, nur nach Auswahl. */
  readonly status: 'set' | 'equal' | 'conflict';
}
export type PreviewApplyFunctions = (
  articles: readonly ArticleData[],
  functions: readonly ArticleFunction[],
) => readonly ApplyFunctionsPreview[];
