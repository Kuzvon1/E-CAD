import type { ArticleFunction } from './articleFunctions';
import type { Command, DocumentState } from './commands';
import type { EntityId } from './document';
import type { EcadResult } from './errors';
import type { Coord } from './geometry';

/**
 * Artikel und Artikelzuordnung (M6). Entscheidungen: docs/adr/0034-artikelstamm-speicherort-und-format.md,
 * docs/adr/0035-artikelzuordnung.md, Persistenz: docs/adr/0038-persistenz-migration-7.md.
 *
 * Grundsätze:
 * - Der **Artikelstamm** (Bibliothek) ist eine eigene SQLite-Datei außerhalb des Projekts
 *   (articleLibrary.ts). Das **Projekt** enthält eine KOPIE jedes verwendeten Artikels (`Article`,
 *   Entität `article`) – analog zu den Projektsymbolen (ADR 0014). Ein Projekt ist damit ohne Stamm
 *   vollständig (Stückliste, Weitergabe an Kollegen).
 * - Identität eines Artikels: (Hersteller, Bestellnummer) – `ArticleKey`. Im Projekt und im Stamm
 *   eindeutig. Abgleich Projekt ↔ Stamm nur über diesen Schlüssel, ausdrücklich per Befehl.
 * - Eine **Zuordnung** (`ArticleAssignment`, Entität `articleAssignment`) hängt einen Projektartikel mit
 *   Menge an einen Besitzer: Betriebsmittel, Leisteneintrag (Klemme, Pin, Zubehör), Brücke, Klemmentyp
 *   (vererbt an alle Klemmen dieses Typs) oder Kabeltyp (vererbt an alle Kabel dieses Typs).
 * - Stückliste und Betriebsmittelliste werden aus den Zuordnungen BERECHNET (`ResolveArticleUsages`), nie
 *   gespeichert.
 * - Alle Artikeldaten stammen vom Anwender (Eingabe, Import). Es werden keine Herstellerdaten mitgeliefert;
 *   Beispielartikel in Tests sind frei erfunden. ECLASS nur als Kennungsfeld (keine ECLASS-Inhalte).
 */

// ---------------------------------------------------------------------------
// Einheiten, Mengen, Geld
// ---------------------------------------------------------------------------

/** Mengeneinheit eines Artikels. Nur ergänzen, nie umbenennen (steht in Dateien). */
export const ArticleUnits = ['piece', 'meter'] as const;
export type ArticleUnit = (typeof ArticleUnits)[number];

/**
 * Menge, ganzzahlig in 1/1000 der Einheit (3 Stück = 3000, 2,5 m = 2500). Ganzzahlig, damit Summen exakt
 * und Golden-Tests bytegleich sind.
 */
export type Quantity = number;
export const QuantityScale = 1_000;

/**
 * Geldbetrag, ganzzahlig in 1/10 000 der Währungseinheit (0,0315 € = 315; 48,90 € = 489 000).
 * Rechnen: Zeilensumme = Menge × Preis / `QuantityScale`, kaufmännisch gerundet (halb auf) auf ganze
 * 1/10 000 – Zwischenwerte mit `BigInt`, weil Menge × Preis 2^53 überschreiten kann. Summen über Zeilen
 * sind exakte Ganzzahlsummen; gerundet auf 2 Nachkommastellen wird erst bei der Anzeige.
 */
export type MoneyAmount = number;
export const MoneyScale = 10_000;

export interface ArticlePrice {
  /** Preis je Einheit (`ArticleUnit`), 0..`ArticleLimits.maxPriceAmount`. */
  readonly amount: MoneyAmount;
  /** ISO-4217-Code, Muster `ArticleLimits.currencyPattern` (z. B. `EUR`). */
  readonly currency: string;
}

/**
 * Außenmaße in 1/100 mm (wie alle Längen im Kern, ADR 0008), je `null` = unbekannt. Breite = Ausdehnung
 * auf der Hutschiene/Montageplatte waagerecht, Höhe = senkrecht, Tiefe = Aufbautiefe. M8 nutzt sie für den
 * Schaltschrankaufbau.
 */
