import {
  formatPlcAddress,
  naturalCompareDesignation,
  plcAddressSpace,
  PlcSignalTypeInfo,
} from '@ecad/core';
import type {
  BuildBusNodeList,
  BuildPlcAddressOverview,
  BuildPlcAssignmentList,
  BusNodeListModel,
  Device,
  EntityId,
  PlcAddress,
  PlcAddressArea,
  PlcAddressOverviewModel,
  PlcAddressRow,
  PlcAssignmentGroup,
  PlcAssignmentListModel,
  PlcAssignmentRow,
  PlcChannel,
  PlcModule,
  PlcReportBuildContext,
  PlcSignalType,
  ReportFilter,
  ReportWarning,
} from '@ecad/core';
import { createReportResolver, structureOfDevice, type ReportResolver } from './resolve';

/**
 * Berichtsmodelle M7 (ADR 0039–0043): SPS-Belegungsliste, Adressübersicht, Busteilnehmer. Welches Gerät an
 * welchem Kanal hängt, kommt aus `ctx.plc` (core `computePlcAssignments`); hier wird nichts nachgerechnet.
 */

const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const channelsOf = (ctx: PlcReportBuildContext, moduleId: EntityId): PlcChannel[] =>
  ctx.state.getPlcChannelIds(moduleId).flatMap((id) => ctx.state.plcChannels.get(id) ?? []);

const addressText = (
  ctx: PlcReportBuildContext,
  signalType: PlcSignalType,
  address: PlcAddress | null,
): string => formatPlcAddress(signalType, address, ctx.state.settings.plc.addressStyle);

const stationName = (ctx: PlcReportBuildContext, module: PlcModule): string =>
  module.stationId === null ? '' : (ctx.state.plcStations.get(module.stationId)?.name ?? '');

interface ListedModule {
  readonly module: PlcModule;
  readonly device: Device;
  readonly designation: string;
}

/** Baugruppen in Berichtsreihenfolge der Belegung. */
function listModules(ctx: PlcReportBuildContext, r: ReportResolver): ListedModule[] {
  return ctx.plc.moduleIds.flatMap((id) => {
    const module = ctx.state.plcModules.get(id);
    const device = module === undefined ? undefined : ctx.state.devices.get(module.deviceId);
    return module === undefined || device === undefined
      ? []
      : [{ module, device, designation: r.deviceText(device) }];
  });
}

/** `=A1+S1-A2:0` */
function channelText(ctx: PlcReportBuildContext, r: ReportResolver, channelId: EntityId): string {
  const channel = ctx.state.plcChannels.get(channelId);
  if (channel === undefined) return '';
  const module = ctx.state.plcModules.get(channel.moduleId);
  const device = module === undefined ? undefined : ctx.state.devices.get(module.deviceId);
  return `${device === undefined ? '' : r.deviceText(device)}:${channel.name}`;
}

/**
 * Warnzeilen „doppelte Adresse“, je Konflikt eine. `groupOf` nennt die Gruppe eines Kanals (`null` = nicht
 * im Bericht); die Zeile steht in der Gruppe des ersten Kanals, der im Bericht vorkommt.
 */
function addressWarnings(
  ctx: PlcReportBuildContext,
  r: ReportResolver,
  groupOf: (channelId: EntityId) => string | null,
): Map<string, ReportWarning[]> {
  const out = new Map<string, ReportWarning[]>();
  for (const conflict of ctx.plc.addressConflicts) {
    const group = conflict.channelIds.map(groupOf).find((g) => g !== null);
    if (group === undefined) continue;
    const channel = ctx.state.plcChannels.get(conflict.channelIds[0]);
    const list = out.get(group) ?? [];
    list.push({
      messageKey: 'warnings.plcDuplicateAddress',
      params: {
        address: channel === undefined ? '' : addressText(ctx, channel.signalType, channel.address),
        channels: conflict.channelIds.map((id) => channelText(ctx, r, id)).join(', '),
      },
    });
    out.set(group, list);
  }
  return out;
}

/**
 * `BuildPlcAssignmentList`: Baugruppen mit Kanälen in Modellreihenfolge, Kanäle in Baugruppenreihenfolge.
 * Feldgeräte und Pfad `differing` zur Baugruppe. Warnzeilen: doppelte Adresse, doppelt verdrahteter Kanal.
 */
