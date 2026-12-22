import type { Cable } from '../contracts/cables';
import type { EntityChange, EntityKind, EntityTypeMap } from '../contracts/changes';
import type { DocumentState } from '../contracts/commands';
import type { Device, SymbolInstanceObject } from '../contracts/device';
import type { EntityId, PageObject } from '../contracts/document';
import {
  PlcLimits,
  type BusNetwork,
  type BusNode,
  type PlcChannel,
  type PlcModule,
  type PlcStation,
} from '../contracts/plc';
import type { ProjectSymbol } from '../contracts/symbol';
import type { TerminalStrip } from '../contracts/terminals';
import { resolvePlcSlots } from '../plc/slots';
import { assignedChannelIds, type PlcIndex, type PlcMaps } from './plcIndex';
import { ValidationFailure } from './primitives';
import type { TerminalCableIndex } from './terminalCableIndex';

/**
 * Referenzen und Invarianten der SPS-/Bus-Entitäten und der Kanalzuordnungen (ADR 0039, 0043, 0044), beim
 * Schreiben (Ende eines ChangeSets, nur betroffene Entitäten) UND beim Laden (alles). Beide Wege prüfen über
 * dieselben Funktionen gegen eine Sicht `PlcView` auf den (End-)Zustand.
 */

/** Beziehungen „Schlüssel → Entitäten“ der Sicht. */
interface Groups {
  stationsByName: PlcStation;
  stationsByController: PlcStation;
  modulesByDevice: PlcModule;
  modulesByStation: PlcModule;
  channelsByModule: PlcChannel;
  networksByName: BusNetwork;
  nodesByNetwork: BusNode;
  nodesByDevice: BusNode;
  instancesByChannel: PageObject;
  stripsByDevice: TerminalStrip;
  cablesByDevice: Cable;
}
type GroupName = keyof Groups;

const GroupDefinitions: {
  readonly [G in GroupName]: {
    readonly kind: EntityKind;
    readonly keys: (value: Groups[G]) => readonly string[];
  };
} = {
  stationsByName: { kind: 'plcStation', keys: (s) => [s.name] },
  stationsByController: {
    kind: 'plcStation',
    keys: (s) => (s.controllerId === null ? [] : [s.controllerId]),
  },
  modulesByDevice: { kind: 'plcModule', keys: (m) => [m.deviceId] },
  modulesByStation: {
    kind: 'plcModule',
    keys: (m) => (m.stationId === null ? [] : [m.stationId]),
  },
  channelsByModule: { kind: 'plcChannel', keys: (c) => [c.moduleId] },
  networksByName: { kind: 'busNetwork', keys: (n) => [n.name] },
  nodesByNetwork: { kind: 'busNode', keys: (n) => [n.networkId] },
  nodesByDevice: { kind: 'busNode', keys: (n) => [n.deviceId] },
  instancesByChannel: { kind: 'pageObject', keys: assignedChannelIds },
  stripsByDevice: { kind: 'terminalStrip', keys: (s) => [s.deviceId] },
  cablesByDevice: { kind: 'cable', keys: (c) => [c.deviceId] },
};

export interface PlcView {
  device(id: EntityId): Device | undefined;
  object(id: EntityId): PageObject | undefined;
  projectSymbol(id: EntityId): ProjectSymbol | undefined;
  station(id: EntityId): PlcStation | undefined;
  module(id: EntityId): PlcModule | undefined;
  channel(id: EntityId): PlcChannel | undefined;
  network(id: EntityId): BusNetwork | undefined;
  node(id: EntityId): BusNode | undefined;
  group<G extends GroupName>(name: G, key: string): readonly Groups[G][];
}

function fail(reason: string, field: string): never {
  throw new ValidationFailure(reason, field);
}

// --- Station, Baugruppe, Kanal ------------------------------------------------------------------

/** Station: Name eindeutig; Steuerung existiert, ist nicht sie selbst, höchstens eine Stufe. */
export function checkStationReferences(station: PlcStation, view: PlcView): void {
  if (view.group('stationsByName', station.name).length > 1) {
    fail('duplicateName', 'plcStation.name');
  }
  if (station.controllerId === null) return;
  if (station.controllerId === station.id) fail('selfController', 'plcStation.controllerId');
  const controller = view.station(station.controllerId);
  if (controller === undefined) fail('unknownReference', 'plcStation.controllerId');
  if (controller.controllerId !== null || view.group('stationsByController', station.id).length) {
    fail('controllerDepth', 'plcStation.controllerId');
  }
}

