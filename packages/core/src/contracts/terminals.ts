import type { Command, DocumentState } from './commands';
import type { DesignationContext, Device, FunctionKind, SymbolInstanceObject } from './device';
import type { EntityId } from './document';
import type { EcadResult } from './errors';
import type { Coord, Point } from './geometry';
import type { SymbolDefinition, SymbolRotation } from './symbol';
import type { CrossSection, WireColor } from './wiring';

/**
 * Klemmenleisten und Steckverbinder (M5). Entscheidung: docs/adr/0028-klemmenleisten-und-steckverbinder.md,
 * Persistenz: docs/adr/0031-persistenz-migration-6.md.
 *
 * Grundsätze:
 * - Eine **Leiste** (`TerminalStrip`) ist ein Betriebsmittel (`Device`, z. B. `-X1`) mit Zusatzdaten (1:1).
 *   Art `terminalStrip` (Klemmenleiste) oder `connector` (Steckverbinder, z. B. `-X10`).
 * - Ein **Leisteneintrag** (`StripEntry`) ist eine Klemme, ein Pin oder ein Zubehörteil (Endplatte,
 *   Trennplatte, Endwinkel …). Einträge sind KEINE Betriebsmittel; ihre Reihenfolge (`sortIndex`) ist die
 *   Reihenfolge auf der Hutschiene bzw. im Steckergehäuse und wird gespeichert (Anwender ordnet).
 * - Ein **Klemmensymbol** (Symbolinstanz mit Klemmen-/Stift-/Buchsenfunktion) ist eine DARSTELLUNG. Die
 *   Zuordnung steht je Anschluss in `SymbolInstanceObject.stripAssignments` (Anschluss-ID → Eintrag + Ebene).
 *   Eine Klemme kann mehrere Darstellungen haben oder keine (Reserveklemme).
 * - **Elektrisch** (ADR 0028, umgesetzt in connectivity): alle Anschlüsse, die demselben (Eintrag, Ebene)
 *   zugeordnet sind, liegen im selben Netz – auch über Seiten und Symbolinstanzen hinweg. Stift und Buchse
 *   desselben Pins gelten als gesteckt (gleiches Netz). Brücken (`TerminalBridge`) verbinden die
 *   genannten (Eintrag, Ebene) galvanisch.
 * - Klemmenplan, Brückenanzeige, Ziele intern/extern werden BERECHNET (reports.ts, connections.ts), nie
 *   gespeichert.
 *
 * Diese Typen werden in Aufgabe T1 (docs/plans/M5.md) in `EntityTypeMap`/`DocumentState`/`DocumentSnapshot`
 * und `SymbolInstanceObject` eingebaut (Integrationsliste in terminalCableModel.ts).
 */

// ---------------------------------------------------------------------------
// Klemmentypen (Projektdaten, Entität `terminalType`)
// ---------------------------------------------------------------------------

/** Funktionen, die ein Klemmentyp haben kann (Teilmenge von `FunctionKinds`). */
export const TerminalFunctionKinds = [
  'terminal',
  'terminalDisconnect',
  'terminalPE',
  'terminalN',
  'terminalFuse',
] as const satisfies readonly FunctionKind[];
export type TerminalFunctionKind = (typeof TerminalFunctionKinds)[number];

/** Funktionen der Stift-/Buchsensymbole eines Steckverbinders. */
export const ConnectorPinFunctionKinds = [
  'plugPin',
  'socketPin',
] as const satisfies readonly FunctionKind[];
export type ConnectorPinFunctionKind = (typeof ConnectorPinFunctionKinds)[number];

/**
 * Klemmentyp als Projektdatum (eigene, herstellerneutrale Angaben; Artikeldaten folgen in M6 über eine
 * Artikelreferenz, additiv). Eindeutig über `name`. Vorlagen bietet die UI aus rules/ an
 * (`TerminalTypePresets`), „Neu“ legt keine Typen an.
 */