export interface ArticleDimensions {
  readonly width: Coord | null;
  readonly height: Coord | null;
  readonly depth: Coord | null;
}

// ---------------------------------------------------------------------------
// Artikeldaten
// ---------------------------------------------------------------------------

/** Schlüssel eines Artikels (Projekt und Stamm). Vergleich exakt nach Normalisierung (`NormalizeArticleKey`). */
export interface ArticleKey {
  readonly manufacturer: string;
  readonly orderNumber: string;
}

/**
 * Zubehör/Mehrfachartikel am Artikel: Wird der Artikel verwendet, zählt die Stückliste das Zubehör mit
 * (Menge je 1 Einheit des Hauptartikels). Nur EINE Ebene (Zubehör von Zubehör wird nicht aufgelöst,
 * ADR 0035). Der Hersteller fehlt = derselbe wie beim Hauptartikel.
 */
export interface ArticleAccessoryRef {
  readonly manufacturer: string;
  readonly orderNumber: string;
  /** Menge je Einheit des Hauptartikels (1/1000), > 0. */
  readonly quantity: Quantity;
}

/** Fachliche Artikeldaten (identisch im Stamm und im Projekt). */
export interface ArticleData extends ArticleKey {
  /** Typbezeichnung des Herstellers (frei), z. B. `HS 3x25A`. */
  readonly typeDesignation: string;
  /** Bezeichnung/Beschreibung, z. B. `Hauptschalter 3-polig 25 A`. */
  readonly description: string;
  /** Warengruppe (frei, z. B. `Schütze`), für Gruppierung und Suche; '' = keine. */
  readonly category: string;
  readonly unit: ArticleUnit;
  readonly price: ArticlePrice | null;
  readonly dimensions: ArticleDimensions;
  /**
   * Datenblatt-Link, '' = keiner. Nur `http`/`https`, ohne Benutzerdaten, siehe `DatasheetUrlRules`. Wird
   * nie automatisch geladen; ein Klick öffnet ihn nach Rückfrage im System-Browser (IPC
   * `article:open-datasheet`, Main prüft erneut).
   */
  readonly datasheetUrl: string;
  /**
   * ECLASS-Klassifikationscode (öffentliche Struktur: vier zweistellige Ebenen), Schreibweise
   * `NN-NN-NN-NN`, '' = keiner. Es werden keine ECLASS-Inhalte (Klassennamen, Merkmale) mitgeliefert.
   */
  readonly eclassCode: string;
  /** ECLASS-Version, Muster `ArticleLimits.eclassVersionPattern` (z. B. `14.0`), '' = unbekannt. */
  readonly eclassVersion: string;
  readonly accessories: readonly ArticleAccessoryRef[];
  /** Freie Merkmale (Schlüssel → Text), z. B. `{ ratedCurrent: '25 A' }`. Höchstens `maxProperties`. */
  readonly properties: Readonly<Record<string, string>>;
  /**
   * M14 (ADR 0085): Kontakte und Anschlüsse. Fehlt = nicht erfasst (alle Artikel vor M14), leere Liste = ausdrücklich
   * ohne elektrische Funktion (Beschriftungsschild, Halter).
   */
  readonly functions?: readonly ArticleFunction[] | undefined;
}

/** Projektartikel (Entität `article`, Kopie aus dem Stamm oder im Projekt angelegt). */
export interface Article extends ArticleData {
  readonly id: EntityId;
}

