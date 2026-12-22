import type { Command, DocumentState } from './commands';
import type { ConnectivityModel, PinRef } from './connectivity';
import type { FunctionKind } from './device';
import type { EntityId } from './document';
import type { EcadResult } from './errors';
import type { Point } from './geometry';
import type { SymbolDefinition, SymbolRotation } from './symbol';
import type { NewOwnerDeviceInput } from './terminals';

/**
 * SPS-Hardware, E/A-Adressen, Kanalbelegung und Busteilnehmer (M7). Entscheidungen:
 * docs/adr/0039-sps-hardwaremodell.md, 0040-ea-adressen.md, 0041-kanalbelegung-ableiten.md,
 * 0043-busteilnehmer.md; Persistenz docs/adr/0044-persistenz-migration-8.md.
 *
 * Grundsätze:
 * - Eine **Baugruppe** (`PlcModule`: Zentralbaugruppe, Kopfstation, E/A-Karte) ist ein Betriebsmittel (`Device`,
 *   z. B. `-A2`) mit Zusatzdaten (1:1), wie die Klemmenleiste (ADR 0028). Artikel hängen am Device (M6).
 * - Eine **Station** (`PlcStation`) fasst Baugruppen zusammen; Rack und Steckplatz sind Zahlen an der Baugruppe.
 * - Ein **Kanal** (`PlcChannel`) ist kein Betriebsmittel. Er trägt Signalart, Adresse, Symbolname, Anschlüsse.
 * - Ein SPS-**Symbol** ist eine DARSTELLUNG; `channelAssignments` ordnet jeden Anschluss einem Kanal zu. Ein
 *   Kanal kann keine (Reserve), eine oder mehrere Darstellungen haben (z. B. Übersicht und Stromlaufplan).
 * - Welcher Sensor/Aktor am Kanal hängt, wird aus den Netzen BERECHNET (`ComputePlcAssignments`), nie gespeichert.
 */

// ---------------------------------------------------------------------------
// Signalart und Adresse
// ---------------------------------------------------------------------------

/** Signalart eines Kanals. Nur ergänzen, nie umbenennen (steht in Projekt- und Austauschdateien). */
export const PlcSignalTypes = [
  'digitalInput',
  'digitalOutput',
  'analogInput',
  'analogOutput',
] as const;
export type PlcSignalType = (typeof PlcSignalTypes)[number];

export const PlcAddressAreas = ['input', 'output'] as const;
export type PlcAddressArea = (typeof PlcAddressAreas)[number];

/** Bereich und Breite je Signalart: digital 1 Bit, analog 1 Wort (16 Bit = 2 Byte). */
export const PlcSignalTypeInfo: Readonly<
  Record<PlcSignalType, { readonly area: PlcAddressArea; readonly bits: 1 | 16 }>
> = {
  digitalInput: { area: 'input', bits: 1 },
  digitalOutput: { area: 'output', bits: 1 },
  analogInput: { area: 'input', bits: 16 },
  analogOutput: { area: 'output', bits: 16 },
};

/**
 * Adresse, unabhängig von der Schreibweise: Byteadresse und Bit. `bit` ist bei digitalen Kanälen 0..7, bei
 * analogen `null` (das Wort beginnt bei `byte`). Der Bereich (Ein-/Ausgang) folgt aus der Signalart.
 */
export interface PlcAddress {
  readonly byte: number;
  readonly bit: number | null;
}

/**
 * Schreibweisen (nur Anzeige und Eingabe, gespeichert wird immer `PlcAddress`):
 * - `iec`: `%IX0.0`, `%QX0.0`, `%IW64`, `%QW64` (IEC 61131-3; die Zahl ist hier immer die BYTEadresse)
 * - `german`: `E0.0`, `A0.0`, `EW64`, `AW64`
 * - `international`: `I0.0`, `Q0.0`, `IW64`, `QW64`
 */
export const PlcAddressStyles = ['iec', 'german', 'international'] as const;
export type PlcAddressStyle = (typeof PlcAddressStyles)[number];

/** plc/ `formatPlcAddress`: `null` → ''. */
export type FormatPlcAddress = (
  signalType: PlcSignalType,
  address: PlcAddress | null,
  style: PlcAddressStyle,
) => string;

