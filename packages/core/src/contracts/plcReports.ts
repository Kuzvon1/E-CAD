import type { EntityId } from './document';
import type { PlcAddressArea, PlcAssignmentModel, PlcSignalType } from './plc';
import type { ReportBuildContext, ReportFilter, ReportWarning } from './reports';

/**
 * Berichte M7 (packages/reports): SPS-Belegungsliste, Adressübersicht, Busteilnehmer. Gleiche Pipeline wie
 * ADR 0032/0036. Integration in `ReportKind` nach plcModel.ts.
 */
export const PlcReportKinds = ['plcAssignmentList', 'plcAddressOverview', 'busNodeList'] as const;
export type PlcReportKind = (typeof PlcReportKinds)[number];

/** `plc` erst beim ersten Zugriff berechnen (wie `connections` in `createReportBuildContext`). */
export interface PlcReportBuildContext extends ReportBuildContext {
  readonly plc: PlcAssignmentModel;
}

export interface PlcAssignmentRow {
  readonly channelId: EntityId;
  readonly channel: string;
  /** In der Schreibweise des Projekts. */
  readonly address: string;
  readonly tagName: string;
  readonly signalType: PlcSignalType;
  readonly terminals: readonly string[];
  readonly signal: string;
  /** Kennzeichen der Feldgeräte, `differing` relativ zur Baugruppe. */
  readonly fieldDevices: readonly string[];
  readonly comment: string;
  /** Pfadreferenz der ersten verdrahteten, sonst der ersten Darstellung; '' = Reserve. */
  readonly pathReference: string;
  /** M15 (optional): Objekt, das `pathReference` nennt, nur mit `ReportBuildContext.links`. */
  readonly pathObjectId?: EntityId | undefined;
  readonly reserve: boolean;
}

export interface PlcAssignmentGroup {
  readonly moduleId: EntityId;
  readonly deviceId: EntityId;
  readonly functionNodeId: EntityId | null;
  readonly locationNodeId: EntityId | null;
  /** Vollständiges Kennzeichen. */
  readonly designation: string;
  readonly typeLabel: string;
  /** '' ohne Station. */
  readonly station: string;
  readonly rack: number;
  readonly slot: number;
  readonly rows: readonly PlcAssignmentRow[];
  readonly warnings: readonly ReportWarning[];
}

/** Baugruppen mit Kanälen in Modellreihenfolge. Warnzeilen: doppelte Adresse, doppelt verdrahteter Kanal. */
export interface PlcAssignmentListModel {
  readonly kind: 'plcAssignmentList';
  readonly groups: readonly PlcAssignmentGroup[];
}

/** Eine Zeile je Baugruppe, Bereich und Breite (digital/analog). */
export interface PlcAddressRow {
  readonly moduleId: EntityId;
  readonly area: PlcAddressArea;
  /** Kleinste und größte vergebene Adresse in Projektschreibweise. */
  readonly from: string;
  readonly to: string;
  readonly designation: string;
  readonly station: string;
  readonly channelCount: number;
  /** Status `connected`. */
  readonly usedCount: number;
  readonly freeCount: number;
}

/** Je Steuerung (Adressraum) eine Gruppe; Zeilen: Eingänge vor Ausgängen, dann nach Byte, Bit. */
export interface PlcAddressOverviewModel {
  readonly kind: 'plcAddressOverview';
  readonly controllers: readonly {
    /** Name der Steuerung; Baugruppe ohne Station: ihr Kennzeichen. */
    readonly name: string;
    readonly rows: readonly PlcAddressRow[];
    readonly warnings: readonly ReportWarning[];
  }[];
}

/** Topologie-Übersicht als Liste: je Netzwerk seine Teilnehmer, natürlich nach Adresse sortiert. */
export interface BusNodeListModel {
  readonly kind: 'busNodeList';
  readonly networks: readonly {
    readonly networkId: EntityId;
    readonly name: string;
    readonly protocol: string;
    readonly rows: readonly {
      readonly deviceId: EntityId;
      readonly address: string;
      readonly nodeName: string;
      readonly designation: string;
      readonly description: string;
      readonly station: string;
    }[];
    readonly warnings: readonly ReportWarning[];
  }[];
}

/** `filter.deviceIds`: Devices der Baugruppen. */
export type BuildPlcAssignmentList = (
  ctx: PlcReportBuildContext,
  filter?: ReportFilter,
) => PlcAssignmentListModel;
export type BuildPlcAddressOverview = (ctx: PlcReportBuildContext) => PlcAddressOverviewModel;
export type BuildBusNodeList = (ctx: PlcReportBuildContext) => BusNodeListModel;
