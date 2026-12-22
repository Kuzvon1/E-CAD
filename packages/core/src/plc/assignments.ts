import type { DocumentState } from '../contracts/commands';
import type { ConnectivityModel, Net, PinRef } from '../contracts/connectivity';
import type { FunctionKind } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import {
  PlcAssignmentLimits,
  PlcSignalTypeInfo,
  type ComputePlcAssignments,
  type PlcAddressArea,
  type PlcAddressConflict,
  type PlcChannel,
  type PlcChannelAssignment,
  type PlcChannelRepresentation,
  type PlcFieldDevice,
  type PlcModule,
  type PlcSignalType,
  type PlcStation,
} from '../contracts/plc';
import { createNaturalCompare, type NaturalCompare } from '../connectivity/natural';
import { resolvePotentialPaths } from '../rules/connectivityRules';
import { createDeviceDesignationFormatter } from '../rules/deviceDesignation';
import { plcAddressBits, plcAddressSpace, plcOverlapPairs } from './addressSpace';
import { PlcFieldRoles } from './fieldRoles';

/** Kanalbelegung aus den Netzen (ADR 0041). Rein, nichts davon wird gespeichert. */

const cmpId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Vollständiges Kennzeichen je Betriebsmittel, zwischengespeichert ('' ohne Betriebsmittel). */
export function createPlcDesignations(state: DocumentState): (deviceId: EntityId) => string {
  const format = createDeviceDesignationFormatter(
    state.structureNodes,
    state.settings.designationStyle,
    'full',
  );
  const cache = new Map<EntityId, string>();
  return (deviceId) => {
    let s = cache.get(deviceId);
    if (s === undefined) {
      const device = state.devices.get(deviceId);
      s = device === undefined ? '' : format(device);
      cache.set(deviceId, s);
    }
    return s;
  };
}

/**
 * Baugruppen in Berichtsreihenfolge (`PlcAssignmentModel.moduleIds`): Steuerungen nach Name, je Steuerung eigene
 * Baugruppen, dann die der dezentralen Stationen (nach Name), je Station Rack, Steckplatz, Kennzeichen;
 * Baugruppen ohne Station zuletzt nach Kennzeichen.
 */
export function orderPlcModules(
  state: DocumentState,
  nat: NaturalCompare = createNaturalCompare(),
  designation: (deviceId: EntityId) => string = createPlcDesignations(state),
): readonly PlcModule[] {
  const byName = (a: PlcStation, b: PlcStation): number => nat(a.name, b.name) || cmpId(a.id, b.id);
  const byDesignation = (a: PlcModule, b: PlcModule): number =>
    nat(designation(a.deviceId), designation(b.deviceId)) || cmpId(a.id, b.id);
  const modulesOf = (stationId: EntityId): PlcModule[] =>
    state
      .getPlcModuleIds(stationId)
      .flatMap((id) => state.plcModules.get(id) ?? [])
      .sort((a, b) => a.rack - b.rack || a.slot - b.slot || byDesignation(a, b));
  const stations = [...state.plcStations.values()];
  const out: PlcModule[] = [];
  for (const controller of stations.filter((s) => s.controllerId === null).sort(byName)) {
    out.push(...modulesOf(controller.id));
    for (const s of stations.filter((x) => x.controllerId === controller.id).sort(byName)) {
      out.push(...modulesOf(s.id));
    }
  }
  const loose = state.getPlcModuleIds(null).flatMap((id) => state.plcModules.get(id) ?? []);
  out.push(...loose.sort(byDesignation));
  return out;
}

/** Überlappungen je Adressraum und Bereich (`plcOverlapPairs`: nicht jedes Paar, aber jeder betroffene Kanal). */
function addressConflicts(
  state: DocumentState,
  channels: readonly { readonly channel: PlcChannel; readonly module: PlcModule }[],
): PlcAddressConflict[] {
  const areas = new Map<EntityId, PlcAddressArea>();
  const intervals = channels.flatMap(({ channel, module }, rank) => {
    if (channel.address === null) return [];
    const { area } = PlcSignalTypeInfo[channel.signalType];
    areas.set(channel.id, area);
    return [
      {
        channelId: channel.id,
        space: `${plcAddressSpace(state, module)}|${area}`,
        ...plcAddressBits(channel.signalType, channel.address),
        rank,
      },
    ];
  });
  return plcOverlapPairs(intervals).map(([a, b]) => ({
    area: areas.get(a.channelId) ?? 'input',
    channelIds: [a.channelId, b.channelId],
  }));
}