export const ArticleLimits = {
  manufacturerMaxLength: 64,
  orderNumberMaxLength: 64,
  /** Hersteller und Bestellnummer: nicht leer, ohne führende/abschließende Leerzeichen, ohne Steuerzeichen. */
  keyPattern: '^[^\\s\\x00-\\x1f\\x7f](?:[^\\x00-\\x1f\\x7f]*[^\\s\\x00-\\x1f\\x7f])?$',
  typeDesignationMaxLength: 128,
  descriptionMaxLength: 500,
  categoryMaxLength: 64,
  datasheetUrlMaxLength: 2_048,
  currencyPattern: '^[A-Z]{3}$',
  maxPriceAmount: 1_000_000_000_000,
  /** Größtes Maß 100 m. */
  maxDimension: 10_000_000,
  eclassCodePattern: '^\\d{2}-\\d{2}-\\d{2}-\\d{2}$',
  eclassVersionPattern: '^\\d{1,2}\\.\\d{1,2}$',
  maxAccessories: 50,
  maxProperties: 50,
  propertyKeyPattern: '^[A-Za-z][A-Za-z0-9_.-]{0,63}$',
  propertyValueMaxLength: 500,
  /** Höchstmenge 1 000 000 Einheiten. */
  maxQuantity: 1_000_000_000,
  maxArticlesPerProject: 100_000,
  maxAssignmentsPerProject: 500_000,
  maxAssignmentsPerOwner: 100,
  variantPattern: '^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$',
} as const;

/**
 * Regeln für Datenblatt-Links (core `ValidateDatasheetUrl`, ohne `URL`-Klasse, weil core keine DOM-/Node-
 * Typen hat; Main prüft vor `shell.openExternal` zusätzlich mit `new URL`):
 * Schema `http` oder `https` (Groß-/Kleinschreibung egal, Ausgabe klein), Host nicht leer, kein `@` vor dem
 * Host (keine Benutzerdaten), keine Leer- oder Steuerzeichen, Länge ≤ `datasheetUrlMaxLength`.
 */
export const DatasheetUrlRules = {
  allowedSchemes: ['http', 'https'],
} as const;

/** core: Link prüfen und normalisieren (Schema klein). '' ist gültig (= kein Link). Fehler → `VALIDATION_FAILED`. */
export type ValidateDatasheetUrl = (url: string) => EcadResult<string>;

/**
 * core: Schlüssel normalisieren (Leerzeichen am Rand entfernen, innere Leerzeichenfolgen zu einem
 * Leerzeichen). Groß-/Kleinschreibung bleibt (Bestellnummern unterscheiden sie teils).
 */
export type NormalizeArticleKey = (key: ArticleKey) => ArticleKey;

/** core: eindeutiger Text-Schlüssel `manufacturer + '\u0000' + orderNumber` (nach Normalisierung). */
export type ArticleKeyString = (key: ArticleKey) => string;

/**
 * core: Artikeldaten vollständig prüfen (Grenzen, Muster, Link, ECLASS-Code, Zubehör nicht auf sich selbst,
 * keine doppelten Zubehörschlüssel). Gibt normalisierte Daten zurück. Genutzt beim Schreiben (ChangeSet),
 * beim Laden, im Stamm (db) und beim Import (io).
 */
export type ValidateArticleData = (data: unknown) => EcadResult<ArticleData>;

// ---------------------------------------------------------------------------
// Zuordnung (Entität `articleAssignment`)
// ---------------------------------------------------------------------------

/**
 * Besitzer einer Zuordnung. Nur ergänzen (steht in Dateien, Spalten in Migration 7).
 * - `device`: normales Betriebsmittel; auch Leisten-/Kabel-Device (z. B. Steckergehäuse `-X10`, Kabel `-W1`).
 * - `stripEntry`: Klemme, Pin oder Zubehörteil einer Leiste.
 * - `terminalBridge`: Brücke.
 * - `terminalType`: Klemmentyp (Vorgabe für alle Klemmen des Typs).
 * - `cableType`: Kabeltyp (Vorgabe für alle Kabel des Typs).
 */
export const ArticleOwnerKinds = [
  'device',
  'stripEntry',
  'terminalBridge',
  'terminalType',
  'cableType',
] as const;
export type ArticleOwnerKind = (typeof ArticleOwnerKinds)[number];

