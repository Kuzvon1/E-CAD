import type { Cable, CableCore, CableDefinitionObject, CableType } from './cables';
import type { EntityId } from './document';
import type { ReportSettings } from './reports';
import type {
  StripEntry,
  StripEntryUsage,
  TerminalBridge,
  TerminalSettings,
  TerminalStrip,
  TerminalType,
} from './terminals';

/**
 * Erweiterung des Dokumentmodells für M5 (docs/adr/0028-klemmenleisten-und-steckverbinder.md,
 * 0029-kabelmodell.md, 0031-persistenz-migration-6.md).
 *
 * WARUM GETRENNT (wie deviceModel.ts/wireModel.ts/crossReferenceModel.ts): `PageObject`, `PageObjectKinds`,
 * `EntityTypeMap`, `EntityKinds`, `DocumentState`, `DocumentSnapshot`, `ProjectSettings`, `BuiltinLayerKeys`,
 * `SymbolTextSources`, `RuleCodes`/`RuleCategories` und `EditorMenuCommands` werden erschöpfend verwendet.
 * Die Integration ist vom architect vorab freigegeben, genau in folgendem Umfang:
 *
 * Aufgabe T1 (core-engine, docs/plans/M5.md), in EINEM Schritt mit Migration 6:
 *   document.ts
 *     - `PageObject` um `| CableDefinitionObject`, `PageObjectKinds` um `...TerminalCablePageObjectKinds`
 *       (hinter `...WiringPageObjectKinds`).
 *     - `BuiltinLayerKeys` um `...TerminalCableBuiltinLayerKeys` (hinter `...CrossReferenceModelBuiltinLayerKeys`),
 *       `BuiltinIds.layers` um `...TerminalCableBuiltinLayerIds` (IDs NIE ändern).
 *     - `ProjectSettings` um `readonly terminals: TerminalSettings` und `readonly reports: ReportSettings`,
 *       `DefaultProjectSettings` um `terminals: DefaultTerminalSettings`, `reports: DefaultReportSettings`.
 *     - `DocumentSnapshot` erweitert `TerminalCableSnapshotExtension`.
 *   device.ts
 *     - `SymbolInstanceObject` um `readonly stripAssignments?: StripAssignments` (terminals.ts; Feld fehlt =
 *       keine Zuordnung, nie leeres Objekt).
 *   wiring.ts
 *     - `WireObject` um `readonly cableCoreId?: EntityId` (fehlt = keine Ader; Spalte `cable_core_id`).
 *   changes.ts
 *     - `EntityTypeMap` erweitert `TerminalCableEntityTypeMap`, `EntityKinds` um `...TerminalCableEntityKinds`.
 *   commands.ts
 *     - `DocumentState` erweitert `TerminalCableStateExtension`.
 *   symbol.ts
 *     - `SymbolTextSources` um `...TerminalCableSymbolTextSources`.
 *   apps/desktop (nur Pflicht-Ergänzungen für Compiler und i18n-Paritätstest): de/en-Schlüssel des neuen
 *     Layers (Gruppe layers.builtin) und der neuen Objektart (Gruppe inspector.title); Platzhalterfälle mit
 *     Kommentar `// M5: T10`. In packages/render nur Platzhalterfälle mit `// M5: T8`.
 *
 * Aufgabe T6 (standards-expert), in EINEM Schritt mit den Regeln und ihren `RuleDefinitions`-Einträgen:
 *   ruleCheck.ts
 *     - `RuleCategories` um `...TerminalCableRuleCategories`, `RuleCodes` um `...TerminalCableRuleCodes`
 *       (am Ende anhängen).
 *
 * Aufgabe T10 (schematic-editor), zusammen mit Menü und Validator in Main:
 *   documentIpc.ts
 *     - `EditorMenuCommands` um `...TerminalCableMenuCommands` (am Ende anhängen).
 *
 * Danach gelten diese Typen unverändert weiter; die Namen bleiben als Bausteine bestehen.
 * Weitere Contract-Änderungen nur durch den architect.
 */

/** Neue Seitenobjektart (nach Integration Teil von `PageObject`). */
export type TerminalCablePageObject = CableDefinitionObject;
export const TerminalCablePageObjectKinds = [
  'cableDefinition',
] as const satisfies readonly TerminalCablePageObject['kind'][];

