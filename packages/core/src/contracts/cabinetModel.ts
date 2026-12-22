import type {
  Cabinet,
  CabinetDuct,
  CabinetPartRef,
  CabinetPlacement,
  CabinetRail,
  CabinetSettings,
  CabinetSurface,
  CabinetViewObject,
} from './cabinet';
import type { CabinetReportKind } from './cabinetReports';
import type { EntityId } from './document';

/**
 * Erweiterung des Dokumentmodells für M8 (docs/adr/0045–0050). Getrennt wie plcModel.ts, weil die Zielunionen
 * erschöpfend verwendet werden. Die Integration ist vom architect vorab freigegeben, genau in diesem Umfang
 * (Aufgaben aus docs/plans/M8.md):
 *
 * T1 (core-engine), in EINEM Schritt mit Migration 9:
 *   changes.ts   – `EntityTypeMap` erweitert `CabinetEntityTypeMap`, `EntityKinds` um `...CabinetEntityKinds`
 *                  (am Ende).
 *   commands.ts  – `DocumentState` erweitert `CabinetStateExtension`.
 *   document.ts  – `PageObject` um `| CabinetViewObject`, `PageObjectKinds` um `...CabinetPageObjectKinds`;
 *                  `PageKinds` um `...CabinetPageKinds`; `BuiltinLayerKeys` um `...CabinetBuiltinLayerKeys`,
 *                  `BuiltinIds.layers` um `...CabinetBuiltinLayerIds`; `ProjectSettings` um
 *                  `readonly cabinet: CabinetSettings`, `DefaultProjectSettings` um
 *                  `cabinet: DefaultCabinetSettings`; `DocumentSnapshot` erweitert `CabinetSnapshotExtension`.
 *                  Jeweils am Ende.
 *   In render, reports und desktop nur Platzhalterfälle (`// M8: T<n>`) und Pflicht-i18n.
 *
 * T3 (cabinet-layout): ruleCheck.ts – `RuleCategories` um `...CabinetRuleCategories`, `RuleCodes` um
 *   `...CabinetRuleCodes` (am Ende), `RuleTarget` um `| CabinetRuleTarget`, mit `RuleDefinitions`,
 *   Prüffunktionen und i18n; in desktop nur Platzhalterfälle (`// M8: T8`).
 *
 * T6 (reports-bom): reports.ts – `ReportKinds` um `...CabinetReportKinds`, `ReportColumnKeys` um
 *   `...CabinetReportColumnKeys`; in desktop nur Platzhalterfälle (`// M8: T9`).
 *
 * T8 (schematic-editor): documentIpc.ts – `EditorMenuCommands` um `...CabinetMenuCommands` (am Ende).
 *
 * Neue IPC-Kanäle gibt es nicht: PDF und CSV laufen über `report:export-pdf` und `report:export-csv`.
 * Weitere Contract-Änderungen nur durch den architect.
 */

export interface CabinetEntityTypeMap {
  cabinet: Cabinet;
  cabinetSurface: CabinetSurface;
  cabinetRail: CabinetRail;
  cabinetDuct: CabinetDuct;
  cabinetPlacement: CabinetPlacement;
}

export const CabinetEntityKinds = [
  'cabinet',
  'cabinetSurface',
  'cabinetRail',
  'cabinetDuct',
  'cabinetPlacement',
] as const satisfies readonly (keyof CabinetEntityTypeMap)[];

/** Neue Seitenobjektart. */
export const CabinetPageObjectKinds = [
  'cabinetView',
] as const satisfies readonly CabinetViewObject['kind'][];

/** Neuer Seitentyp „Schaltschrankaufbau“. Ansichten sind auf jeder Seitenart erlaubt. */
export const CabinetPageKinds = ['cabinetLayout'] as const;

/**
 * Neuer mitgelieferter Layer (Migration 9 und „Neu“ legen ihn an). ID NIE ändern. Literal: Farbe `#000000`,
 * Linienbreite 25, `solid`, sichtbar, druckbar, `sortOrder` 12 (hinter `cables`).
 */
export const CabinetBuiltinLayerKeys = ['cabinet'] as const;
export type CabinetBuiltinLayerKey = (typeof CabinetBuiltinLayerKeys)[number];
export const CabinetBuiltinLayerIds = {
  cabinet: '00000000-0000-4000-8000-000000000113',
} as const satisfies Readonly<Record<CabinetBuiltinLayerKey, EntityId>>;