/** Gelöschte Station: keine Baugruppe und keine dezentrale Station verweist mehr darauf. */
export function checkStationUsage(stationId: EntityId, view: PlcView): void {
  if (view.station(stationId) !== undefined) return;
  if (view.group('stationsByController', stationId).length > 0) fail('inUse', 'plcStation');
  if (view.group('modulesByStation', stationId).length > 0) fail('inUse', 'plcStation');
}

/** Baugruppe: Device existiert und ist nur Baugruppe (nicht Leiste, nicht Kabel); Station existiert. */
export function checkModuleReferences(module: PlcModule, view: PlcView): void {
  if (view.device(module.deviceId) === undefined) fail('unknownReference', 'plcModule.deviceId');
  if (view.group('modulesByDevice', module.deviceId).length > 1) {
    fail('duplicateModule', 'plcModule.deviceId');
  }
  if (view.group('stripsByDevice', module.deviceId).length > 0) {
    fail('deviceIsStrip', 'plcModule.deviceId');
  }
  if (view.group('cablesByDevice', module.deviceId).length > 0) {
    fail('deviceIsCable', 'plcModule.deviceId');
  }
  if (module.stationId !== null && view.station(module.stationId) === undefined) {
    fail('unknownReference', 'plcModule.stationId');
  }
}

/** Kanäle einer (ggf. gelöschten) Baugruppe: Anzahl, Namen und Anschlussbezeichnungen eindeutig. */
export function checkModuleContents(moduleId: EntityId, view: PlcView): void {
  const channels = view.group('channelsByModule', moduleId);
  if (view.module(moduleId) === undefined) {
    if (channels.length > 0) fail('inUse', 'plcModule');
    return;
  }
  if (channels.length > PlcLimits.maxChannelsPerModule) fail('tooMany', 'plcChannel');
  const names = new Set<string>();
  const terminals = new Set<string>();
  for (const c of channels) {
    if (names.has(c.name)) fail('duplicateChannelName', 'plcChannel.name');
    names.add(c.name);
    for (const t of c.terminals) {
      if (terminals.has(t)) fail('duplicateTerminal', 'plcChannel.terminals');
      terminals.add(t);
    }
  }
}

export function checkChannelReferences(channel: PlcChannel, view: PlcView): void {
  if (view.module(channel.moduleId) === undefined) {
    fail('unknownReference', 'plcChannel.moduleId');
  }
}

// --- Netzwerk, Teilnehmer -----------------------------------------------------------------------

/** Netzwerk (ggf. gelöscht): Name eindeutig, Teilnehmerzahl begrenzt, gelöscht ohne Teilnehmer. */
export function checkNetwork(networkId: EntityId, view: PlcView): void {
  const network = view.network(networkId);
  const nodes = view.group('nodesByNetwork', networkId);
  if (network === undefined) {
    if (nodes.length > 0) fail('inUse', 'busNetwork');
    return;
  }
  if (view.group('networksByName', network.name).length > 1) {
    fail('duplicateName', 'busNetwork.name');
  }
  if (nodes.length > PlcLimits.maxNodesPerNetwork) fail('tooMany', 'busNode');
}

/** Teilnehmer: Netzwerk und Device existieren, je Netzwerk höchstens einmal. */
export function checkNodeReferences(node: BusNode, view: PlcView): void {
  if (view.network(node.networkId) === undefined) fail('unknownReference', 'busNode.networkId');
  if (view.device(node.deviceId) === undefined) fail('unknownReference', 'busNode.deviceId');
  const same = view.group('nodesByDevice', node.deviceId);
  if (same.filter((n) => n.networkId === node.networkId).length > 1) {
    fail('duplicateNode', 'busNode.deviceId');
  }
}

/** Gelöschtes Device: weder Baugruppe noch Teilnahme hängt mehr daran. */
export function checkPlcDeviceUsage(deviceId: EntityId, view: PlcView): void {
  if (view.device(deviceId) !== undefined) return;
  if (view.group('modulesByDevice', deviceId).length > 0) fail('inUse', 'device');
  if (view.group('nodesByDevice', deviceId).length > 0) fail('inUse', 'device');
}

// --- Zuordnung Symbolanschluss → Kanal ----------------------------------------------------------