export interface TerminalType {
  readonly id: EntityId;
  /** z. B. `Durchgangsklemme 2,5 mm²`. Muster `TerminalLimits.typeNamePattern`, projektweit eindeutig. */
  readonly name: string;
  readonly description: string;
  readonly functionKind: TerminalFunctionKind;
  /** Anzahl Ebenen (Etagen), 1..`TerminalLimits.maxLevels`. Doppelstockklemme = 2. */
  readonly levelCount: number;
  /** Bemessungsquerschnitt (größter Leiter) oder `null`. */
  readonly ratedCrossSection: CrossSection | null;
  /** Breite auf der Hutschiene in 1/100 mm (für Leistenlänge, M8) oder `null`. */
  readonly width: Coord | null;
  /** Gehäusefarbe als Kürzel nach IEC 60757 (z. B. `GY`, `BU`, `GNYE`) oder `null`. */
  readonly color: WireColor | null;
  /**
   * Einfache Zubehörangabe (ohne Artikeldaten): Der Typ ist an einer Seite offen und braucht am Ende
   * einer Gruppe gleichen Typs eine Endplatte. Ausgewertet von rules/ `ResolveStripAccessories`.
   */
  readonly requiresEndPlate: boolean;
  /**
   * M14 (ADR 0090): Funktion je Ebene, Länge = `levelCount`, z. B. Etagenklemme `['terminalPE','terminal']`. Fehlt =
   * `functionKind` gilt für alle Ebenen. Ausgewertet nur über rules/ `terminalLevelFunction`.
   */
  readonly levelFunctions?: readonly TerminalFunctionKind[] | undefined;
}

// ---------------------------------------------------------------------------
// Leisten (Entität `terminalStrip`) und Einträge (Entität `stripEntry`)
// ---------------------------------------------------------------------------

export const StripKinds = ['terminalStrip', 'connector'] as const;
export type StripKind = (typeof StripKinds)[number];

/**
 * Zusatzdaten eines Betriebsmittels, das eine Leiste ist (genau eine je Device). Kennzeichen, Funktionstext,
 * Struktur und Eigenschaften bleiben am `Device`.
 */
export interface TerminalStrip {
  readonly id: EntityId;
  /** `Device.id`, eindeutig (höchstens eine Leiste je Betriebsmittel; Kabel und Leiste schließen sich aus). */
  readonly deviceId: EntityId;
  readonly kind: StripKind;
}

export const StripEntryKinds = ['terminal', 'pin', 'accessory'] as const;
export type StripEntryKind = (typeof StripEntryKinds)[number];

/**
 * Zubehör als Leisteneintrag (steht in der Reihenfolge, hat keine Anschlüsse):
 * - `endPlate`: Endplatte (Abdeckung der offenen Klemmenseite)
 * - `partitionPlate`: Trennplatte (optische/elektrische Trennung von Gruppen)
 * - `endBracket`: Endwinkel/Endhalter (mechanischer Abschluss auf der Hutschiene)
 * - `spacer`: Leerplatz (Abstand, z. B. für spätere Erweiterung)
 * - `groupMarker`: Gruppenbeschriftung (Schildträger mit Text `label`)
 * Nur in Leisten der Art `terminalStrip`. Nur ergänzen, nie umbenennen (steht in Projektdateien).
 */
export const StripAccessoryKinds = [
  'endPlate',
  'partitionPlate',
  'endBracket',
  'spacer',
  'groupMarker',
] as const;
export type StripAccessoryKind = (typeof StripAccessoryKinds)[number];

interface StripEntryBase {
  readonly id: EntityId;
  readonly stripId: EntityId;
  /**
   * Position in der Leiste: aufsteigend sortiert, bei Gleichstand nach `id`. Ganzzahl
   * 0..`TerminalLimits.maxSortIndex`, Lücken erlaubt (Befehle vergeben in Schritten von 10 und verteilen
   * bei Bedarf neu).
   */
  readonly sortIndex: number;
}