/** Ein Anschluss eines Netzes, an dem ein Feldgerät oder ein Potenzialdurchgang hängt. */
interface NetPin {
  readonly pin: PinRef;
  readonly deviceId: EntityId | null;
  readonly functionKind: FunctionKind;
  /** Netze der Gegenanschlüsse (Potenzialdurchgänge, beide Richtungen). */
  readonly partners: readonly Net[];
}

function createNetPins(
  state: DocumentState,
  connectivity: ConnectivityModel,
): (net: Net) => readonly NetPin[] {
  const cache = new Map<number, readonly NetPin[]>();
  return (net) => {
    let pins = cache.get(net.index);
    if (pins === undefined) {
      const out: NetPin[] = [];
      for (const pin of net.pins) {
        const o = state.pageObjects.get(pin.objectId);
        if (o?.kind !== 'symbol') continue;
        const def = state.projectSymbols.get(o.symbolId)?.definition;
        if (def === undefined) continue;
        const partners: Net[] = [];
        for (const [a, b] of resolvePotentialPaths(def)) {
          const other = a === pin.connectionId ? b : b === pin.connectionId ? a : null;
          const next = other === null ? undefined : connectivity.netOfPin(o.id, other);
          if (next !== undefined) partners.push(next);
        }
        out.push({ pin, deviceId: o.deviceId, functionKind: def.functionKind, partners });
      }
      cache.set(net.index, (pins = out));
    }
    return pins;
  };
}

interface SearchResult {
  readonly fieldDevices: PlcFieldDevice[];
  readonly mismatchedDevices: PlcFieldDevice[];
}

/** Schutz- und Trennorgane: Das Netz dahinter ist weiterhin ein Versorgungsstrang (ADR 0041). */
const SupplyPassKinds: ReadonlySet<FunctionKind> = new Set<FunctionKind>([
  'fuse',
  'fuseDisconnector',
  'circuitBreaker',
  'residualCurrentDevice',
  'residualCurrentBreakerOvercurrent',
  'motorProtectiveSwitch',
  'mainSwitch',
  'loadBreakSwitch',
  'terminalFuse',
]);

/**
 * Versorgungsnetze (Netzindizes): Netze mit direktem Potenzial und alle, die nur durch Schutz- und Trennorgane
 * von ihnen getrennt sind. Sie werden nie durchsucht. Durch Taster und Kontakte reicht die Sperre nicht.
 */
function supplyNets(
  connectivity: ConnectivityModel,
  pinsOf: (net: Net) => readonly NetPin[],
): ReadonlySet<number> {
  const queue = connectivity.nets.filter((n) => n.potentialIds.length > 0);
  const found = new Set<number>(queue.map((n) => n.index));
  for (let net = queue.pop(); net !== undefined; net = queue.pop()) {
    for (const p of pinsOf(net)) {
      if (!SupplyPassKinds.has(p.functionKind)) continue;
      for (const next of p.partners) {
        if (found.has(next.index)) continue;
        found.add(next.index);
        queue.push(next);
      }
    }
  }
  return found;
}

