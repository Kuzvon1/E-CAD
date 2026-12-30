import type { DesignationStyle, EntityId, PageObjectBase, StructureNode } from './document';
import type { EcadResult } from './errors';
import type { Point } from './geometry';
import type { SymbolRotation } from './symbol';
import type { StripAssignments } from './terminals';
import type { PlcChannelAssignments } from './plc';
import { DisciplineFunctionCategories, DisciplineFunctionKinds } from './disciplines';

/**
 * Betriebsmittel (Device), Funktionsdefinitionen und Betriebsmittelkennzeichnung (BMK) nach dem
 * Prinzip von IEC 81346 (docs/adr/0015-betriebsmittel-und-darstellungen.md,
 * docs/adr/0016-bmk-und-auto-bmk.md).
 *
 * - Ein Betriebsmittel hat 0..n Darstellungen (`SymbolInstanceObject`) auf beliebigen Seiten,
 *   höchstens eine davon mit Rolle `main` (Hauptsymbol, z. B. Spule), die übrigen `secondary`
 *   (z. B. Kontakte). Querverweise (M4) werden daraus berechnet, nie gespeichert.
 * - Kennzeichen = Funktion (=) + Ort (+) + Produkt (-). Gespeichert werden Strukturknoten-IDs und der
 *   Produktcode (`K1`); der Text `=A1+S1-K1` wird von rules/ formatiert.
 * - Eindeutigkeit: (functionNodeId, locationNodeId, productCode) ist projektweit eindeutig, außer
 *   `productCode = ''` (noch nicht gekennzeichnet). core prüft das in `validateChangeSet`.
 */

// ---------------------------------------------------------------------------
// Funktionsdefinitionen
// ---------------------------------------------------------------------------

/** Grobe Einteilung der Funktionen (Navigator-Gruppen, Filter, Kennbuchstaben-Vorschläge). */
export const FunctionCategories = [
  'actuator',
  'contact',
  'manualSwitch',
  'protection',
  'machine',
  'transformer',
  'terminal',
  'signaling',
  'sensor',
  'plc',
  'passive',
  'potential',
  'other',
  ...DisciplineFunctionCategories,
] as const;
export type FunctionCategory = (typeof FunctionCategories)[number];

/**
 * Stabile Schlüssel der Funktionsdefinitionen. Jedes Symbol hat genau eine. Nur ergänzen, nie
 * umbenennen (steht in Projektdateien). Die Daten je Schlüssel (Kategorie, Kennbuchstaben, Kontaktart,
 * Hauptfunktion) liefert rules/ (`FunctionDefinitionTable`, standards-expert).
 */