/** Klemme (nur in `terminalStrip`). */
export interface TerminalEntry extends StripEntryBase {
  readonly kind: 'terminal';
  /** Klemmenbezeichnung, z. B. `1`, `PE`, `N`; eindeutig je Leiste unter den Klemmen. Muster `TerminalLimits.entryNamePattern`. */
  readonly name: string;
  /** Klemmentyp oder `null` (ohne Typ). */
  readonly terminalTypeId: EntityId | null;
  /**
   * Anzahl Ebenen 1..`TerminalLimits.maxLevels`. Mit Typ MUSS sie `TerminalType.levelCount` entsprechen
   * (core prüft; Typwechsel setzt sie mit).
   */
  readonly levelCount: number;
  /** Freitext (Bemerkung im Klemmenplan). */
  readonly description: string;
}

/** Pin eines Steckverbinders (nur in `connector`). Immer eine Ebene. */
export interface PinEntry extends StripEntryBase {
  readonly kind: 'pin';
  /** Pinbezeichnung, z. B. `1`, `A`, `PE`; eindeutig je Leiste. */
  readonly name: string;
  readonly description: string;
}

/** Zubehörteil (nur in `terminalStrip`). */
export interface AccessoryEntry extends StripEntryBase {
  readonly kind: 'accessory';
  readonly accessory: StripAccessoryKind;
  /** Text (bei `groupMarker` die Beschriftung, sonst optional), höchstens `TerminalLimits.labelMaxLength`. */
  readonly label: string;
}

export type StripEntry = TerminalEntry | PinEntry | AccessoryEntry;

/** Eintrag mit Anschlüssen (Klemme oder Pin). */
export type ConnectableStripEntry = TerminalEntry | PinEntry;

// ---------------------------------------------------------------------------
// Brücken (Entität `terminalBridge`)
// ---------------------------------------------------------------------------

/**
 * Brückenart (Darstellung im Klemmenplan, später Artikel): `plugIn` (Steck-/Querbrücke im Brückenschacht),
 * `screw` (Schraubbrücke), `wire` (Drahtbrücke). Elektrisch gleich.
 */
export const TerminalBridgeKinds = ['plugIn', 'screw', 'wire'] as const;
export type TerminalBridgeKind = (typeof TerminalBridgeKinds)[number];

/**
 * Brücke zwischen Klemmen DERSELBEN Leiste auf einer Ebene. Galvanisch wirksam (Netzberechnung).
 * Die Klemmen müssen nicht benachbart sein (Kammbrücke mit ausgebrochenen Zähnen).
 * Invarianten (core, beim Schreiben UND Laden): ≥ 2 verschiedene Klemmen der Leiste `stripId`, jede mit
 * `levelCount ≥ level`; jede (Klemme, Ebene) in höchstens einer Brücke.
 */
export interface TerminalBridge {
  readonly id: EntityId;
  readonly stripId: EntityId;
  /** Ebene 1..`TerminalLimits.maxLevels`. */
  readonly level: number;
  readonly kind: TerminalBridgeKind;
  /** IDs von `TerminalEntry`, nach ID sortiert gespeichert (Reihenfolge ohne Bedeutung). */
  readonly entryIds: readonly EntityId[];
}

// ---------------------------------------------------------------------------
// Zuordnung Symbolanschluss → Klemme/Pin (Feld an `SymbolInstanceObject`, nach Integration)
// ---------------------------------------------------------------------------

/** Ziel einer Anschlusszuordnung: Eintrag (Klemme oder Pin) und Ebene (Pin: immer 1). */
export interface StripPinRef {
  readonly entryId: EntityId;
  readonly level: number;
}

/**
 * Optionales Feld `SymbolInstanceObject.stripAssignments` (nach Integration, gespeichert in
 * `page_object.data`): Anschluss-ID → `StripPinRef`. Fehlt das Feld, ist die Instanz keiner Leiste
 * zugeordnet („lose Klemme“, Regel `terminal.notInStrip`). Nie ein leeres Objekt.
 *
 * Invarianten (core, beim Schreiben UND Laden; Verletzung beim Laden → Datei wird abgelehnt wie ein
 * ungültiger Leitungsanker):
 * - Die Instanz hat ein Betriebsmittel, und es ist die Leiste des Eintrags (`strip.deviceId === deviceId`).
 * - Funktion des Symbols: Klemmenfunktion (`TerminalFunctionKinds`) ↔ Eintrag `terminal`;
 *   `plugPin`/`socketPin` ↔ Eintrag `pin`.
 * - Die Zuordnung folgt den Slots des Symbols (rules/ `ResolveStripSlots`): Anschlüsse eines Slots zeigen
 *   auf dasselbe (Eintrag, Ebene); alle Slots einer Klemmendarstellung zeigen auf DENSELBEN Eintrag mit
 *   Ebene = Slot-Ebene; Pin-Slots zeigen auf paarweise verschiedene Pins. Entweder alle Slots zugeordnet
 *   oder das Feld fehlt.
 */