export interface ArticleOwnerRef {
  readonly kind: ArticleOwnerKind;
  readonly id: EntityId;
}

/**
 * Mengenart:
 * - `fixed`: `quantity` ist die Menge.
 * - `perCableLength`: Menge = `quantity`/1000 × Kabellänge in m (nur Besitzer Kabel-Device oder `cableType`,
 *   nur Artikel mit Einheit `meter`). `quantity` 1000 = einmal die Länge. Länge fehlt → Menge 0 + Warnung.
 */
export const ArticleQuantityModes = ['fixed', 'perCableLength'] as const;
export type ArticleQuantityMode = (typeof ArticleQuantityModes)[number];

/**
 * Zweck (nur bei Besitzer `terminalType` relevant, sonst immer `part`):
 * - `part`: Artikel der Klemme selbst (je Klemme dieses Typs einmal × Menge).
 * - `endPlate`: Artikel für Endplatten-Einträge, die direkt hinter einer Klemme dieses Typs stehen und keine
 *   eigene Zuordnung haben.
 */
export const ArticleAssignmentPurposes = ['part', 'endPlate'] as const;
export type ArticleAssignmentPurpose = (typeof ArticleAssignmentPurposes)[number];

export interface ArticleAssignment {
  readonly id: EntityId;
  readonly articleId: EntityId;
  readonly owner: ArticleOwnerRef;
  /** Reihenfolge je Besitzer (aufsteigend, Gleichstand nach `id`), Ganzzahl, Lücken erlaubt. */
  readonly sortIndex: number;
  /** 1..`ArticleLimits.maxQuantity` (1/1000). */
  readonly quantity: Quantity;
  readonly quantityMode: ArticleQuantityMode;
  readonly purpose: ArticleAssignmentPurpose;
  /**
   * Variante: '' = Grundausführung, sonst Name nach `ArticleLimits.variantPattern` (z. B. `USA`). Ist im
   * Projekt eine Variante aktiv (`ArticleSettings.activeVariant`) und hat ein Besitzer Zuordnungen mit
   * GENAU diesem Namen, gelten nur diese; sonst gelten seine Zuordnungen mit ''.
   */
  readonly variant: string;
}

/** Projekteinstellungen Artikel (nach Integration `ProjectSettings.articles`, Migration 7). */
export interface ArticleSettings {
  /** Aktive Variante ('' = Grundausführung). */
  readonly activeVariant: string;
  /** Stückliste/Regelprüfung: Betriebsmittel ohne Artikel melden (Leisten- und Kabel-Devices ausgenommen). */
  readonly warnDevicesWithoutArticle: boolean;
}

export const DefaultArticleSettings: ArticleSettings = {
  activeVariant: '',
  warnDevicesWithoutArticle: true,
};

// ---------------------------------------------------------------------------
// Auflösung (core, rein) – Grundlage für Stückliste, Betriebsmittelliste, Eigenschaften
// ---------------------------------------------------------------------------

/**
 * Herkunft einer Verwendung:
 * - `own`: Zuordnung direkt am Besitzer.
 * - `terminalType`: geerbt vom Klemmentyp (Klemme ohne eigene Zuordnung; Endplatte über `endPlate`).
 * - `cableType`: geerbt vom Kabeltyp (Kabel-Device ohne eigene Zuordnung).
 * - `accessory`: Zubehör eines anderen verwendeten Artikels (`ArticleAccessoryRef`).
 */
export const ArticleUsageOrigins = ['own', 'terminalType', 'cableType', 'accessory'] as const;
export type ArticleUsageOrigin = (typeof ArticleUsageOrigins)[number];