export interface ParsedPlcAddress {
  readonly area: PlcAddressArea;
  readonly bits: 1 | 16;
  readonly address: PlcAddress;
}

/**
 * plc/ `parsePlcAddress`: liest alle drei Schreibweisen (Präfixe sind eindeutig), ohne Groß-/Kleinschreibung
 * und Leerzeichen; `%I0.0` gilt als `%IX0.0`. Fehler → `VALIDATION_FAILED` mit `params.reason`
 * (i18n `plc.address.<reason>`): `syntax`, `bitRange`, `byteRange`.
 */
export type ParsePlcAddress = (text: string) => EcadResult<ParsedPlcAddress>;

// ---------------------------------------------------------------------------
// Entitäten Hardware
// ---------------------------------------------------------------------------

/** Station (Entität `plcStation`): Steuerung oder dezentrale Station. */
export interface PlcStation {
  readonly id: EntityId;
  /** Projektweit eindeutig, z. B. `SPS1`. */
  readonly name: string;
  readonly description: string;
  /**
   * `null` = eigene Steuerung mit eigenem Adressraum. Sonst dezentrale Station dieser Steuerung und Teil IHRES
   * Adressraums. Höchstens eine Stufe: Die Steuerung selbst hat `controllerId = null`.
   */
  readonly controllerId: EntityId | null;
}

/** Baugruppe (Entität `plcModule`), Zusatzdaten eines Device. Null Kanäle sind erlaubt (Zentralbaugruppe). */
export interface PlcModule {
  readonly id: EntityId;
  /** `Device.id`, eindeutig. Ein Device ist höchstens eines von: Leiste, Kabel, Baugruppe. */
  readonly deviceId: EntityId;
  /** `null` = noch keiner Station zugeordnet (eigener Adressraum je Baugruppe). */
  readonly stationId: EntityId | null;
  readonly rack: number;
  readonly slot: number;
  /** Kurztext der Bauart, z. B. `Digitaleingabe 8 × 24 V DC` (herstellerneutral, frei). */
  readonly typeLabel: string;
}

/** Kanal (Entität `plcChannel`). */
export interface PlcChannel {
  readonly id: EntityId;
  readonly moduleId: EntityId;
  /** Reihenfolge in der Baugruppe (aufsteigend, Gleichstand nach `id`). */
  readonly sortIndex: number;
  /** Kanalbezeichnung, eindeutig je Baugruppe, z. B. `0`, `DI3`. */
  readonly name: string;
  readonly signalType: PlcSignalType;
  readonly address: PlcAddress | null;
  /** Symbolname im SPS-Programm ('' = keiner), z. B. `Teil_erkannt`. */
  readonly tagName: string;
  /** Eigener Funktionstext; '' = Funktionstext des angeschlossenen Betriebsmittels. */
  readonly comment: string;
  /**
   * Nennsignal als Text, z. B. `24 V DC`, `230 V AC`, `4–20 mA` ('' = ohne Angabe). Nur Angaben der Form
   * „Zahl V AC/DC“ nehmen an der Spannungsprüfung teil (`ParseNominalVoltage`).
   */
  readonly signal: string;
  /**
   * Anschlussbezeichnungen an der Baugruppe in fester Reihenfolge, z. B. `['1']` oder `['1+', '1-']`; eindeutig
   * je Baugruppe. Die Zuordnung verweist über den Index darauf.
   */
  readonly terminals: readonly string[];
}

// ---------------------------------------------------------------------------
// Entitäten Bus (FEATURES P2, ADR 0043)
// ---------------------------------------------------------------------------

/** Netzwerk/Bus (Entität `busNetwork`). `protocol` ist freier Text ohne mitgelieferte Markennamen. */
export interface BusNetwork {
  readonly id: EntityId;
  /** Projektweit eindeutig, z. B. `Feldbus1`. */
  readonly name: string;
  readonly protocol: string;
  readonly description: string;
}

/** Teilnehmer (Entität `busNode`): Betriebsmittel in einem Netzwerk, je Netzwerk höchstens einmal. */
export interface BusNode {
  readonly id: EntityId;
  readonly networkId: EntityId;
  readonly deviceId: EntityId;
  /** Teilnehmeradresse als Text, z. B. `2`, `192.168.0.2`; '' = noch keine. */
  readonly address: string;
  /** Stationsname im Netz ('' = keiner). */
  readonly nodeName: string;
}