export type StripAssignments = Readonly<Record<string, StripPinRef>>;

/** Hilfstyp: Symbolinstanz nach Integration (Feld vorhanden). */
export type StripMemberInstance = SymbolInstanceObject & {
  readonly stripAssignments: StripAssignments;
};

// ---------------------------------------------------------------------------
// Grenzen
// ---------------------------------------------------------------------------

export const TerminalLimits = {
  maxLevels: 4,
  entryNamePattern: '^\\S(?:.{0,14}\\S)?$',
  entryNameMaxLength: 16,
  typeNamePattern: '^\\S(?:.{0,62}\\S)?$',
  typeNameMaxLength: 64,
  descriptionMaxLength: 200,
  labelMaxLength: 64,
  maxSortIndex: 1_000_000_000,
  maxEntriesPerStrip: 2_000,
  maxStrips: 10_000,
  maxTerminalTypes: 1_000,
  maxBridges: 100_000,
  /** Abstand der `sortIndex`-Werte, die Befehle neu vergeben. */
  sortIndexStep: 10,
} as const;

// ---------------------------------------------------------------------------
// Projekteinstellungen (nach Integration: `ProjectSettings.terminals`, Migration 6 trägt Standard ein)
// ---------------------------------------------------------------------------

/** Neue Klemmen-/Pinbezeichnung: kleinste freie Zahl (`fillGaps`) oder höchste + 1 (`increment`). */
export const StripEntryNumberings = ['fillGaps', 'increment'] as const;
export type StripEntryNumbering = (typeof StripEntryNumberings)[number];

/**
 * Text am Klemmensymbol über den Platzhalter `strip.entryName`:
 * - `name`: nur die Klemmenbezeichnung (`1`); das Leistenkennzeichen steht über `device.designation`.
 * - `full`: Leiste und Klemme (`-X1:1`, Kennzeichen nach `DesignationSettings.displayMode`).
 */
export const TerminalLabelModes = ['name', 'full'] as const;
export type TerminalLabelMode = (typeof TerminalLabelModes)[number];

export interface TerminalSettings {
  readonly entryNumbering: StripEntryNumbering;
  readonly labelMode: TerminalLabelMode;
  /** Beim Anlegen einer Klemmenleiste Endwinkel an beiden Enden einfügen. */
  readonly insertEndBrackets: boolean;
}

export const DefaultTerminalSettings: TerminalSettings = {
  entryNumbering: 'fillGaps',
  labelMode: 'name',
  insertEndBrackets: true,
};

// ---------------------------------------------------------------------------
// rules/ (standards-expert)
// ---------------------------------------------------------------------------

/**
 * Ein Slot ist eine Gruppe von Anschlüssen eines Symbols, die zusammen EINEN Klemmen- bzw. Pinpunkt
 * darstellen.
 * - Klemmenfunktionen: je galvanischer Gruppe (`ResolveBridgedConnections`) ein Slot, Ebene = Position der
 *   Gruppe (1-basiert, Gruppen sortiert nach kleinster x-Position der Anschlüsse in der Definition, dann ID).
 *   Durchgangsklemme: 1 Slot (Ebene 1) mit beiden Anschlüssen; Doppelstockklemme: 2 Slots.
 *   Anschlüsse ohne Gruppe: liegen in einer Spalte (gleiche x-Position) ein oberer (`up`) und ein unterer
 *   (`down`) Anschluss, bilden sie zusammen EINEN Slot (eine Klemmstelle, z. B. Sicherungsklemme ohne
 *   Brücke, Ergänzung M5 T2); alle übrigen Anschlüsse ohne Gruppe bilden je einen eigenen Slot (z. B. Klemme
 *   mit nur einem Anschluss).
 * - `plugPin`/`socketPin`: jeder Anschluss ein Slot (Ebene 1), Reihenfolge nach x, dann y, dann ID.
 *   Stecker 3-polig: 3 Slots → 3 verschiedene Pins.
 * - Andere Funktionen: keine Slots (Symbol kann keiner Leiste zugeordnet werden).
 */