export const FunctionKinds = [
  // Potenzial/Grafik (kein Betriebsmittel)
  'earth',
  'protectiveEarth',
  'functionalEarth',
  'chassis',
  'shield',
  'graphic',
  // Antriebe/Spulen
  'coil',
  'contactorCoil',
  'relayCoil',
  'timeRelayOnDelayCoil',
  'timeRelayOffDelayCoil',
  'latchingRelayCoil',
  'thermalTrip',
  'solenoidValveCoil',
  // Kontakte
  'contactNO',
  'contactNC',
  'contactCO',
  'contactNOEarly',
  'contactNCLate',
  'contactNOOnDelay',
  'contactNCOnDelay',
  'contactNOOffDelay',
  'contactNCOffDelay',
  'powerContactNO',
  'thermalContactNC',
  /** M14 (ADR 0085): Überlast-Schließer, z. B. 97/98. */
  'thermalContactNO',
  // Handbetätigt
  'pushbuttonNO',
  'pushbuttonNC',
  'pushbuttonCO',
  'emergencyStop',
  'selectorSwitch',
  'keySwitch',
  'footSwitch',
  'positionSwitchNO',
  'positionSwitchNC',
  'rotarySwitch',
  'mainSwitch',
  'loadBreakSwitch',
  // Schutz
  'fuse',
  'fuseDisconnector',
  'circuitBreaker',
  'residualCurrentDevice',
  'residualCurrentBreakerOvercurrent',
  'motorProtectiveSwitch',
  'overloadRelay',
  'surgeProtector',
  // Maschinen
  'motor',
  'generator',
  'fan',
  'pump',
  'heater',
  // Umformer
  'transformer',
  'autotransformer',
  'currentTransformer',
  'powerSupply',
  'rectifier',
  'frequencyConverter',
  // Klemmen/Steckverbinder
  'terminal',
  'terminalDisconnect',
  'terminalPE',
  'terminalN',
  'terminalFuse',
  'plugPin',
  'socketPin',
  // Melden/Messen
  'lamp',
  'horn',
  'buzzer',
  'meter',
  'counter',
  // Sensorik
  'proximitySensor',
  'photoelectricSensor',
  'pressureSwitch',
  'temperatureSwitch',
  'levelSwitch',
  'flowSwitch',
  'temperatureSensor',
  'analogSensor',
  'encoder',
  // SPS
  'plcDigitalInput',
  'plcDigitalOutput',
  'plcAnalogInput',
  'plcAnalogOutput',
  'plcRelayOutput',
  'plcCounterInput',
  'plcPowerSupply',
  // Bauelemente
  'resistor',
  'potentiometer',
  'capacitor',
  'diode',
  'zenerDiode',
  'lightEmittingDiode',
  'inductor',
  'battery',
  // Sonstiges
  'blackBox',
  ...DisciplineFunctionKinds,
] as const;
export type FunctionKind = (typeof FunctionKinds)[number];

/** Kontaktart (für Querverweise und Kontaktspiegel in M4). */
export const ContactKinds = ['NO', 'NC', 'CO'] as const;
export type ContactKind = (typeof ContactKinds)[number];

/** Daten einer Funktionsdefinition (rules/, keine Normtexte, eigene Zuordnung als Vorschlag). */
export interface FunctionDefinition {
  readonly kind: FunctionKind;
  readonly category: FunctionCategory;
  /** `false`: Symbol ohne Betriebsmittel (Erde, Schirm, reine Grafik). */
  readonly requiresDevice: boolean;
  /** Vorgabe für die Rolle beim Platzieren: `true` → `main` (Spule, Motor, Sicherung …). */
  readonly isMainFunction: boolean;
  readonly contactKind: ContactKind | null;
  /** Kennbuchstaben-Vorschlag je Schema (DesignationSettings.letterCodeScheme), z. B. `K` / `KF`. */
  readonly letterCodes: { readonly singleLetter: string; readonly twoLetter: string };
  /** i18n-Schlüssel `functions.<kind>`. */
  readonly labelKey: string;
}

export type FunctionDefinitionTable = Readonly<Record<FunctionKind, FunctionDefinition>>;

// ---------------------------------------------------------------------------
// Betriebsmittel
// ---------------------------------------------------------------------------

export const DeviceLimits = {
  /** Technische Grenze des Produktcodes; normative Prüfung zusätzlich in rules/. '' = ohne Kennzeichen. */
  productCodePattern: '^([A-Z][A-Z0-9]{0,15})?$',
  productCodeMaxLength: 16,
  descriptionMaxLength: 500,
  maxProperties: 64,
  propertyKeyPattern: '^[a-zA-Z][a-zA-Z0-9_]{0,39}$',
  propertyValueMaxLength: 1_000,
  maxDevices: 100_000,
} as const;

/** Bekannte Eigenschaften (UI mit Übersetzung `deviceProperties.<key>`); weitere frei. */
export const KnownDevicePropertyKeys = ['technicalData', 'remark'] as const;

/** Betriebsmittel (Entität `device`, Tabelle `device`, Migration 3). */
export interface Device {
  readonly id: EntityId;
  /** Funktionszuordnung (=) oder `null`. Vorgabe beim Anlegen: Struktur der Seite. */
  readonly functionNodeId: EntityId | null;
  /** Ortszuordnung (+) oder `null`. */
  readonly locationNodeId: EntityId | null;
  /** Produktsegment ohne Präfix, z. B. `K1`, `QA12`; '' = noch nicht gekennzeichnet. */
  readonly productCode: string;
  /** Funktionstext (erscheint über den Textplatzhalter `device.description`). */
  readonly description: string;
  readonly properties: Readonly<Record<string, string>>;
}