// ---------------------------------------------------------------------------
// Grenzen und Einstellungen
// ---------------------------------------------------------------------------

export const PlcLimits = {
  /** Namen (Station, Netzwerk): 1..64 Zeichen, ohne Leerzeichen am Rand, nicht mit `'` beginnend. */
  namePattern: "^(?!')\\S(?:.{0,62}\\S)?$",
  channelNamePattern: "^(?!')\\S(?:.{0,14}\\S)?$",
  terminalNamePattern: "^(?!')[^\\s,](?:[^,]{0,14}[^\\s,])?$",
  /** '' oder Symbolname ohne Leerzeichen. */
  tagNamePattern: "^(?:(?!')\\S{1,128})?$",
  /**
   * Übrige Texte: einzeilig, ohne Leerzeichen am Rand, nicht mit `'` beginnend (Formelschutz der CSV-Datei bleibt
   * dadurch umkehrbar, ADR 0042).
   */
  textPattern: "^(?:(?!')\\S(?:[^\\r\\n\\t]*\\S)?)?$",
  textMaxLength: 200,
  maxByteAddress: 65_535,
  maxRack: 255,
  maxSlot: 255,
  maxTerminalsPerChannel: 8,
  maxChannelsPerModule: 256,
  maxStations: 1_000,
  maxModules: 10_000,
  maxNetworks: 500,
  maxNodesPerNetwork: 1_000,
  sortIndexStep: 10,
} as const;

/** `ProjectSettings.plc` (nach Integration, Migration 8). */
export interface PlcSettings {
  readonly addressStyle: PlcAddressStyle;
}

export const DefaultPlcSettings: PlcSettings = { addressStyle: 'german' };

// ---------------------------------------------------------------------------
// Zuordnung Symbolanschluss → Kanal
// ---------------------------------------------------------------------------

/** Symbolfunktionen, die Kanäle darstellen (`plcPowerSupply` stellt keinen Kanal dar). */
export const PlcChannelFunctionKinds = [
  'plcDigitalInput',
  'plcDigitalOutput',
  'plcAnalogInput',
  'plcAnalogOutput',
  'plcRelayOutput',
  'plcCounterInput',
] as const satisfies readonly FunctionKind[];
export type PlcChannelFunctionKind = (typeof PlcChannelFunctionKinds)[number];

/** Symbolfunktion → Signalart. Relaisausgang und Zähleingang sind digitale Kanäle. */
export const PlcFunctionSignalTypes: Readonly<Record<PlcChannelFunctionKind, PlcSignalType>> = {
  plcDigitalInput: 'digitalInput',
  plcDigitalOutput: 'digitalOutput',
  plcAnalogInput: 'analogInput',
  plcAnalogOutput: 'analogOutput',
  plcRelayOutput: 'digitalOutput',
  plcCounterInput: 'digitalInput',
};

export interface PlcTerminalRef {
  readonly channelId: EntityId;
  /** Index in `PlcChannel.terminals`. */
  readonly terminal: number;
}

/**
 * Optionales Feld `SymbolInstanceObject.channelAssignments` (nach Integration, gespeichert in
 * `page_object.data`): Anschluss-ID → Kanalanschluss. Fehlt = keine Zuordnung, nie ein leeres Objekt.
 *
 * Invarianten (core, Schreiben UND Laden): Die Instanz gehört zum Device der Baugruppe; Symbolfunktion und
 * Signalart passen (`PlcFunctionSignalTypes`); die Zuordnung folgt den Slots (`ResolvePlcSlots`): alle Slots
 * zugeordnet, je Slot ein anderer Kanal, der k-te Anschluss des Slots zeigt auf `terminal = k`, die Zahl der
 * Slotanschlüsse ist gleich `terminals.length`; Rolle `secondary`; nie zusammen mit `stripAssignments`.
 * Mehrfache Darstellung desselben Kanals ist KEINE Verletzung (Regel `plc.channelUsedTwice`).
 */