export interface StripSlot {
  readonly kind: 'terminalLevel' | 'pin';
  /** Ebene der Klemme (1-basiert) bzw. 1 für Pins. */
  readonly level: number;
  /** Anschluss-IDs, sortiert. */
  readonly connectionIds: readonly string[];
}

/** rules/: Slots eines Symbols (rein, deterministisch). */
export type ResolveStripSlots = (definition: SymbolDefinition) => readonly StripSlot[];

/**
 * rules/: nächste freie Bezeichnung für eine neue Klemme/einen neuen Pin. Zählt nur rein numerische
 * Bezeichnungen (`1`, `2`, …) der Einträge derselben Art; `fillGaps` → kleinste freie ab 1, `increment` →
 * höchste + 1. `reserved`: in derselben Operation bereits vergebene Namen.
 */
export type ProposeStripEntryName = (
  entries: Iterable<StripEntry>,
  kind: 'terminal' | 'pin',
  numbering: StripEntryNumbering,
  reserved?: ReadonlySet<string>,
) => string;

/**
 * Vorschlag fehlender Zubehörteile für eine Klemmenleiste (rules/, standards-expert): Endwinkel am Anfang
 * und Ende (falls fehlend), Endplatte nach der letzten Klemme einer zusammenhängenden Gruppe gleichen
 * Typs mit `requiresEndPlate`, wenn danach kein gleichartiger Typ folgt bzw. keine Endplatte steht.
 * Ergebnis: einzufügende Teile mit Einfügeposition (vor Eintrag `beforeEntryId`, `null` = am Ende).
 */
export interface StripAccessoryProposal {
  readonly accessory: StripAccessoryKind;
  readonly beforeEntryId: EntityId | null;
}

export type ResolveStripAccessories = (
  entries: readonly StripEntry[],
  terminalTypes: ReadonlyMap<EntityId, TerminalType>,
) => readonly StripAccessoryProposal[];

/** Vorlage für einen Klemmentyp (rules/ `TerminalTypePresets`, herstellerneutral, eigene Bezeichnungen). */
export type TerminalTypePreset = Omit<TerminalType, 'id'>;

/**
 * Kennbuchstaben für neue Leisten-/Kabel-Betriebsmittel (Auto-BMK über `ProductCodeRequest.letterCode`),
 * je Kennbuchstaben-Schema. rules/ `StripLetterCodes`, `CableLetterCodes` (standards-expert; Vorschlag
 * `X`/`XD` für Klemmenleisten, `X`/`XD` für Steckverbinder, `W`/`WD` für Kabel – fachlich prüfen).
 */
export interface DeviceLetterCodes {
  readonly singleLetter: string;
  readonly twoLetter: string;
}

/**
 * Seite eines Klemmenanschlusses aus Sicht des Klemmenplans (ADR 0030), abgeleitet je Verbindung:
 * 1. Verbindung über eine Kabelader → `external`.
 * 2. Ziel ist ein Betriebsmittel mit anderem Ort (+) als die Leiste → `external`.
 * 3. Ziel ist ein Potenzialverbinder bzw. offen → `internal`, außer Regel 1 greift.
 * 4. Sonst `internal`.
 * Die Seite wird nie gespeichert; es gibt keine Einstellung je Klemme (später additiv möglich).
 */
export const TerminalSides = ['internal', 'external'] as const;
export type TerminalSide = (typeof TerminalSides)[number];

export interface TerminalSideInput {
  /** Ortsknoten der Leiste (`Device.locationNodeId`). */
  readonly stripLocationNodeId: EntityId | null;
  /** Ortsknoten des Ziel-Betriebsmittels; `undefined`, wenn das Ziel kein Betriebsmittel ist. */
  readonly targetLocationNodeId: EntityId | null | undefined;
  readonly viaCableCore: boolean;
}

