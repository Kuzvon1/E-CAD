import type { EntityId } from './document';
import type { BusNetwork, BusNode, PlcChannel, PlcModule, PlcSettings, PlcStation } from './plc';
import type { PlcReportKind } from './plcReports';

/**
 * Erweiterung des Dokumentmodells für M7 (docs/adr/0039–0044). Getrennt wie articleModel.ts, weil die Zielunionen
 * erschöpfend verwendet werden. Die Integration ist vom architect vorab freigegeben, genau in diesem Umfang
 * (Aufgaben aus docs/plans/M7.md):
 *
 * T1 (core-engine), in EINEM Schritt mit Migration 8:
 *   changes.ts   – `EntityTypeMap` erweitert `PlcEntityTypeMap`, `EntityKinds` um `...PlcEntityKinds` (am Ende).
 *   commands.ts  – `DocumentState` erweitert `PlcStateExtension`.
 *   document.ts  – `ProjectSettings` um `readonly plc: PlcSettings`, `DefaultProjectSettings` um
 *                  `plc: DefaultPlcSettings`; `DocumentSnapshot` erweitert `PlcSnapshotExtension`.
 *   device.ts    – `SymbolInstanceObject` um `readonly channelAssignments?: PlcChannelAssignments`.
 *   symbol.ts    – `SymbolTextSource` um `| PlcSymbolTextSource`.
 *   In render, reports und desktop nur Platzhalterfälle (`// M7: T<n>`) und Pflicht-i18n.
 *
 * T4 (plc-io): ruleCheck.ts – `RuleCategories` um `...PlcRuleCategories`, `RuleCodes` um `...PlcRuleCodes`
 *   (am Ende), mit `RuleDefinitions`, Prüffunktionen und i18n.
 *
 * T6 (reports-bom): reports.ts – `ReportKinds` um `...PlcReportKinds`, `ReportColumnKeys` um
 *   `...PlcReportColumnKeys`; in desktop nur Platzhalterfälle (`// M7: T7`).
 *
 * T8 (schematic-editor): documentIpc.ts – `EditorMenuCommands` um `...PlcMenuCommands` (am Ende).
 *
 * Weitere Contract-Änderungen nur durch den architect.
 */

export interface PlcEntityTypeMap {
  plcStation: PlcStation;
  plcModule: PlcModule;
  plcChannel: PlcChannel;
  busNetwork: BusNetwork;
  busNode: BusNode;
}

export const PlcEntityKinds = [
  'plcStation',
  'plcModule',
  'plcChannel',
  'busNetwork',
  'busNode',
] as const satisfies readonly (keyof PlcEntityTypeMap)[];

/** Darstellung eines Kanalanschlusses (aus `getPlcChannelUsage`). */
export interface PlcChannelUsage {
  readonly objectId: EntityId;
  readonly connectionId: string;
  readonly terminal: number;
}

/** Ergänzung von `DocumentState` (inkrementell gepflegt in core). */
export interface PlcStateExtension {
  readonly plcStations: ReadonlyMap<EntityId, PlcStation>;
  readonly plcModules: ReadonlyMap<EntityId, PlcModule>;
  readonly plcChannels: ReadonlyMap<EntityId, PlcChannel>;
  readonly busNetworks: ReadonlyMap<EntityId, BusNetwork>;
  readonly busNodes: ReadonlyMap<EntityId, BusNode>;
  getPlcModuleByDevice(deviceId: EntityId): PlcModule | undefined;
  /** Baugruppen einer Station (`null` = ohne Station) nach (Rack, Steckplatz, `id`). */
  getPlcModuleIds(stationId: EntityId | null): readonly EntityId[];
  /** Kanäle nach (`sortIndex`, `id`). */
  getPlcChannelIds(moduleId: EntityId): readonly EntityId[];
  /** Symbolanschlüsse eines Kanals nach (Seitenbaum-Reihenfolge, Objekt-ID, Anschluss-ID). */
  getPlcChannelUsage(channelId: EntityId): readonly PlcChannelUsage[];
  /** Teilnehmer eines Netzwerks nach ID. */
  getBusNodeIds(networkId: EntityId): readonly EntityId[];
  /** Teilnahmen eines Betriebsmittels nach ID. */
  getBusNodeIdsByDevice(deviceId: EntityId): readonly EntityId[];
  findPlcStationByName(name: string): PlcStation | undefined;
  findBusNetworkByName(name: string): BusNetwork | undefined;
}