/** Zuordnungs-Invarianten (`PlcChannelAssignments`, plc.ts) einer Instanz. Ohne Feld nichts zu prüfen. */
export function checkChannelAssignments(instance: SymbolInstanceObject, view: PlcView): void {
  const assignments = instance.channelAssignments;
  if (assignments === undefined) return;
  const field = 'pageObject.channelAssignments';
  if (instance.stripAssignments !== undefined) fail('assignmentConflict', field);
  if (instance.deviceId === null) fail('deviceRequired', field);
  if (instance.role !== 'secondary') fail('roleNotAllowed', 'pageObject.role');
  const symbol = view.projectSymbol(instance.symbolId);
  if (symbol === undefined) fail('unknownReference', 'pageObject.symbolId');
  const slots = resolvePlcSlots(symbol.definition);
  if (slots.length === 0) fail('notAChannelSymbol', field);
  const connectionCount = slots.reduce((n, s) => n + s.connectionIds.length, 0);
  if (Object.keys(assignments).length !== connectionCount) fail('channelSlotMismatch', field);

  const used = new Set<EntityId>();
  for (const slot of slots) {
    const refs = slot.connectionIds.map((id) => assignments[id]);
    const channelId = refs[0]?.channelId;
    if (channelId === undefined) fail('channelSlotMismatch', field);
    refs.forEach((ref, k) => {
      if (ref?.channelId !== channelId) fail('channelSlotMismatch', field);
      if (ref.terminal !== k) fail('terminalMismatch', field);
    });
    if (used.has(channelId)) fail('sameChannelTwice', field);
    used.add(channelId);
    const channel = view.channel(channelId);
    if (channel === undefined) fail('unknownReference', field);
    if (channel.signalType !== slot.signalType) fail('signalTypeMismatch', field);
    if (channel.terminals.length !== slot.connectionIds.length) {
      fail('terminalCountMismatch', field);
    }
    if (view.module(channel.moduleId)?.deviceId !== instance.deviceId) {
      fail('deviceMismatch', field);
    }
  }
}

// --- Laden --------------------------------------------------------------------------------------

/** Entitäten, aus denen eine vollständige Sicht entsteht (Laden). */
export interface PlcParts extends PlcMaps {
  readonly devices: ReadonlyMap<EntityId, Device>;
  readonly projectSymbols: ReadonlyMap<EntityId, ProjectSymbol>;
  readonly terminalStrips: ReadonlyMap<EntityId, TerminalStrip>;
  readonly cables: ReadonlyMap<EntityId, Cable>;
}

/** Sicht auf einen vollständigen Zustand; Beziehungen entstehen beim ersten Zugriff. */
export function createPlcPartsView(parts: PlcParts): PlcView {
  const sources: Readonly<Record<GroupName, ReadonlyMap<EntityId, unknown>>> = {
    stationsByName: parts.plcStations,
    stationsByController: parts.plcStations,
    modulesByDevice: parts.plcModules,
    modulesByStation: parts.plcModules,
    channelsByModule: parts.plcChannels,
    networksByName: parts.busNetworks,
    nodesByNetwork: parts.busNodes,
    nodesByDevice: parts.busNodes,
    instancesByChannel: parts.pageObjects,
    stripsByDevice: parts.terminalStrips,
    cablesByDevice: parts.cables,
  };
  const memo = new Map<GroupName, Map<string, unknown[]>>();
  return {
    device: (id) => parts.devices.get(id),
    object: (id) => parts.pageObjects.get(id),
    projectSymbol: (id) => parts.projectSymbols.get(id),
    station: (id) => parts.plcStations.get(id),
    module: (id) => parts.plcModules.get(id),
    channel: (id) => parts.plcChannels.get(id),
    network: (id) => parts.busNetworks.get(id),
    node: (id) => parts.busNodes.get(id),
    group<G extends GroupName>(name: G, key: string): readonly Groups[G][] {
      let groups = memo.get(name);
      if (groups === undefined) {
        groups = new Map();
        memo.set(name, groups);
        const keys = GroupDefinitions[name].keys;
        for (const value of sources[name].values()) {
          for (const k of keys(value as Groups[G])) {
            const list = groups.get(k);
            if (list === undefined) groups.set(k, [value]);
            else list.push(value);
          }
        }
      }
      return (groups.get(key) ?? []) as Groups[G][];
    },
  };
}