/** rules/: Seite einer Verbindung an einer Klemme (rein). */
export type ClassifyTerminalSide = (input: TerminalSideInput) => TerminalSide;

// ---------------------------------------------------------------------------
// Commands (core, Aufgabe T5) – Eingaben
// ---------------------------------------------------------------------------

/** Neues Betriebsmittel für eine Leiste oder ein Kabel. Fehlende Werte: Struktur der Seite bzw. Auto-BMK. */
export interface NewOwnerDeviceInput {
  readonly functionNodeId: EntityId | null;
  readonly locationNodeId: EntityId | null;
  /** '' oder fehlend → Auto-BMK mit `StripLetterCodes`/`CableLetterCodes`. */
  readonly productCode?: string | undefined;
  readonly description?: string | undefined;
}

/** Neuer Eintrag (Klemme, Pin, Zubehör). `name` fehlend → `ProposeStripEntryName`. */
export type NewStripEntryInput =
  | {
      readonly kind: 'terminal';
      readonly name?: string | undefined;
      readonly terminalTypeId?: EntityId | null | undefined;
      /** Nur ohne Typ; Standard 1. */
      readonly levelCount?: number | undefined;
      readonly description?: string | undefined;
    }
  | {
      readonly kind: 'pin';
      readonly name?: string | undefined;
      readonly description?: string | undefined;
    }
  | {
      readonly kind: 'accessory';
      readonly accessory: StripAccessoryKind;
      readonly label?: string | undefined;
    };

export type StripEntryPatch =
  | {
      readonly kind: 'terminal';
      readonly name?: string | undefined;
      readonly terminalTypeId?: EntityId | null | undefined;
      readonly levelCount?: number | undefined;
      readonly description?: string | undefined;
    }
  | {
      readonly kind: 'pin';
      readonly name?: string | undefined;
      readonly description?: string | undefined;
    }
  | { readonly kind: 'accessory'; readonly label?: string | undefined };

/**
 * Ziel je Slot beim Platzieren/Zuordnen: vorhandener Eintrag oder `'new'` (neuer Eintrag mit Vorschlagsnamen).
 * Als Objekt statt `EntityId | 'new'`, weil `EntityId` ein `string` ist und die Union sonst zusammenfällt.
 */
export type StripEntryTarget = { readonly type: 'existing'; readonly entryId: EntityId } | 'new';

/**
 * Klemmen-/Steckersymbol platzieren und einer Leiste zuordnen (ein Undo-Schritt).
 * - `strip`: vorhandene Leiste oder neue (legt Device + Leiste an, Endwinkel nach `TerminalSettings`).
 * - `entries`: je Slot ein vorhandener Eintrag oder `'new'` (neuer Eintrag mit Vorschlagsname, eingefügt
 *   hinter dem letzten Eintrag gleicher Art bzw. vor einem abschließenden Endwinkel). Klemmen: genau ein
 *   Ziel für alle Slots; Pins: je Slot eines. Fehlt `entries`, gilt `'new'` für alle.
 * Rolle der Instanz: immer `secondary` (Leisten haben in M5 keine Hauptdarstellung, ADR 0028).
 */
export interface PlaceStripSymbolInput {
  readonly pageId: EntityId;
  readonly projectSymbolId: EntityId;
  readonly position: Point;
  readonly rotation: SymbolRotation;
  readonly mirrored: boolean;
  readonly strip:
    | { readonly type: 'existing'; readonly stripId: EntityId }
    | { readonly type: 'new'; readonly kind: StripKind; readonly device: NewOwnerDeviceInput };
  readonly entries?: readonly StripEntryTarget[] | undefined;
  /** Bei `'new'`: Typ der neuen Klemme. */
  readonly terminalTypeId?: EntityId | null | undefined;
  readonly layerId?: EntityId | undefined;
}