export const buildPlcAssignmentList: BuildPlcAssignmentList = (
  ctx: PlcReportBuildContext,
  filter?: ReportFilter,
): PlcAssignmentListModel => {
  const r = createReportResolver(ctx);
  const only = filter?.deviceIds === undefined ? null : new Set(filter.deviceIds);
  const listed = listModules(ctx, r).filter(
    (m) =>
      (only === null || only.has(m.device.id)) &&
      ctx.state.getPlcChannelIds(m.module.id).length > 0,
  );
  const shown = new Set(listed.map((m) => m.module.id));
  const conflicts = addressWarnings(ctx, r, (channelId) => {
    const moduleId = ctx.state.plcChannels.get(channelId)?.moduleId;
    return moduleId !== undefined && shown.has(moduleId) ? moduleId : null;
  });

  const groups = listed.map(({ module, device, designation }): PlcAssignmentGroup => {
    const rel = structureOfDevice(device);
    const warnings: ReportWarning[] = [...(conflicts.get(module.id) ?? [])];
    const rows = channelsOf(ctx, module.id).map((channel): PlcAssignmentRow => {
      const assignment = ctx.plc.channels.get(channel.id);
      const representations = assignment?.representations ?? [];
      const wired = representations.filter((p) => p.connected);
      if (wired.length > 1) {
        warnings.push({
          messageKey: 'warnings.plcChannelUsedTwice',
          params: { channel: `${designation}:${channel.name}` },
        });
      }
      const shownAt = wired[0] ?? representations[0];
      const fieldDevices = (assignment?.fieldDevices ?? []).flatMap((f) => {
        const d = ctx.state.devices.get(f.deviceId);
        return d === undefined ? [] : [r.deviceText(d, rel)];
      });
      const pathObjectId =
        ctx.links === true && shownAt !== undefined ? r.pathObjectId(shownAt.objectId) : undefined;
      return {
        channelId: channel.id,
        channel: channel.name,
        address: addressText(ctx, channel.signalType, channel.address),
        tagName: channel.tagName,
        signalType: channel.signalType,
        terminals: channel.terminals,
        signal: channel.signal,
        fieldDevices,
        comment: assignment?.effectiveComment ?? channel.comment,
        pathReference: shownAt === undefined ? '' : r.objectPath(shownAt.objectId, rel),
        ...(pathObjectId === undefined ? {} : { pathObjectId }),
        reserve: representations.length === 0,
      };
    });
    return {
      moduleId: module.id,
      deviceId: device.id,
      functionNodeId: device.functionNodeId,
      locationNodeId: device.locationNodeId,
      designation,
      typeLabel: module.typeLabel,
      station: stationName(ctx, module),
      rack: module.rack,
      slot: module.slot,
      rows,
      warnings,
    };
  });
  return { kind: 'plcAssignmentList', groups };
};

// ---------------------------------------------------------------------------
// Adressübersicht
// ---------------------------------------------------------------------------

interface AddressEntry {
  readonly row: PlcAddressRow;
  /** Kleinste Adresse in Bits; ohne Adresse hinten. */
  readonly start: number;
}

const bitOf = (a: PlcAddress): number => a.byte * 8 + (a.bit ?? 0);

/** Eine Zeile je (Bereich, Breite) einer Baugruppe. */
function addressEntries(ctx: PlcReportBuildContext, listed: ListedModule): AddressEntry[] {
  const buckets = new Map<string, PlcChannel[]>();
  for (const c of channelsOf(ctx, listed.module.id)) {
    const { area, bits } = PlcSignalTypeInfo[c.signalType];
    const key = `${area}/${String(bits)}`;
    const list = buckets.get(key) ?? [];
    list.push(c);
    buckets.set(key, list);
  }
  return [...buckets.values()].flatMap((channels) => {
    const [head] = channels;
    if (head === undefined) return [];
    const addressed = channels.flatMap((c) => c.address ?? []).sort((a, b) => bitOf(a) - bitOf(b));
    const first = addressed[0] ?? null;
    const used = channels.filter((c) => ctx.plc.channels.get(c.id)?.status === 'connected').length;
    const row: PlcAddressRow = {
      moduleId: listed.module.id,
      area: PlcSignalTypeInfo[head.signalType].area,
      from: addressText(ctx, head.signalType, first),
      to: addressText(ctx, head.signalType, addressed.at(-1) ?? null),
      designation: listed.designation,
      station: stationName(ctx, listed.module),
      channelCount: channels.length,
      usedCount: used,
      freeCount: channels.length - used,
    };
    return [{ row, start: first === null ? Number.MAX_SAFE_INTEGER : bitOf(first) }];
  });
}