/** Zusätzlicher mitgelieferter Layer ab M5 (nach Integration Teil von `BuiltinLayerKeys`). */
export const TerminalCableBuiltinLayerKeys = ['cables'] as const;
export type TerminalCableBuiltinLayerKey = (typeof TerminalCableBuiltinLayerKeys)[number];

/**
 * Feste ID des neuen Layers (Migration 6 und „Neu“ legen ihn an). NIE ändern.
 * - `cables`: Standardlayer für Kabeldefinitionslinien und ihre Beschriftung. Vorschlag für das eingefrorene
 *   Literal: Farbe `#000000`, Linienbreite 0,25 mm (25), `sortOrder` 11 (hinter `crossReferences`).
 */
export const TerminalCableBuiltinLayerIds = {
  cables: '00000000-0000-4000-8000-000000000112',
} as const satisfies Readonly<Record<TerminalCableBuiltinLayerKey, EntityId>>;

/** Neue Entitätsarten im ChangeSet (nach Integration Teil von `EntityTypeMap`). */
export interface TerminalCableEntityTypeMap {
  terminalType: TerminalType;
  terminalStrip: TerminalStrip;
  stripEntry: StripEntry;
  terminalBridge: TerminalBridge;
  cableType: CableType;
  cable: Cable;
  cableCore: CableCore;
}

export const TerminalCableEntityKinds = [
  'terminalType',
  'terminalStrip',
  'stripEntry',
  'terminalBridge',
  'cableType',
  'cable',
  'cableCore',
] as const satisfies readonly (keyof TerminalCableEntityTypeMap)[];

/** Ergänzung von `DocumentState` (Implementierung in core, inkrementell gepflegt). */
export interface TerminalCableStateExtension {
  readonly terminalTypes: ReadonlyMap<EntityId, TerminalType>;
  readonly terminalStrips: ReadonlyMap<EntityId, TerminalStrip>;
  readonly stripEntries: ReadonlyMap<EntityId, StripEntry>;
  readonly terminalBridges: ReadonlyMap<EntityId, TerminalBridge>;
  readonly cableTypes: ReadonlyMap<EntityId, CableType>;
  readonly cables: ReadonlyMap<EntityId, Cable>;
  readonly cableCores: ReadonlyMap<EntityId, CableCore>;
  getStripByDevice(deviceId: EntityId): TerminalStrip | undefined;
  /** Einträge einer Leiste nach (`sortIndex`, `id`). */
  getStripEntryIds(stripId: EntityId): readonly EntityId[];
  /** Brücken einer Leiste nach ID. */
  getStripBridgeIds(stripId: EntityId): readonly EntityId[];
  /** Symbolanschlüsse, die dem Eintrag zugeordnet sind, nach (Seite in Seitenbaum-Reihenfolge, Objekt-ID, Anschluss-ID). */
  getStripEntryUsage(entryId: EntityId): readonly StripEntryUsage[];
  getCableByDevice(deviceId: EntityId): Cable | undefined;
  /** Adern eines Kabels nach (`sortIndex`, `id`). */
  getCableCoreIds(cableId: EntityId): readonly EntityId[];
  /** Leitungen mit dieser Ader, nach ID. */
  getCoreWireIds(coreId: EntityId): readonly EntityId[];
  /** Kabeldefinitionslinien eines Kabel-Devices, nach (Seite, ID). */
  getCableDefinitionIds(deviceId: EntityId): readonly EntityId[];
  findTerminalTypeByName(name: string): TerminalType | undefined;
  findCableTypeByName(name: string): CableType | undefined;
}

/** Ergänzung von `DocumentSnapshot` (je Array nach ID sortiert). */
export interface TerminalCableSnapshotExtension {
  readonly terminalTypes: readonly TerminalType[];
  readonly terminalStrips: readonly TerminalStrip[];
  readonly stripEntries: readonly StripEntry[];
  readonly terminalBridges: readonly TerminalBridge[];
  readonly cableTypes: readonly CableType[];
  readonly cables: readonly Cable[];
  readonly cableCores: readonly CableCore[];
}

/** Hilfstyp für Tests/Implementierung bis zur Integration. */
export interface TerminalCableSettingsExtension {
  readonly terminals: TerminalSettings;
  readonly reports: ReportSettings;
}

