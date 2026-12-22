import type { CabinetLayoutModel, CabinetWireKind, CabinetWiringModel } from './cabinetLayout';
import type { EntityId } from './document';
import type { Coord } from './geometry';
import type { ReportBuildContext, ReportWarning } from './reports';
import type { CrossSection, WireColor } from './wiring';

/**
 * Berichte M8 (packages/reports): Verdrahtungsliste, Beschriftungsliste, Kanalbelegung. Gleiche Pipeline wie
 * ADR 0032/0036, eine Gruppe je Schrank (natürlich nach Name). Integration in `ReportKind` nach cabinetModel.ts.
 */
export const CabinetReportKinds = [
  'cabinetWiringList',
  'cabinetLabelList',
  'cabinetDuctList',
] as const;
export type CabinetReportKind = (typeof CabinetReportKinds)[number];

/** Beides erst beim ersten Zugriff berechnen (wie `plc`). */
export interface CabinetReportBuildContext extends ReportBuildContext {
  readonly cabinetLayout: CabinetLayoutModel;
  readonly cabinetWiring: CabinetWiringModel;
}

export interface CabinetReportGroup<Row> {
  readonly cabinetId: EntityId;
  readonly name: string;
  /** Struktur für das Schriftfeld: Ort des Schranks, gemeinsame Funktion oder `null`. */
  readonly functionNodeId: EntityId | null;
  readonly locationNodeId: EntityId | null;
  readonly rows: readonly Row[];
  readonly warnings: readonly ReportWarning[];
}

/**
 * Anschlusstexte mit Kennzeichenmodus `differing` relativ zum Ort des Schranks und zur gemeinsamen Funktion aller
 * Betriebsmittel des Schranks; bei mehreren Funktionen steht die Funktion immer dabei.
 */
export interface CabinetWiringRow {
  readonly kind: CabinetWireKind;
  readonly from: string;
  readonly to: string;
  readonly number: string;
  /** Weitere gezeichnete Nummern, die diese Zeile ersetzt (Potenzialkette). */
  readonly otherNumbers: readonly string[];
  readonly crossSection: CrossSection | null;
  readonly color: WireColor | null;
  /** Geschätzt, `null` = keine Angabe. */
  readonly estimatedLength: Coord | null;
  readonly ductNames: readonly string[];
  readonly crossesSurface: boolean;
  readonly notPlaced: boolean;
  /** Potenzialname bei `potentialLink`/`potential`. */
  readonly potential: string;
}

export interface CabinetWiringListModel {
  readonly kind: 'cabinetWiringList';
  readonly cabinets: readonly CabinetReportGroup<CabinetWiringRow>[];
}

/** Schilderart: Betriebsmittel, Klemme, Leitungsnummer (je Nummer beide Enden). */
export const CabinetLabelKinds = ['device', 'terminal', 'wire'] as const;
export type CabinetLabelKind = (typeof CabinetLabelKinds)[number];

export interface CabinetLabelRow {
  readonly kind: CabinetLabelKind;
  /** Text auf dem Schild. */
  readonly text: string;
  /** Funktionstext bzw. Leistenkennzeichen. */
  readonly description: string;
  /** Fläche und Schiene, z. B. `Montageplatte, TS1`; '' = nicht platziert bzw. Leitung. */
  readonly place: string;
  readonly quantity: number;
}

/** Reihenfolge: Betriebsmittel, Klemmen, Leitungen; je Art in Montagereihenfolge, Leitungen natürlich. */
export interface CabinetLabelListModel {
  readonly kind: 'cabinetLabelList';
  readonly cabinets: readonly CabinetReportGroup<CabinetLabelRow>[];
}

export interface CabinetDuctRow {
  readonly ductId: EntityId;
  readonly name: string;
  readonly surface: string;
  readonly faceWidth: Coord;
  readonly depth: Coord;
  readonly length: Coord;
  readonly wireCount: number;
  readonly unknownDiameterCount: number;
  readonly fillPermille: number;
  readonly limitPercent: number;
  readonly exceeded: boolean;
}

export interface CabinetDuctListModel {
  readonly kind: 'cabinetDuctList';
  readonly cabinets: readonly CabinetReportGroup<CabinetDuctRow>[];
}

export type BuildCabinetWiringList = (ctx: CabinetReportBuildContext) => CabinetWiringListModel;
export type BuildCabinetLabelList = (ctx: CabinetReportBuildContext) => CabinetLabelListModel;
export type BuildCabinetDuctList = (ctx: CabinetReportBuildContext) => CabinetDuctListModel;