/** Ergebnis-IDs eines Befehls, damit die UI auswählen/zeigen kann (über `CommandResultIds`). */
export interface StripCommandIds {
  readonly stripId: EntityId;
  readonly deviceId: EntityId;
  readonly entryIds: readonly EntityId[];
  readonly objectIds: readonly EntityId[];
}

/**
 * Befehlsfabriken für Leisten (core `packages/core/src/commands/terminals.ts`, Aufgabe T5). Alle Befehle
 * erzeugen EIN ChangeSet (ein Undo-Schritt) und halten die Invarianten (Zuordnungen, Brücken, Typ/Ebenen)
 * am Ende des ChangeSets ein. Fehler → `INVALID_DOCUMENT_CHANGE` mit `params.reason`
 * (i18n `commandErrors.terminals.<reason>`).
 */
export interface TerminalCommandFactories {
  createStrip(input: {
    readonly kind: StripKind;
    readonly device: NewOwnerDeviceInput | { readonly existingDeviceId: EntityId };
  }): Command;
  /** Löscht Leiste, Einträge, Brücken; Darstellungen verlieren die Zuordnung (`keepDevice`: Device bleibt). */
  deleteStrip(stripId: EntityId, options: { readonly keepDevice: boolean }): Command;
  /** Fügt vor `beforeEntryId` (`null` = am Ende) ein. */
  addEntries(
    stripId: EntityId,
    entries: readonly NewStripEntryInput[],
    beforeEntryId: EntityId | null,
  ): Command;
  updateEntry(entryId: EntityId, patch: StripEntryPatch): Command;
  /** Neue Reihenfolge: `entryIds` (zusammenhängend) vor `beforeEntryId` (`null` = am Ende). */
  moveEntries(
    stripId: EntityId,
    entryIds: readonly EntityId[],
    beforeEntryId: EntityId | null,
  ): Command;
  /** Entfernt Einträge; Zuordnungen der Darstellungen fallen weg, Brücken mit < 2 Klemmen werden gelöscht. */
  deleteEntries(entryIds: readonly EntityId[]): Command;
  /** Klemmen/Pins (nur Art `kind`) in Leistenreihenfolge neu bezeichnen: `start`, `start+1`, … */
  renumberEntries(
    stripId: EntityId,
    options: { readonly start: number; readonly entryIds?: readonly EntityId[] | undefined },
  ): Command;
  /** Einträge natürlich nach Bezeichnung sortieren; Zubehör bleibt hinter dem vorangehenden Eintrag. */
  sortEntriesByName(stripId: EntityId): Command;
  createBridge(input: {
    readonly stripId: EntityId;
    readonly level: number;
    readonly kind: TerminalBridgeKind;
    readonly entryIds: readonly EntityId[];
  }): Command;
  updateBridge(
    bridgeId: EntityId,
    patch: {
      readonly kind?: TerminalBridgeKind | undefined;
      readonly entryIds?: readonly EntityId[] | undefined;
    },
  ): Command;
  deleteBridge(bridgeId: EntityId): Command;
  /** Fügt die Vorschläge aus rules/ `ResolveStripAccessories` ein. */
  insertMissingAccessories(stripId: EntityId): Command;
  placeStripSymbol(input: PlaceStripSymbolInput): Command;
  /**
   * Vorhandene Instanz zuordnen bzw. Zuordnung lösen (`target = null`). Ändert `deviceId` der Instanz auf
   * das Device der Leiste; ein dadurch unbenutztes altes Device ohne andere Darstellungen wird gelöscht.
   */
  assignStripSymbol(
    objectId: EntityId,
    target: { readonly stripId: EntityId; readonly entries: readonly StripEntryTarget[] } | null,
  ): Command;
  /**
   * „In Klemmenleiste übernehmen“: lose Klemmensymbole (z. B. aus M2–M4, je Klemme ein eigenes Device)
   * einer Leiste zuordnen; Bezeichnung der neuen Klemme = bisheriger Produktcode-Zähler bzw. Vorschlag.
   */
  adoptLooseTerminals(objectIds: readonly EntityId[], stripId: EntityId): Command;
  createTerminalType(input: Omit<TerminalType, 'id'>): Command;
  /** Änderung von `levelCount` nur, wenn kein Eintrag den Typ nutzt (sonst `reason: 'typeInUse'`). */
  updateTerminalType(id: EntityId, patch: Partial<Omit<TerminalType, 'id'>>): Command;
  /** Nur unbenutzte Typen (sonst `reason: 'typeInUse'`). */
  deleteTerminalType(id: EntityId): Command;
}