export const DeviceRoles = ['main', 'secondary'] as const;
export type DeviceRole = (typeof DeviceRoles)[number];

/**
 * Verschiebung eines Gerätetextes gegenüber seiner Standardlage (Seitenachsen, 1/100 mm) und
 * Sichtbarkeit. Drehen/Spiegeln der Instanz dreht/spiegelt auch `offset`.
 */
export interface SymbolTextPlacement {
  readonly offset: Point;
  readonly visible: boolean;
}

/**
 * Symbolinstanz auf einer Seite (Seitenobjekt `kind: 'symbol'`, Tabelle `page_object` mit den
 * zusätzlichen Spalten `symbol_id`/`device_id`, Migration 3). Lage siehe `SymbolPlacement` (symbol.ts).
 * Wird nach der Integration (deviceModel.ts) Teil von `PageObject`.
 */
export interface SymbolInstanceObject extends PageObjectBase {
  readonly kind: 'symbol';
  /** `ProjectSymbol.id`. */
  readonly symbolId: EntityId;
  /** Betriebsmittel oder `null` (nur erlaubt, wenn die Funktion kein Betriebsmittel verlangt). */
  readonly deviceId: EntityId | null;
  readonly role: DeviceRole;
  readonly position: Point;
  readonly rotation: SymbolRotation;
  readonly mirrored: boolean;
  /** Abweichende Anschlussbezeichnungen je Anschluss-ID (z. B. `{ c1: '23', c2: '24' }`). */
  readonly connectionNames: Readonly<Record<string, string>>;
  /** Abweichende Lage/Sichtbarkeit je Slot-Schlüssel. Fehlender Eintrag = Standardlage, sichtbar. */
  readonly textPlacements: Readonly<Record<string, SymbolTextPlacement>>;
  /**
   * Zuordnung der Anschlüsse zu Klemmen/Pins einer Leiste (M5, terminals.ts). Fehlt = keine Zuordnung,
   * nie ein leeres Objekt.
   */
  readonly stripAssignments?: StripAssignments;
  /**
   * Zuordnung der Anschlüsse zu SPS-Kanälen (M7, plc.ts). Fehlt = keine Zuordnung, nie ein leeres Objekt.
   */
  readonly channelAssignments?: PlcChannelAssignments;
}

// ---------------------------------------------------------------------------
// Kennzeichnung und Auto-BMK (ADR 0016)
// ---------------------------------------------------------------------------

/** Kennbuchstaben-Schema: ein Buchstabe (z. B. `K`, `Q`) oder zwei Buchstaben (z. B. `KF`, `QA`). */
export const LetterCodeSchemes = ['singleLetter', 'twoLetter'] as const;
export type LetterCodeScheme = (typeof LetterCodeSchemes)[number];

/** `fillGaps`: kleinste freie Nummer; `increment`: höchste vergebene + 1. */
export const DesignationNumberings = ['fillGaps', 'increment'] as const;
export type DesignationNumbering = (typeof DesignationNumberings)[number];

/** Zählbereich: je Struktur (=/+ des Betriebsmittels) oder projektweit. */
export const DesignationNumberingScopes = ['structure', 'project'] as const;
export type DesignationNumberingScope = (typeof DesignationNumberingScopes)[number];

/**
 * Anzeige am Symbol:
 * - `differing`: nur Teile, die von der Struktur der Seite abweichen (übliche Praxis), z. B. `-K1`
 * - `full`: immer vollständig `=A1+S1-K1`
 * - `productOnly`: nur `-K1`
 */
export const DesignationDisplayModes = ['differing', 'full', 'productOnly'] as const;
export type DesignationDisplayMode = (typeof DesignationDisplayModes)[number];