/** Breitensuche ab den Netzen eines Kanals; die kleinste Entfernung mit passendem Gerät gewinnt. */
function search(
  signalType: PlcSignalType,
  start: readonly Net[],
  ownObjects: ReadonlySet<EntityId>,
  pinsOf: (net: Net) => readonly NetPin[],
  supply: ReadonlySet<number>,
): SearchResult {
  const visited = new Set<number>(start.map((n) => n.index));
  let level = start.filter((n) => !supply.has(n.index));
  /** Ein Gerät ohne eindeutige Funktion erklärt das Signal: dann ist nichts „unpassend“. */
  let unknownDevice = false;
  const mismatched = new Map<EntityId, PlcFieldDevice>();
  for (let hops = 0; level.length > 0 && hops <= PlcAssignmentLimits.maxHops; hops++) {
    const matching = new Map<EntityId, PlcFieldDevice>();
    const next: Net[] = [];
    for (const net of [...level].sort((a, b) => a.index - b.index)) {
      for (const p of pinsOf(net)) {
        if (ownObjects.has(p.pin.objectId)) continue;
        for (const n of p.partners) {
          if (visited.has(n.index)) continue;
          visited.add(n.index);
          if (!supply.has(n.index)) next.push(n);
        }
        if (p.functionKind === 'blackBox') unknownDevice = true;
        const role = PlcFieldRoles[p.functionKind];
        if (role === null || p.deviceId === null) continue;
        const found = { deviceId: p.deviceId, pin: p.pin, functionKind: p.functionKind, hops };
        if (role.includes(signalType)) {
          if (!matching.has(p.deviceId)) matching.set(p.deviceId, found);
        } else if (
          // Ein am Ausgang nur durchlaufenes Schaltglied ist nicht unpassend.
          !(signalType === 'digitalOutput' && p.partners.length > 0) &&
          // Ein Eingang liest auch Spulen und Meldegeräte zurück bzw. hat sie parallel.
          !(signalType === 'digitalInput' && role.includes('digitalOutput'))
        ) {
          if (!mismatched.has(p.deviceId)) mismatched.set(p.deviceId, found);
        }
      }
    }
    if (matching.size > 0) {
      return { fieldDevices: [...matching.values()], mismatchedDevices: [] };
    }
    level = next;
  }
  return { fieldDevices: [], mismatchedDevices: unknownDevice ? [] : [...mismatched.values()] };
}

export const computePlcAssignments: ComputePlcAssignments = (state, connectivity) => {
  const nat = createNaturalCompare();
  const designation = createPlcDesignations(state);
  const modules = orderPlcModules(state, nat, designation);
  const pinsOf = createNetPins(state, connectivity);
  let supplied: ReadonlySet<number> | undefined;
  const byDesignation = (a: PlcFieldDevice, b: PlcFieldDevice): number =>
    nat(designation(a.deviceId), designation(b.deviceId)) || cmpId(a.deviceId, b.deviceId);
  const ordered: { channel: PlcChannel; module: PlcModule }[] = [];
  const channels = new Map<EntityId, PlcChannelAssignment>();

  for (const module of modules) {
    for (const channelId of state.getPlcChannelIds(module.id)) {
      const channel = state.plcChannels.get(channelId);
      if (channel === undefined) continue;
      ordered.push({ channel, module });
      const representations = new Map<EntityId, PlcChannelRepresentation>();
      const nets = new Map<number, Net>();
      for (const usage of state.getPlcChannelUsage(channelId)) {
        const o = state.pageObjects.get(usage.objectId);
        if (o === undefined) continue;
        const net = connectivity.netOfPin(usage.objectId, usage.connectionId);
        if (net !== undefined) nets.set(net.index, net);
        representations.set(o.id, {
          objectId: o.id,
          pageId: o.pageId,
          connected: net !== undefined || representations.get(o.id)?.connected === true,
        });
      }
      const channelNets = [...nets.values()];
      const reps = [...representations.values()];
      const { fieldDevices, mismatchedDevices } = search(
        channel.signalType,
        channelNets,
        new Set(representations.keys()),
        pinsOf,
        channelNets.length === 0 ? new Set() : (supplied ??= supplyNets(connectivity, pinsOf)),
      );
      fieldDevices.sort(byDesignation);
      mismatchedDevices.sort(byDesignation);
      const supply = new Set<EntityId>();
      for (const net of channelNets) {
        for (const id of [...net.potentialIds, ...net.propagatedPotentialIds]) {
          const type = state.potentials.get(id)?.type;
          if (type === 'L' || type === 'DCPlus') supply.add(id);
        }
      }
      const first = fieldDevices[0];
      channels.set(channelId, {
        channelId,
        moduleId: module.id,
        status:
          reps.length === 0 ? 'reserve' : reps.some((r) => r.connected) ? 'connected' : 'placed',
        representations: reps,
        fieldDevices,
        mismatchedDevices,
        supplyPotentialIds: [...supply].sort(cmpId),
        effectiveComment:
          channel.comment !== ''
            ? channel.comment
            : first === undefined
              ? ''
              : (state.devices.get(first.deviceId)?.description ?? ''),
      });
    }
  }

  return {
    revision: state.revision,
    moduleIds: modules.map((m) => m.id),
    channels,
    addressConflicts: addressConflicts(state, ordered),
  };
};