/** Ergänzung von `DocumentSnapshot` (je Array nach ID sortiert). */
export interface PlcSnapshotExtension {
  readonly plcStations: readonly PlcStation[];
  readonly plcModules: readonly PlcModule[];
  readonly plcChannels: readonly PlcChannel[];
  readonly busNetworks: readonly BusNetwork[];
  readonly busNodes: readonly BusNode[];
}

/** Hilfstyp bis zur Integration. */
export interface PlcSettingsExtension {
  readonly plc: PlcSettings;
}

/**
 * Textquellen am SPS-Symbol: `plc.<Feld>.<n>` für den n-ten Slot (1-basiert, `ResolvePlcSlots`), z. B.
 * `plc.address.1`. `address` in Projektschreibweise, `tagName`, `comment` = eigener Kommentar des Kanals (nicht
 * der abgeleitete, damit ein Symboltext nicht von fremden Seiten abhängt). Ohne Zuordnung ''.
 */
export const PlcSymbolTextFields = ['address', 'tagName', 'comment'] as const;
export type PlcSymbolTextField = (typeof PlcSymbolTextFields)[number];
export type PlcSymbolTextSource = `plc.${PlcSymbolTextField}.${number}`;

/**
 * Spaltenschlüssel (nie umbenennen; Reihenfolge = Standard). Erste Spalte = Gruppe: Baugruppe, Steuerung bzw.
 * Netzwerk.
 */
export const PlcReportColumnKeys = {
  plcAssignmentList: [
    'module',
    'channel',
    'address',
    'tagName',
    'signalType',
    'terminals',
    'signal',
    'device',
    'comment',
    'path',
    'remark',
  ],
  plcAddressOverview: [
    'controller',
    'area',
    'from',
    'to',
    'module',
    'station',
    'channelCount',
    'usedCount',
    'freeCount',
  ],
  busNodeList: ['network', 'address', 'nodeName', 'device', 'description', 'station'],
} as const satisfies Readonly<Record<PlcReportKind, readonly string[]>>;

export const PlcRuleCategories = ['plc'] as const;

/**
 * Neue Regelcodes (Standard-Schwere). Ziele: betroffene Darstellungen, sonst das Device der Baugruppe.
 * - `plc.duplicateAddress` (error): Kanäle eines Adressraums überlappen sich (auch Bit im Wort).
 * - `plc.channelUsedTwice` (warning): Kanal an mehr als einer Darstellung verdrahtet.
 * - `plc.typeMismatch` (warning): angeschlossenes Gerät passt nicht zur Signalart (z. B. Taster an Analogeingang).
 * - `plc.voltageMismatch` (warning): anliegendes Potenzial und Nennsignal nennen verschiedene Spannungen.
 * - `plc.channelWithoutAddress` (warning): verdrahteter Kanal ohne Adresse.
 * - `plc.channelWithoutDevice` (info): verdrahteter Kanal, an dem kein Gerät gefunden wurde.
 * - `plc.symbolNotAssigned` (info): SPS-Kanalsymbol ohne Kanal (auch aus Projekten vor M7).
 * - `plc.duplicateSlot` (warning): zwei Baugruppen auf demselben Steckplatz.
 * - `plc.duplicateNodeAddress` (warning): zwei Teilnehmer eines Netzwerks mit gleicher Adresse.
 */
export const PlcRuleCodes = [
  'plc.duplicateAddress',
  'plc.channelUsedTwice',
  'plc.typeMismatch',
  'plc.voltageMismatch',
  'plc.channelWithoutAddress',
  'plc.channelWithoutDevice',
  'plc.symbolNotAssigned',
  'plc.duplicateSlot',
  'plc.duplicateNodeAddress',
] as const;
export type PlcRuleCode = (typeof PlcRuleCodes)[number];

/**
 * Neue Menübefehle (T8):
 * - `managePlc`: Fenster „SPS und Bus“ (Stationen, Baugruppen, Kanäle, Netzwerke)
 * - `assignPlcChannel`: ausgewähltes SPS-Symbol einem Kanal zuordnen
 * - `exportPlc`, `importPlc`: SPS-Belegung als CSV/AutomationML
 */
export const PlcMenuCommands = ['managePlc', 'assignPlcChannel', 'exportPlc', 'importPlc'] as const;
export type PlcMenuCommand = (typeof PlcMenuCommands)[number];