/**
 * Neue Quelle für Symbol-Textplatzhalter (nach Integration Teil von `SymbolTextSources`):
 * - `strip.entryName`: Bezeichnung der zugeordneten Klemme bzw. des Pins nach `TerminalSettings.labelMode`
 *   (`1` bzw. `-X1:1`; mehrere Pins einer Instanz → durch Komma getrennt in Slot-Reihenfolge; Ebene > 1 einer
 *   mehrstöckigen Darstellung wird nicht angehängt). Ohne Zuordnung → ''.
 */
export const TerminalCableSymbolTextSources = ['strip.entryName'] as const;

/** Neue Regelkategorien (nach Integration Teil von `RuleCategories`). */
export const TerminalCableRuleCategories = ['terminal', 'cable'] as const;

/**
 * Neue Regelcodes (nach Integration Teil von `RuleCodes`). Standard-Schwere in Klammern; fachliche
 * Feineinstufung durch den standards-expert (Unsicheres nie als `error`).
 * - `terminal.notInStrip` (info): Klemmen-, Stift- oder Buchsensymbol ohne Leistenzuordnung. Ziel: Instanz.
 * - `terminal.withoutRepresentation` (info): Klemme/Pin ohne Darstellung (Reserve) – nur gemeldet, wenn
 *   sie verbrückt ist (Brücke auf eine nicht gezeichnete Klemme). Ziel: Leiste (Device-Darstellungen).
 * - `cable.coreUsedTwice` (warning): die Leitungen einer Ader liegen in zwei oder mehr verschiedenen
 *   Leitungskomponenten (über Knoten und gepaarte Unterbrechungsstellen zusammenhängende Leitungen, ADR 0030
 *   Schritt 1). Gezählt werden Komponenten, nicht abgeleitete Verbindungen: Eine Komponente mit mehr als zwei
 *   Endpunkten (T-Abzweig) zerfällt nach der Kettenregel in mehrere Verbindungen und wird nicht gemeldet.
 *   Ziele: Leitungen.
 * - `cable.coreConflict` (warning): eine Verbindung läuft über Leitungen mit verschiedenen Adern. Ziele: Leitungen.
 * - `cable.crossSectionMismatch` (warning): Querschnitt der Leitung gesetzt und ungleich dem der Ader.
 * - `cable.colorMismatch` (info): Farbe der Leitung gesetzt und ungleich der Aderfarbe.
 */
export const TerminalCableRuleCodes = [
  'terminal.notInStrip',
  'terminal.withoutRepresentation',
  'cable.coreUsedTwice',
  'cable.coreConflict',
  'cable.crossSectionMismatch',
  'cable.colorMismatch',
] as const;
export type TerminalCableRuleCode = (typeof TerminalCableRuleCodes)[number];

/**
 * Neue Menübefehle (nach Integration Teil von `EditorMenuCommands`, Aufgabe T10):
 * - `manageTerminalStrips`: Fenster „Klemmenleisten und Stecker“ (Einträge, Reihenfolge, Brücken, Zubehör)
 * - `manageTerminalTypes`: Klemmentypen verwalten
 * - `placeTerminal`: Klemme/Stecker platzieren (Symbolwahl + Leiste)
 * - `manageCables`: Fenster „Kabel“ (Kabel, Adern, Zuordnung)
 * - `manageCableTypes`: Kabeltypen verwalten
 * - `placeCableDefinition`: Kabeldefinitionslinie zeichnen
 * - `assignCableCores`: ausgewählte Leitungen einem Kabel zuordnen
 * - `showReports`: Berichtsfenster (Vorschau Klemmenplan/Kabelplan/Verbindungsliste)
 * - `exportReportPdf`, `exportReportCsv`: Export des im Berichtsfenster gewählten Berichts (T11)
 */
export const TerminalCableMenuCommands = [
  'manageTerminalStrips',
  'manageTerminalTypes',
  'placeTerminal',
  'manageCables',
  'manageCableTypes',
  'placeCableDefinition',
  'assignCableCores',
  'showReports',
  'exportReportPdf',
  'exportReportCsv',
] as const;
export type TerminalCableMenuCommand = (typeof TerminalCableMenuCommands)[number];