export type PlcChannelAssignments = Readonly<Record<string, PlcTerminalRef>>;

/** Anschlüsse eines Symbols, die zusammen einen Kanal darstellen, in Anschlussreihenfolge. */
export interface PlcSlot {
  readonly signalType: PlcSignalType;
  readonly connectionIds: readonly string[];
}

/**
 * plc/ `resolvePlcSlots` (rein), Anschlüsse nach x, y, ID sortiert: Digitalein-/-ausgang und Zähler – je
 * Anschluss ein Slot (8-Kanal-Symbol = 8 Kanäle); Analog und Relais – alle Anschlüsse zusammen ein Slot.
 * Andere Funktionen: leer.
 */
export type ResolvePlcSlots = (definition: SymbolDefinition) => readonly PlcSlot[];

/**
 * Gründe der Vorprüfung beim Platzieren/Zuordnen. `block`: der Befehl lehnt ab. `confirm`: nur mit
 * `allowOccupied`. `warn`: Hinweis, der Befehl läuft.
 */
export const PlcPlacementIssueLevels = {
  slotCountMismatch: 'block',
  signalTypeMismatch: 'block',
  terminalCountMismatch: 'block',
  sameChannelTwice: 'block',
  notEnoughFreeChannels: 'block',
  channelOccupied: 'confirm',
  addressMissing: 'warn',
  addressConflict: 'warn',
} as const satisfies Readonly<Record<string, 'block' | 'confirm' | 'warn'>>;
export type PlcPlacementIssueCode = keyof typeof PlcPlacementIssueLevels;

export interface PlcPlacementIssue {
  readonly code: PlcPlacementIssueCode;
  readonly channelId: EntityId | null;
}

/** `nextFree`: die nächsten Kanäle passender Art ohne Darstellung in Kanalreihenfolge. */
export type PlcChannelTarget = 'nextFree' | readonly EntityId[];

/** plc/ `checkPlcPlacement`: dieselbe Prüfung für Dialog und Befehl. */
export type CheckPlcPlacement = (
  state: DocumentState,
  input: {
    readonly definition: SymbolDefinition;
    readonly moduleId: EntityId;
    readonly channels: PlcChannelTarget;
    /** Beim Neuzuordnen: die eigene Darstellung zählt nicht als Belegung. */
    readonly ignoreObjectId?: EntityId | undefined;
  },
) => {
  /** Aufgelöste Kanäle je Slot (leer, wenn `nextFree` nicht aufgeht). */
  readonly channelIds: readonly EntityId[];
  readonly issues: readonly PlcPlacementIssue[];
};

// ---------------------------------------------------------------------------
// Abgeleitete Belegung (ADR 0041)
// ---------------------------------------------------------------------------

/**
 * Signalarten, mit denen ein Betriebsmittel als Sensor/Aktor zusammenpasst; `null` = zählt nicht als
 * Feldgerät (Klemmen, Stecker, SPS, Schutzorgane, Bauelemente …). Tabelle über ALLE `FunctionKinds` in plc/.
 */
export type PlcFieldRoleTable = Readonly<Record<FunctionKind, readonly PlcSignalType[] | null>>;

export interface PlcFieldDevice {
  readonly deviceId: EntityId;
  readonly pin: PinRef;
  readonly functionKind: FunctionKind;
  /** 0 = im Netz des Kanals, n = hinter n Potenzialdurchgängen (z. B. Kontakt vor der Spule). */
  readonly hops: number;
}

/** `reserve`: keine Darstellung. `placed`: Darstellung ohne Leitung. `connected`: mindestens eine Leitung. */
export const PlcChannelStatuses = ['reserve', 'placed', 'connected'] as const;
export type PlcChannelStatus = (typeof PlcChannelStatuses)[number];

export interface PlcChannelRepresentation {
  readonly objectId: EntityId;
  readonly pageId: EntityId;
  readonly connected: boolean;
}