/** Vollständige Prüfung beim Laden. */
export function checkAllPlc(parts: PlcParts, index: PlcIndex): void {
  if (parts.plcStations.size > PlcLimits.maxStations) fail('tooMany', 'plcStations');
  if (parts.plcModules.size > PlcLimits.maxModules) fail('tooMany', 'plcModules');
  if (parts.busNetworks.size > PlcLimits.maxNetworks) fail('tooMany', 'busNetworks');
  const view = createPlcPartsView(parts);
  for (const s of parts.plcStations.values()) checkStationReferences(s, view);
  for (const m of parts.plcModules.values()) {
    checkModuleReferences(m, view);
    checkModuleContents(m.id, view);
  }
  for (const c of parts.plcChannels.values()) checkChannelReferences(c, view);
  for (const n of parts.busNetworks.values()) checkNetwork(n.id, view);
  for (const n of parts.busNodes.values()) checkNodeReferences(n, view);
  for (const channelId of index.instancesByChannel.keys()) {
    for (const objectId of index.instancesByChannel.get(channelId) ?? []) {
      const o = view.object(objectId);
      if (o?.kind === 'symbol') checkChannelAssignments(o, view);
    }
  }
}

// --- Prüfung am Ende eines ChangeSets -----------------------------------------------------------

type FinalOf = <K extends EntityKind>(kind: K, id: string) => EntityTypeMap[K] | undefined;
type ByKind = Readonly<Record<EntityKind, ReadonlyMap<string, EntityChange>>>;

/** Sicht auf den Endzustand: Bestand aus den Indizes plus im ChangeSet geschriebene Entitäten. */
function createChangeView(
  state: DocumentState,
  index: PlcIndex,
  terminal: TerminalCableIndex,
  byKind: ByKind,
  finalOf: FinalOf,
): PlcView {
  const one = (id: EntityId | undefined): readonly EntityId[] => (id === undefined ? [] : [id]);
  const existing: Readonly<Record<GroupName, (key: string) => readonly EntityId[]>> = {
    stationsByName: (k) => one(index.stationByName.get(k)),
    stationsByController: (k) => index.stationsByController.get(k) ?? [],
    modulesByDevice: (k) => one(index.moduleByDevice.get(k)),
    modulesByStation: (k) => index.modulesByStation.get(k) ?? [],
    channelsByModule: (k) => index.channelsByModule.get(k) ?? [],
    networksByName: (k) => one(index.networkByName.get(k)),
    nodesByNetwork: (k) => index.nodesByNetwork.get(k) ?? [],
    nodesByDevice: (k) => index.nodesByDevice.get(k) ?? [],
    instancesByChannel: (k) => index.instancesByChannel.get(k) ?? [],
    stripsByDevice: (k) => one(terminal.stripByDevice.get(k)),
    cablesByDevice: (k) => one(terminal.cableByDevice.get(k)),
  };
  /** Im Set geschriebene Entitäten je Beziehung und Schlüssel (Nachher-Zustand). */
  const memo = new Map<GroupName, Map<string, EntityId[]>>();
  const changed = (name: GroupName): Map<string, EntityId[]> => {
    let groups = memo.get(name);
    if (groups !== undefined) return groups;
    groups = new Map();
    memo.set(name, groups);
    const { kind } = GroupDefinitions[name];
    const keys = GroupDefinitions[name].keys as (value: unknown) => readonly string[];
    for (const c of byKind[kind].values()) {
      if (c.after === null) continue;
      for (const k of keys(c.after)) {
        const list = groups.get(k);
        if (list === undefined) groups.set(k, [c.id]);
        else list.push(c.id);
      }
    }
    return groups;
  };
  return {
    device: (id) => finalOf('device', id),
    object: (id) => finalOf('pageObject', id),
    projectSymbol: (id) => finalOf('projectSymbol', id),
    station: (id) => finalOf('plcStation', id),
    module: (id) => finalOf('plcModule', id),
    channel: (id) => finalOf('plcChannel', id),
    network: (id) => finalOf('busNetwork', id),
    node: (id) => finalOf('busNode', id),
    group<G extends GroupName>(name: G, key: string): readonly Groups[G][] {
      const { kind, keys } = GroupDefinitions[name];
      const ids = new Set<EntityId>(existing[name](key));
      for (const id of changed(name).get(key) ?? []) ids.add(id);
      const out: Groups[G][] = [];
      for (const id of ids) {
        const value = finalOf(kind, id) as Groups[G] | undefined;
        if (value !== undefined && keys(value).includes(key)) out.push(value);
      }
      return out;
    },
  };
}