const areaRank: Readonly<Record<PlcAddressArea, number>> = { input: 0, output: 1 };

/**
 * `BuildPlcAddressOverview`: je Adressraum eine Gruppe (Reihenfolge der Baugruppen), darin Eingänge vor
 * Ausgängen, dann nach Adresse. Warnzeilen: doppelte Adresse.
 */
export const buildPlcAddressOverview: BuildPlcAddressOverview = (
  ctx: PlcReportBuildContext,
): PlcAddressOverviewModel => {
  const r = createReportResolver(ctx);
  const spaces = new Map<EntityId, { name: string; entries: AddressEntry[] }>();
  const spaceOfModule = new Map<EntityId, EntityId>();
  for (const listed of listModules(ctx, r)) {
    const entries = addressEntries(ctx, listed);
    if (entries.length === 0) continue;
    const key = plcAddressSpace(ctx.state, listed.module);
    spaceOfModule.set(listed.module.id, key);
    const space = spaces.get(key) ?? {
      name: ctx.state.plcStations.get(key)?.name ?? listed.designation,
      entries: [],
    };
    space.entries.push(...entries);
    spaces.set(key, space);
  }
  const conflicts = addressWarnings(ctx, r, (channelId) => {
    const moduleId = ctx.state.plcChannels.get(channelId)?.moduleId;
    return moduleId === undefined ? null : (spaceOfModule.get(moduleId) ?? null);
  });
  return {
    kind: 'plcAddressOverview',
    controllers: [...spaces].map(([key, space]) => ({
      name: space.name,
      rows: space.entries
        .sort((a, b) => areaRank[a.row.area] - areaRank[b.row.area] || a.start - b.start)
        .map((e) => e.row),
      warnings: conflicts.get(key) ?? [],
    })),
  };
};

// ---------------------------------------------------------------------------
// Busteilnehmer
// ---------------------------------------------------------------------------

/**
 * `BuildBusNodeList`: Netzwerke natürlich nach Name, Teilnehmer natürlich nach Adresse. Braucht die
 * Belegung nicht (`ctx.plc` wird nicht angefasst). Warnzeilen: doppelte Teilnehmeradresse, leeres Netzwerk.
 */
export const buildBusNodeList: BuildBusNodeList = (
  ctx: PlcReportBuildContext,
): BusNodeListModel => {
  const r = createReportResolver(ctx);
  const { state } = ctx;
  const networks = [...state.busNetworks.values()].sort(
    (a, b) => naturalCompareDesignation(a.name, b.name) || compareIds(a.id, b.id),
  );
  return {
    kind: 'busNodeList',
    networks: networks.map((network) => {
      const rows = state
        .getBusNodeIds(network.id)
        .flatMap((id) => {
          const node = state.busNodes.get(id);
          const device = node === undefined ? undefined : state.devices.get(node.deviceId);
          if (node === undefined || device === undefined) return [];
          const module = state.getPlcModuleByDevice(device.id);
          return [
            {
              deviceId: device.id,
              address: node.address,
              nodeName: node.nodeName,
              designation: r.deviceText(device),
              description: device.description,
              station: module === undefined ? '' : stationName(ctx, module),
            },
          ];
        })
        .sort(
          (a, b) =>
            naturalCompareDesignation(a.address, b.address) ||
            naturalCompareDesignation(a.designation, b.designation) ||
            compareIds(a.deviceId, b.deviceId),
        );
      const warnings: ReportWarning[] = [];
      if (rows.length === 0) warnings.push({ messageKey: 'warnings.emptyNetwork', params: {} });
      const count = new Map<string, number>();
      for (const row of rows) count.set(row.address, (count.get(row.address) ?? 0) + 1);
      for (const [address, n] of count) {
        if (address !== '' && n > 1) {
          warnings.push({ messageKey: 'warnings.duplicateNodeAddress', params: { address } });
        }
      }
      return {
        networkId: network.id,
        name: network.name,
        protocol: network.protocol,
        rows,
        warnings,
      };
    }),
  };
};