/** Eine aufgelöste Verwendung (Menge bereits ausgerechnet). */
export interface ArticleUsage {
  readonly articleId: EntityId;
  /** Ausgerechnete Menge (1/1000), ≥ 0. */
  readonly quantity: Quantity;
  readonly origin: ArticleUsageOrigin;
  /**
   * Betriebsmittel, dem die Verwendung in Berichten zugerechnet wird (Kennzeichen, Ort): Device selbst bzw.
   * Device der Leiste (Einträge, Brücken, über den Typ geerbte Klemmen) bzw. Kabel-Device.
   */
  readonly deviceId: EntityId;
  /** Die Zuordnung, aus der die Verwendung stammt (bei `accessory` die des Hauptartikels). */
  readonly assignmentId: EntityId;
  /** Leisteneintrag/Brücke bei Leistenartikeln, sonst `null`. */
  readonly stripEntryId: EntityId | null;
  readonly bridgeId: EntityId | null;
  /** Bei `accessory`: Projektartikel, dessen Zubehör dies ist; sonst `null`. */
  readonly accessoryOf: EntityId | null;
}

/**
 * Warnung der Auflösung (Schlüssel im `ReportTextCatalog` unter `warnings.<code>`; Regelprüfung nutzt
 * dieselben Fälle):
 * - `accessoryMissing`: Zubehör-Schlüssel nicht unter den Projektartikeln (params `article`, `accessory`).
 * - `cableLengthMissing`: Menge nach Kabellänge, Kabel ohne Länge (params `cable`).
 * - `deviceWithoutArticle`: Betriebsmittel ohne (wirksame) Zuordnung (params `device`), nur wenn
 *   `ArticleSettings.warnDevicesWithoutArticle`.
 * - `endPlateWithoutType`: Endplatte ohne eigene Zuordnung, vor ihr keine Klemme mit Typ (params `strip`).
 */
export const ArticleUsageWarningCodes = [
  'accessoryMissing',
  'cableLengthMissing',
  'deviceWithoutArticle',
  'endPlateWithoutType',
] as const;
export type ArticleUsageWarningCode = (typeof ArticleUsageWarningCodes)[number];

export interface ArticleUsageWarning {
  readonly code: ArticleUsageWarningCode;
  readonly deviceId: EntityId | null;
  readonly params: Readonly<Record<string, string | number>>;
}

export interface ArticleUsageModel {
  /** Wirksame Variante. */
  readonly variant: string;
  /** Sortiert nach (deviceId, assignment sortIndex, assignmentId, origin, accessoryOf, articleId). */
  readonly usages: readonly ArticleUsage[];
  readonly warnings: readonly ArticleUsageWarning[];
}

/**
 * core `resolveArticleUsages` (rein, deterministisch, ADR 0035):
 * 1. Device: eigene Zuordnungen (Variantenregel).
 * 2. Klemme: eigene Zuordnungen; sonst die `part`-Zuordnungen ihres Typs (je Klemme, unabhängig von der
 *    Ebenenzahl). Pin, Brücke: nur eigene.
 * 3. Zubehöreintrag: eigene; sonst bei `endPlate` die `endPlate`-Zuordnungen des Typs der nächsten
 *    vorangehenden Klemme in Leistenreihenfolge (keine → Warnung `endPlateWithoutType`).
 * 4. Kabel-Device: eigene Zuordnungen; sonst die des Kabeltyps (`Cable.cableTypeId`). `perCableLength`
 *    rechnet mit `Cable.length`.
 * 5. Zubehör der Artikel (eine Ebene): Menge = Menge des Hauptartikels × Zubehörmenge / 1000 (gerundet halb
 *    auf auf ganze 1/1000).
 * `variant` fehlt → `state.settings.articles.activeVariant`.
 */
export type ResolveArticleUsages = (
  state: DocumentState,
  options?: { readonly variant?: string | undefined },
) => ArticleUsageModel;

/** core: Zeilensumme (Menge × Preis, kaufmännisch gerundet auf 1/10 000, mit BigInt). */
export type ComputeLineTotal = (quantity: Quantity, unitPrice: MoneyAmount) => MoneyAmount;

// ---------------------------------------------------------------------------
// Befehle (core, Aufgabe T6 in docs/plans/M6.md)
// ---------------------------------------------------------------------------