/** Prüft die SPS-/Bus-Invarianten der vom ChangeSet betroffenen Entitäten gegen den Endzustand. */
export function checkPlcChanges(
  state: DocumentState,
  index: PlcIndex,
  terminal: TerminalCableIndex,
  byKind: ByKind,
  finalOf: FinalOf,
  changeIndex: (kind: EntityKind, id: string) => number,
  mark: (index: number, kind: string) => void,
): void {
  const view = createChangeView(state, index, terminal, byKind, finalOf);
  // Jede Prüfung nur einmal, mit der auslösenden Änderung für die Fehlermeldung
  const done = new Set<string>();
  let source: EntityChange | undefined;
  const run = (set: string, id: EntityId, check: () => void): void => {
    const key = `${set}\u0000${id}`;
    if (done.has(key) || source === undefined) return;
    done.add(key);
    mark(changeIndex(source.kind, source.id), source.kind);
    check();
  };
  const instance = (objectId: EntityId): void => {
    run('instance', objectId, () => {
      const o = view.object(objectId);
      if (o?.kind === 'symbol') checkChannelAssignments(o, view);
    });
  };
  const channelInstances = (channelId: EntityId): void => {
    for (const o of view.group('instancesByChannel', channelId)) instance(o.id);
  };
  const contents = (moduleId: EntityId): void => {
    run('moduleContents', moduleId, () => {
      checkModuleContents(moduleId, view);
    });
  };
  const changes = <K extends EntityKind>(
    kind: K,
  ): Iterable<{ id: EntityId; before: EntityTypeMap[K] | null; after: EntityTypeMap[K] | null }> =>
    byKind[kind].values() as unknown as Iterable<{
      id: EntityId;
      before: EntityTypeMap[K] | null;
      after: EntityTypeMap[K] | null;
    }>;
  const each = <K extends EntityKind>(
    kind: K,
    check: (c: {
      id: EntityId;
      before: EntityTypeMap[K] | null;
      after: EntityTypeMap[K] | null;
    }) => void,
  ): void => {
    for (const c of changes(kind)) {
      source = byKind[kind].get(c.id);
      check(c);
    }
  };

  each('plcStation', ({ id, after }) => {
    run('station', id, () => {
      if (after === null) checkStationUsage(id, view);
      else checkStationReferences(after, view);
    });
  });
  each('plcModule', ({ id, after }) => {
    if (after !== null) {
      run('module', id, () => {
        checkModuleReferences(after, view);
      });
      // Device kann gewechselt haben: Darstellungen aller Kanäle erneut prüfen
      for (const c of view.group('channelsByModule', id)) channelInstances(c.id);
    }
    contents(id);
  });
  each('plcChannel', ({ id, before, after }) => {
    if (after !== null) {
      run('channel', id, () => {
        checkChannelReferences(after, view);
      });
      contents(after.moduleId);
    }
    if (before !== null) contents(before.moduleId);
    channelInstances(id);
  });
  each('busNetwork', ({ id }) => {
    run('network', id, () => {
      checkNetwork(id, view);
    });
  });
  each('busNode', ({ id, after }) => {
    if (after === null) return;
    run('node', id, () => {
      checkNodeReferences(after, view);
    });
    run('network', after.networkId, () => {
      checkNetwork(after.networkId, view);
    });
  });
  each('device', ({ id, after }) => {
    if (after !== null) return;
    run('deviceUsage', id, () => {
      checkPlcDeviceUsage(id, view);
    });
  });
  // Leiste oder Kabel an einem Baugruppen-Device
  const owner = ({ after }: { after: TerminalStrip | Cable | null }): void => {
    if (after === null) return;
    run('owner', after.deviceId, () => {
      if (view.group('modulesByDevice', after.deviceId).length > 0) {
        fail('deviceIsModule', 'device');
      }
    });
  };
  each('terminalStrip', owner);
  each('cable', owner);
  each('pageObject', ({ id, after }) => {
    if (after?.kind === 'symbol' && after.channelAssignments !== undefined) instance(id);
  });
  each('projectSymbol', ({ id }) => {
    // Slots können sich geändert haben: alle zugeordneten Instanzen prüfen
    for (const objectId of state.getSymbolUsage(id)) instance(objectId);
  });

  const limits = [
    ['plcStation', state.plcStations.size, PlcLimits.maxStations],
    ['plcModule', state.plcModules.size, PlcLimits.maxModules],
    ['busNetwork', state.busNetworks.size, PlcLimits.maxNetworks],
  ] as const;
  for (const [kind, size, max] of limits) {
    if (byKind[kind].size === 0) continue;
    let delta = 0;
    for (const c of byKind[kind].values()) {
      delta += (c.after === null ? 0 : 1) - (c.before === null ? 0 : 1);
    }
    if (size + delta > max) fail('tooMany', kind);
  }
  mark(-1, '');
}