// ---------------------------------------------------------------------------
// Abfragen (core, für Eigenschaften, Navigator, Berichte)
// ---------------------------------------------------------------------------

/** Verwendung eines Eintrags durch Symbolanschlüsse (aus `DocumentState.getStripEntryUsage`). */
export interface StripEntryUsage {
  readonly objectId: EntityId;
  readonly connectionId: string;
  readonly level: number;
}

/**
 * core: formatiert eine Klemmen-/Pinreferenz `-X1:1` bzw. `-X1:5.2` (Ebene > 1 bei mehrstöckigen
 * Klemmen als `.<Ebene>`), Kennzeichen der Leiste nach `mode`/`relativeTo` wie `FormatDeviceDesignation`.
 */
export type FormatStripPinReference = (
  state: DocumentState,
  ref: StripPinRef,
  options: {
    readonly mode: 'full' | 'differing' | 'productOnly';
    readonly relativeTo?: DesignationContext | undefined;
  },
) => string;

/** Hilfsfunktion core: alle Leisten-Devices eines Zustands (für Navigator/Berichte), nach Kennzeichen sortiert. */
export type ListStripDevices = (state: DocumentState) => readonly {
  readonly strip: TerminalStrip;
  readonly device: Device;
}[];

/** Prüft eine einzelne Zuordnung gegen die Invarianten (für UI-Vorprüfung; dieselbe Logik wie der Validator). */
export type CheckStripAssignments = (
  state: DocumentState,
  instance: SymbolInstanceObject,
  assignments: StripAssignments,
) => EcadResult<void>;

// ---------------------------------------------------------------------------
// M6: Schreibweise der Ebene (Review M5 N3, Anwenderentscheidung 2026-12-21)
// ---------------------------------------------------------------------------

/**
 * Wann die Ebene als Suffix an die Klemmenbezeichnung gehängt wird:
 * - `fromSecondLevel`: nur ab Ebene 2 (`-X3:5`, `-X3:5.2`) – Verhalten bis M5.
 * - `allLevelsWhenMultiLevel`: bei Klemmen mit `levelCount > 1` immer, auch Ebene 1 (`-X3:5.1`, `-X3:5.2`);
 *   einstöckige Klemmen und Pins nie (`-X3:5`).
 * Nur ergänzen, nie umbenennen.
 */
export const StripLevelSuffixModes = ['fromSecondLevel', 'allLevelsWhenMultiLevel'] as const;
export type StripLevelSuffixMode = (typeof StripLevelSuffixModes)[number];

/**
 * Gültige Schreibweise (Anwenderentscheidung 2026-12-21, ADR 0028 Nachtrag M6): Mehrstockklemmen immer mit
 * Ebene, auch Ebene 1. EINE Stelle für Netzliste, Verbindungsliste, Klemmen-/Kabelplan, Beschriftung
 * (`strip.entryName`) und Klemmenreferenzen. Eine spätere Umstellung = diese Konstante + Golden-Dateien.
 */
export const ActiveStripLevelSuffixMode: StripLevelSuffixMode = 'allLevelsWhenMultiLevel';

/**
 * rules/ `formatStripEntryLevelName` (standards-expert): Bezeichnung einer (Klemme, Ebene) – `5`, `5.1`,
 * `5.2`. `levelCount` der Klemme (Pins: 1). `mode` fehlt = `ActiveStripLevelSuffixMode`. Alle bisherigen
 * Stellen mit eigener Ebene-Logik (core `connectivity/strip.ts`, `terminalCable/queries.ts`, reports)
 * rufen nur noch diese Funktion.
 */
export type FormatStripEntryLevelName = (
  entryName: string,
  level: number,
  levelCount: number,
  mode?: StripLevelSuffixMode,
) => string;