export interface AssignArticleInput {
  readonly owners: readonly ArticleOwnerRef[];
  /**
   * Artikeldaten (z. B. aus dem Stamm). Fehlt der Schlüssel im Projekt, wird der Artikel angelegt; ist er
   * vorhanden und die Daten weichen ab, entscheidet `onDifferentProjectArticle`. Zubehörartikel werden NICHT
   * automatisch mitkopiert – dafür `accessories` mitgeben (die UI holt sie aus dem Stamm).
   */
  readonly article: ArticleData;
  readonly accessories?: readonly ArticleData[] | undefined;
  readonly quantity: Quantity;
  readonly quantityMode?: ArticleQuantityMode | undefined;
  readonly purpose?: ArticleAssignmentPurpose | undefined;
  readonly variant?: string | undefined;
  /** `keepProject` (Standard): Projektkopie bleibt; `updateProject`: Projektkopie wird überschrieben. */
  readonly onDifferentProjectArticle?: 'keepProject' | 'updateProject' | undefined;
}

export type ArticleAssignmentPatch = Partial<
  Pick<ArticleAssignment, 'quantity' | 'quantityMode' | 'purpose' | 'variant' | 'articleId'>
>;

/** Ergebnis eines Abgleichs Projekt ↔ Stamm (für den Dialog „Artikel aus Stamm aktualisieren“). */
export interface ArticleLibraryDiff {
  readonly articleId: EntityId;
  readonly key: ArticleKey;
  /** `changed`: Daten weichen ab; `missing`: Schlüssel nicht im Stamm; `equal`: gleich. */
  readonly status: 'changed' | 'missing' | 'equal';
  /** Namen der abweichenden Felder von `ArticleData`. */
  readonly changedFields: readonly (keyof ArticleData)[];
}

/** core: Projektartikel mit Stammdaten vergleichen (rein). `library` = vom Stamm geholte Datensätze. */
export type DiffProjectArticles = (
  state: DocumentState,
  library: readonly ArticleData[],
) => readonly ArticleLibraryDiff[];

/**
 * Befehlsfabriken Artikel (core `packages/core/src/commands/articles*.ts`). Jeder Befehl = EIN ChangeSet;
 * Fehler → `INVALID_DOCUMENT_CHANGE` mit `params.reason` (i18n `commandErrors.articles.<reason>`), z. B.
 * `ownerNotFound`, `quantityModeNotAllowed`, `purposeNotAllowed`, `articleInUse`, `tooManyAssignments`.
 */
export interface ArticleCommandFactories {
  assignArticle(input: AssignArticleInput): Command;
  updateAssignment(assignmentId: EntityId, patch: ArticleAssignmentPatch): Command;
  /** Reihenfolge je Besitzer: `assignmentIds` vor `beforeId` (`null` = am Ende). */
  moveAssignments(assignmentIds: readonly EntityId[], beforeId: EntityId | null): Command;
  removeAssignments(assignmentIds: readonly EntityId[]): Command;
  /** Zuordnungen eines Besitzers auf weitere Besitzer gleicher Art kopieren (z. B. mehrere Schütze). */
  copyAssignments(from: ArticleOwnerRef, to: readonly ArticleOwnerRef[]): Command;
  /** Projektkopien anlegen bzw. überschreiben (Schlüssel aus den Daten). */
  upsertProjectArticles(articles: readonly ArticleData[]): Command;
  /** Projektkopie ändern; Schlüsseländerung nur, wenn der neue Schlüssel frei ist (`reason: 'keyInUse'`). */
  updateProjectArticle(articleId: EntityId, data: ArticleData): Command;
  /** Nur unbenutzte Artikel (sonst `reason: 'articleInUse'`); `ids` fehlt = alle unbenutzten. */
  deleteProjectArticles(ids?: readonly EntityId[]): Command;
  setArticleSettings(patch: Partial<ArticleSettings>): Command;
}