export interface PlcChannelAssignment {
  readonly channelId: EntityId;
  readonly moduleId: EntityId;
  readonly status: PlcChannelStatus;
  /** Nach Seitenbaum-Reihenfolge, dann Objekt-ID. */
  readonly representations: readonly PlcChannelRepresentation[];
  /** Passende Feldgeräte der kleinsten Entfernung, je Device einmal, nach Kennzeichen natürlich sortiert. */
  readonly fieldDevices: readonly PlcFieldDevice[];
  /** Nicht passende Geräte; nur gefüllt, wenn `fieldDevices` leer ist (Regel `plc.typeMismatch`). */
  readonly mismatchedDevices: readonly PlcFieldDevice[];
  /** Direkt oder über Durchgänge anliegende Potenziale der Arten L und DC+ (Spannungsprüfung). */
  readonly supplyPotentialIds: readonly EntityId[];
  /** Eigener `comment`, sonst Funktionstext des ersten Feldgeräts, sonst ''. */
  readonly effectiveComment: string;
}

/** Zwei Kanäle desselben Adressraums mit überlappenden Bits. */
export interface PlcAddressConflict {
  readonly area: PlcAddressArea;
  readonly channelIds: readonly [EntityId, EntityId];
}

export interface PlcAssignmentModel {
  readonly revision: number;
  /**
   * Baugruppen in Berichtsreihenfolge: Steuerungen natürlich nach Name, je Steuerung zuerst ihre eigenen
   * Baugruppen, dann die ihrer dezentralen Stationen (nach Name), je Station nach Rack, Steckplatz, Kennzeichen;
   * Baugruppen ohne Station zuletzt nach Kennzeichen.
   */
  readonly moduleIds: readonly EntityId[];
  readonly channels: ReadonlyMap<EntityId, PlcChannelAssignment>;
  readonly addressConflicts: readonly PlcAddressConflict[];
}

/**
 * plc/ `computePlcAssignments` (rein). Suche je verdrahtetem Kanal: Start sind die Netze seiner Anschlüsse.
 * Netze mit direktem Potenzial (`Net.potentialIds` nicht leer, z. B. 24V, 0V) werden nie durchsucht. Je Ebene
 * alle Anschlüsse mit Feldrolle sammeln; gibt es passende, ist die Suche fertig. Sonst weiter über die
 * Potenzialdurchgänge (beide Richtungen) in Nachbarnetze, höchstens `maxHops`. Schaltglieder, die an einem
 * digitalen AUSGANG nur durchlaufen werden, zählen nicht als unpassend.
 */
export type ComputePlcAssignments = (
  state: DocumentState,
  connectivity: ConnectivityModel,
) => PlcAssignmentModel;

export const PlcAssignmentLimits = {
  maxHops: 8,
  /** Budget: 2 000 Kanäle im Benchmark-Projekt aus connectivity.ts (100 Seiten), Netze schon berechnet. */
  computeMs: 50,
} as const;

/** plc/: `24 V DC` → `{ volts: 24, current: 'DC' }`; `0 V`, `4–20 mA`, `0–10 V`, '' → `null`. */
export type ParseNominalVoltage = (
  text: string,
) => { readonly volts: number; readonly current: 'AC' | 'DC' } | null;

// ---------------------------------------------------------------------------
// Befehle (core `commands/plc.ts`)
// ---------------------------------------------------------------------------

export type PlcChannelInput = Omit<PlcChannel, 'id' | 'moduleId' | 'sortIndex'>;

/** Vorlage einer Baugruppe (plc/ `PlcModulePresets`, herstellerneutral). */
export interface PlcModulePreset {
  readonly key: string;
  readonly labelKey: string;
  readonly typeLabel: string;
  readonly channels: readonly PlcChannelInput[];
}

export interface PlacePlcSymbolInput {
  readonly pageId: EntityId;
  readonly projectSymbolId: EntityId;
  readonly position: Point;
  readonly rotation: SymbolRotation;
  readonly mirrored: boolean;
  readonly moduleId: EntityId;
  readonly channels: PlcChannelTarget;
  /** Weitere Darstellung eines schon dargestellten Kanals zulassen. Standard `false`. */
  readonly allowOccupied?: boolean | undefined;
  readonly layerId?: EntityId | undefined;
}

/**
 * Jeder Befehl erzeugt EIN ChangeSet. Fehler → `INVALID_DOCUMENT_CHANGE` mit `params.reason`
 * (i18n `commandErrors.plc.<reason>`; Gründe aus `PlcPlacementIssueCode` gleichnamig).
 */