/** Ergänzung von `DocumentState` (inkrementell gepflegt in core). */
export interface CabinetStateExtension {
  readonly cabinets: ReadonlyMap<EntityId, Cabinet>;
  readonly cabinetSurfaces: ReadonlyMap<EntityId, CabinetSurface>;
  readonly cabinetRails: ReadonlyMap<EntityId, CabinetRail>;
  readonly cabinetDucts: ReadonlyMap<EntityId, CabinetDuct>;
  readonly cabinetPlacements: ReadonlyMap<EntityId, CabinetPlacement>;
  /** Schrank genau an diesem Ort (ohne Vererbung). */
  getCabinetByLocation(locationNodeId: EntityId | null): Cabinet | undefined;
  /** Flächen nach (`sortIndex`, `id`). */
  getCabinetSurfaceIds(cabinetId: EntityId): readonly EntityId[];
  /** Schienen einer Fläche nach ID. */
  getCabinetRailIds(surfaceId: EntityId): readonly EntityId[];
  /** Kanäle einer Fläche nach ID. */
  getCabinetDuctIds(surfaceId: EntityId): readonly EntityId[];
  /** Platzierungen auf einer Schiene nach (`offset`, `id`). */
  getRailPlacementIds(railId: EntityId): readonly EntityId[];
  /** Direkt auf der Fläche montierte Bauteile nach ID (ohne die auf Schienen). */
  getSurfacePlacementIds(surfaceId: EntityId): readonly EntityId[];
  getPlacementByDevice(deviceId: EntityId): CabinetPlacement | undefined;
  /** Ansichten einer Fläche nach (Seitenbaum-Reihenfolge, Objekt-ID). */
  getCabinetViewIds(surfaceId: EntityId): readonly EntityId[];
}

/** Ergänzung von `DocumentSnapshot` (je Array nach ID sortiert). */
export interface CabinetSnapshotExtension {
  readonly cabinets: readonly Cabinet[];
  readonly cabinetSurfaces: readonly CabinetSurface[];
  readonly cabinetRails: readonly CabinetRail[];
  readonly cabinetDucts: readonly CabinetDuct[];
  readonly cabinetPlacements: readonly CabinetPlacement[];
}

/** Hilfstyp bis zur Integration. */
export interface CabinetSettingsExtension {
  readonly cabinet: CabinetSettings;
}

/** Spaltenschlüssel (nie umbenennen; Reihenfolge = Standard). Erste Spalte = Gruppe: Schrank. */
export const CabinetReportColumnKeys = {
  cabinetWiringList: [
    'cabinet',
    'position',
    'from',
    'to',
    'number',
    'crossSection',
    'color',
    'estimatedLength',
    'ducts',
    'remark',
  ],
  cabinetLabelList: ['cabinet', 'position', 'kind', 'text', 'description', 'place', 'quantity'],
  cabinetDuctList: [
    'cabinet',
    'position',
    'duct',
    'surface',
    'size',
    'length',
    'wireCount',
    'fill',
    'limit',
    'remark',
  ],
} as const satisfies Readonly<Record<CabinetReportKind, readonly string[]>>;

export const CabinetRuleCategories = ['cabinet'] as const;

/**
 * Neue Regelcodes (Standard-Schwere). Außer `ductOverfilled` = `CabinetIssueCodes` aus cabinetLayout.ts.
 * - `cabinet.overlap` (error; mit Ersatzmaß warning): Bauteile, Kanäle oder Schienen überdecken sich.
 * - `cabinet.outsideSurface` (error): Teil ragt über die Montagefläche hinaus.
 * - `cabinet.beyondRail` (warning): Bauteil ragt über das Schienenende hinaus.
 * - `cabinet.clearance` (warning): Mindestabstand unterschritten.
 * - `cabinet.depthExceeded` (warning): Bauteil tiefer als die Aufbautiefe der Fläche; Bauteiltiefe unbekannt: info.
 *   Ohne Angabe der Aufbautiefe kein Befund.
 * - `cabinet.sizeMissing` (warning): Breite oder Höhe fehlt im Artikel, Ersatzmaß verwendet.
 * - `cabinet.notPlaced` (info): Betriebsmittel am Ort des Schranks ist nicht platziert.
 * - `cabinet.locationMismatch` (warning): platziertes Betriebsmittel gehört nach seinem Ort nicht hierher.
 * - `cabinet.ductOverlap` (warning): Kanäle überdecken sich (Berührung ist erlaubt).
 * - `cabinet.plcSlotOrder` (info): Baugruppen eines Racks liegen nicht in Steckplatzreihenfolge.
 * - `cabinet.ductOverfilled` (warning): Füllgrad über dem eingestellten Grenzwert.
 */
export const CabinetRuleCodes = [
  'cabinet.overlap',
  'cabinet.outsideSurface',
  'cabinet.beyondRail',
  'cabinet.clearance',
  'cabinet.depthExceeded',
  'cabinet.sizeMissing',
  'cabinet.notPlaced',
  'cabinet.locationMismatch',
  'cabinet.ductOverlap',
  'cabinet.plcSlotOrder',
  'cabinet.ductOverfilled',
] as const;
export type CabinetRuleCode = (typeof CabinetRuleCodes)[number];

/** Neues Meldungsziel: Teil im Schrankaufbau; die Oberfläche öffnet das Aufbaufenster. */
export interface CabinetRuleTarget {
  readonly type: 'cabinetPart';
  readonly surfaceId: EntityId;
  readonly part: CabinetPartRef;
}

/**
 * Neue Menübefehle (T8):
 * - `manageCabinets`: Fenster „Schaltschrankaufbau“
 * - `createCabinetLayoutPage`: Aufbauplan-Seite anlegen
 * - `exportCabinetPlanPdf`: alle Seiten der Art `cabinetLayout` als PDF
 */
export const CabinetMenuCommands = [
  'manageCabinets',
  'createCabinetLayoutPage',
  'exportCabinetPlanPdf',
] as const;
export type CabinetMenuCommand = (typeof CabinetMenuCommands)[number];