/** Projekteinstellungen zur Kennzeichnung (nach Integration: `ProjectSettings.designation`). */
export interface DesignationSettings {
  readonly letterCodeScheme: LetterCodeScheme;
  readonly numbering: DesignationNumbering;
  readonly numberingScope: DesignationNumberingScope;
  readonly displayMode: DesignationDisplayMode;
  /** Beim Platzieren eines Symbols mit neuem Betriebsmittel automatisch kennzeichnen. */
  readonly autoAssignOnPlace: boolean;
  /** Beim Einfügen aus der Zwischenablage neue Kennzeichen vergeben (Vorgabe für den Dialog). */
  readonly renumberOnPaste: boolean;
}

export const DefaultDesignationSettings: DesignationSettings = {
  letterCodeScheme: 'singleLetter',
  numbering: 'fillGaps',
  numberingScope: 'structure',
  displayMode: 'differing',
  autoAssignOnPlace: true,
  renumberOnPaste: true,
};

/** Anfrage an Auto-BMK. */
export interface ProductCodeRequest {
  readonly functionKind: FunctionKind;
  readonly functionNodeId: EntityId | null;
  readonly locationNodeId: EntityId | null;
  /** Fester Kennbuchstabe statt Vorschlag aus der Funktionsdefinition. */
  readonly letterCode?: string | undefined;
}

/**
 * Auto-BMK (rules/, rein): nächster Produktcode, z. B. `K3`. Berücksichtigt alle `devices`
 * (Zählbereich nach `settings.numberingScope`) und zusätzlich `reserved` (bereits in derselben
 * Operation vergebene Kennzeichen als Schlüssel `functionNodeId|locationNodeId|productCode`).
 * Zähler beginnt bei 1. Produktcodes, die nicht dem Muster Buchstaben + Zahl folgen, werden ignoriert.
 */
export type ProposeProductCode = (
  devices: Iterable<Device>,
  request: ProductCodeRequest,
  settings: DesignationSettings,
  reserved?: ReadonlySet<string>,
) => string;

/** Bezug für die Anzeigeregel `differing` (Struktur der Seite, auf der das Symbol steht). */
export interface DesignationContext {
  readonly functionNodeId: EntityId | null;
  readonly locationNodeId: EntityId | null;
}

/**
 * Formatiert das Kennzeichen eines Betriebsmittels (rules/), z. B. `=A1+S1-K1`.
 * `mode` Standard `full`; `relativeTo` nur für `differing`. Ohne Produktcode → Produktteil `-?`.
 */
export type FormatDeviceDesignation = (
  device: Device,
  nodes: ReadonlyMap<EntityId, StructureNode>,
  options: {
    readonly style: DesignationStyle;
    readonly mode?: DesignationDisplayMode | undefined;
    readonly relativeTo?: DesignationContext | undefined;
  },
) => string;

/** An Zustand und Einstellungen gebundener Formatierer (für Szenenaufbau, Navigator, Eigenschaften). */
export type DeviceDesignationFormatter = (
  device: Device,
  options?: {
    readonly mode?: DesignationDisplayMode | undefined;
    readonly relativeTo?: DesignationContext | undefined;
  },
) => string;

/** Ergebnis von `parseDeviceDesignation` (Codes ohne Präfix, von oben nach unten). */
export interface ParsedDeviceDesignation {
  readonly functionCodes: readonly string[];
  readonly locationCodes: readonly string[];
  readonly productCode: string;
}

/**
 * Liest eine Eingabe wie `=A1+S1-K1`, `-K1` oder `K1` (rules/). Fehlende Aspekte → leere Liste
 * (Aufrufer ergänzt aus dem Kontext). Fehler → `VALIDATION_FAILED` mit `params.reason`
 * (i18n `rules.designation.<reason>`).
 */
export type ParseDeviceDesignation = (
  text: string,
  style: DesignationStyle,
) => EcadResult<ParsedDeviceDesignation>;