export interface PlcCommandFactories {
  createStation(input: Omit<PlcStation, 'id'>): Command;
  updateStation(id: EntityId, patch: Partial<Omit<PlcStation, 'id'>>): Command;
  /** Baugruppen bleiben (`stationId = null`); dezentrale Stationen werden eigenständig. */
  deleteStation(id: EntityId): Command;
  /** `startBytes`: vergibt fortlaufende Adressen ab diesen Bytes (wie `assignAddresses`). */
  createModule(input: {
    readonly device: NewOwnerDeviceInput | { readonly existingDeviceId: EntityId };
    readonly stationId: EntityId | null;
    readonly rack: number;
    readonly slot: number;
    readonly typeLabel: string;
    readonly channels: readonly PlcChannelInput[];
    readonly startBytes?: PlcStartBytes | undefined;
  }): Command;
  updateModule(id: EntityId, patch: Partial<Omit<PlcModule, 'id' | 'deviceId'>>): Command;
  /** Darstellungen verlieren die Zuordnung. `keepDevice`: Device und Darstellungen bleiben. */
  deleteModule(id: EntityId, options: { readonly keepDevice: boolean }): Command;
  addChannels(moduleId: EntityId, channels: readonly PlcChannelInput[]): Command;
  /**
   * Mehrere Kanäle in einem Schritt (Tabelle). Geänderte `terminals` werden in `connectionNames` der
   * Darstellungen nachgeführt; Signalart/Anschlusszahl dargestellter Kanäle: `channelInUse`.
   */
  updateChannels(
    patches: readonly { readonly id: EntityId; readonly patch: Partial<PlcChannelInput> }[],
  ): Command;
  /** Darstellungen der Kanäle verlieren die ganze Zuordnung. */
  deleteChannels(ids: readonly EntityId[]): Command;
  /** Fortlaufend in Kanalreihenfolge je Bereich: erst digitale Bits, dann analoge Worte ab geradem Byte. */
  assignAddresses(moduleId: EntityId, start: PlcStartBytes): Command;
  placePlcSymbol(input: PlacePlcSymbolInput): Command;
  /** Lose SPS-Symbole zuordnen bzw. lösen (`null`); unbenutztes altes Device entfällt wie bei Leisten. */
  assignPlcSymbol(
    objectId: EntityId,
    target: {
      readonly moduleId: EntityId;
      readonly channels: PlcChannelTarget;
      readonly allowOccupied?: boolean | undefined;
    } | null,
  ): Command;
  createNetwork(input: Omit<BusNetwork, 'id'>): Command;
  updateNetwork(id: EntityId, patch: Partial<Omit<BusNetwork, 'id'>>): Command;
  /** Löscht auch die Teilnehmer (nicht die Betriebsmittel). */
  deleteNetwork(id: EntityId): Command;
  addNode(input: Omit<BusNode, 'id'>): Command;
  updateNode(id: EntityId, patch: Partial<Pick<BusNode, 'address' | 'nodeName'>>): Command;
  removeNode(id: EntityId): Command;
}

/** Startbyte je Bereich; `null`: Kanäle dieses Bereichs bleiben unverändert. */
export interface PlcStartBytes {
  readonly input: number | null;
  readonly output: number | null;
}

// ---------------------------------------------------------------------------
// Navigator
// ---------------------------------------------------------------------------

export type PlcTreeNode =
  | {
      readonly type: 'station';
      /** `null` = Gruppe „ohne Station“. */
      readonly stationId: EntityId | null;
      readonly label: string;
      readonly children: readonly PlcTreeNode[];
    }
  | {
      readonly type: 'module';
      readonly moduleId: EntityId;
      readonly deviceId: EntityId;
      readonly label: string;
      readonly children: readonly PlcTreeNode[];
    }
  | {
      readonly type: 'channel';
      readonly channelId: EntityId;
      /** Kanal, Adresse, Symbolname, z. B. `0  E0.0  Teil_erkannt`. */
      readonly label: string;
      readonly objectIds: readonly EntityId[];
    };

/** core `buildPlcTree`. */
export type BuildPlcTree = (state: DocumentState) => readonly PlcTreeNode[];
