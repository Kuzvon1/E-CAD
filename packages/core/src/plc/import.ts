import type { EntityChange } from '../contracts/changes';
import type { Command, DocumentState } from '../contracts/commands';
import type { Device } from '../contracts/device';
import type { EntityId, StructureAspect, StructureNode } from '../contracts/document';
import {
  PlcFunctionSignalTypes,
  PlcLimits,
  PlcSignalTypeInfo,
  type BusNetwork,
  type BusNode,
  type PlcChannel,
  type PlcModule,
  type PlcSignalType,
  type PlcStation,
} from '../contracts/plc';
import type {
  CreatePlcImportCommand,
  PlanPlcImport,
  PlcExchangeChannel,
  PlcExchangeDesignation,
  PlcExchangeModel,
  PlcExchangeModule,
  PlcExchangeStation,
  PlcImportItem,
  PlcImportMode,
} from '../contracts/plcExchange';
import { ChangeBuilder } from '../commands/builder';
import { err, ok } from '../result';
import { getElectricalObjectIds } from '../rules/discipline';
import { formatDesignation, type DesignationNode } from '../rules/designation';
import { structureChainCodes } from '../rules/deviceDesignation';
import { plcAddressBits, plcOverlapPairs } from './addressSpace';
import { validatePlcExchange } from './exchangeValidate';
import { formatPlcAddress } from './address';

/**
 * Übernahme eines Austauschmodells ins Projekt (ADR 0042): Abgleich über Namen, gelöscht wird nie. Vorschau und
 * Befehl laufen durch dieselbe Funktion (`analyse`).
 */

type Change = PlcImportItem['changes'][number];
type Entity = PlcImportItem['entity'];

const SignalCode: Readonly<Record<PlcSignalType, string>> = {
  digitalInput: 'DI',
  digitalOutput: 'DO',
  analogInput: 'AI',
  analogOutput: 'AO',
};

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);

interface Analysis {
  readonly items: PlcImportItem[];
  readonly unchangedCount: number;
  readonly changes: EntityChange[];
}

/** Strukturknoten über Codeketten finden und bei Bedarf anlegen (der `ChangeBuilder` führt sie nicht). */
function createStructure(state: DocumentState, generateId: () => EntityId) {
  const key = (aspect: StructureAspect, parentId: EntityId | null, code: string): string =>
    JSON.stringify([aspect, parentId, code]);
  const byKey = new Map<string, EntityId>();
  const sortOrders = new Map<string, number>();
  const orderKey = (n: Pick<StructureNode, 'aspect' | 'parentId'>): string =>
    `${n.aspect}|${n.parentId ?? ''}`;
  for (const n of state.structureNodes.values()) {
    byKey.set(key(n.aspect, n.parentId, n.code), n.id);
    sortOrders.set(orderKey(n), Math.max(sortOrders.get(orderKey(n)) ?? 0, n.sortOrder));
  }
  const changes: EntityChange[] = [];
  return {
    changes,
    /** `undefined`: ein Knoten fehlt und `create` ist aus. Leere Kette → `null`. */
    resolve(
      aspect: StructureAspect,
      codes: readonly string[],
      create: boolean,
    ): EntityId | null | undefined {
      let parentId: EntityId | null = null;
      for (const code of codes) {
        let id = byKey.get(key(aspect, parentId, code));
        if (id === undefined) {
          if (!create) return undefined;
          id = generateId();
          const order = orderKey({ aspect, parentId });
          const sortOrder = (sortOrders.get(order) ?? 0) + 10;
          sortOrders.set(order, sortOrder);
          const node: StructureNode = {
            id,
            aspect,
            parentId,
            code,
            description: '',
            sortOrder,
          };
          changes.push({ kind: 'structureNode', id, before: null, after: node });
          byKey.set(key(aspect, parentId, code), id);
        }
        parentId = id;
      }
      return parentId;
    },
  };
}

function analyse(
  state: DocumentState,
  model: PlcExchangeModel,
  mode: PlcImportMode,
  generateId: () => EntityId,
): Analysis {
  const add = mode === 'addAndUpdate';
  // Kanäle, Baugruppen und Teilnehmer werden aus den Indizes des Zustands gelesen, nicht aus dem Entwurf: Der
  // Abgleich fragt nie nach etwas, das er selbst angelegt hat, und bleibt so auch bei 10 000 Kanälen linear.
  const b = new ChangeBuilder(state);
  const structure = createStructure(state, generateId);
  const items: PlcImportItem[] = [];
  let unchangedCount = 0;
  const report = (
    action: PlcImportItem['action'],
    entity: Entity,
    label: string,
    changes: readonly Change[] = [],
    reason: string | null = null,
  ): void => {
    items.push({ action, entity, label, changes, reason });
  };
  /** Ergebnis eines vorhandenen Eintrags: geändert oder unverändert. */
  const settle = (entity: Entity, label: string, changes: readonly Change[]): void => {
    if (changes.length === 0) unchangedCount++;
    else report('update', entity, label, changes);
  };
  const diff = (out: Change[], field: string, before: string, after: string): boolean => {
    if (before === after) return false;
    out.push({ field, before, after });
    return true;
  };

  const style = state.settings.designationStyle;
  const label = (d: PlcExchangeDesignation): string => {
    const chain: DesignationNode[] = [
      ...d.functionCodes.map((code): DesignationNode => ({ aspect: 'function', code })),
      ...d.locationCodes.map((code): DesignationNode => ({ aspect: 'location', code })),
    ];
    return `${formatDesignation(chain, style)}-${d.productCode}`;
  };
  const deviceKey = (fn: EntityId | null, loc: EntityId | null, code: string): string =>
    JSON.stringify([fn, loc, code]);
  const devices = new Map<string, Device>();
  for (const d of state.devices.values()) {
    if (d.productCode !== '') {
      devices.set(deviceKey(d.functionNodeId, d.locationNodeId, d.productCode), d);
    }
  }
  const findDevice = (d: PlcExchangeDesignation): Device | undefined => {
    const fn = structure.resolve('function', d.functionCodes, false);
    const loc = structure.resolve('location', d.locationCodes, false);
    if (fn === undefined || loc === undefined) return undefined;
    const found = devices.get(deviceKey(fn, loc, d.productCode));
    return found === undefined ? undefined : (b.device(found.id) ?? found);
  };
  const createDevice = (d: PlcExchangeDesignation, description: string): Device => {
    const functionNodeId = structure.resolve('function', d.functionCodes, true) ?? null;
    const locationNodeId = structure.resolve('location', d.locationCodes, true) ?? null;
    const device: Device = {
      id: generateId(),
      functionNodeId,
      locationNodeId,
      productCode: d.productCode,
      description,
      properties: {},
    };
    b.putDevice(device);
    devices.set(deviceKey(functionNodeId, locationNodeId, d.productCode), device);
    return device;
  };

  /** Vermerkt die seit `known` angelegten Strukturknoten (`=A2`, `+M9`). */
  const noteStructure = (out: Change[], known: number): void => {
    const codes = structure.changes
      .slice(known)
      .flatMap((c) =>
        c.kind === 'structureNode' && c.after !== null
          ? [formatDesignation([{ aspect: c.after.aspect, code: c.after.code }], style)]
          : [],
      );
    if (codes.length > 0) out.push({ field: 'newStructure', before: '', after: codes.join(', ') });
  };

  // --- Stationen -------------------------------------------------------------------------------
  const stationByName = new Map<string, PlcStation>();
  for (const s of state.plcStations.values()) stationByName.set(s.name, s);
  const inFile = new Map(model.stations.filter((s) => s.name !== '').map((s) => [s.name, s]));
  const createStation = (name: string, description: string): PlcStation => {
    const station: PlcStation = { id: generateId(), name, description, controllerId: null };
    b.put('plcStation', station);
    stationByName.set(name, station);
    return station;
  };
  const added = new Set<string>();
  if (add) {
    for (const s of inFile.values()) {
      if (stationByName.has(s.name)) continue;
      createStation(s.name, s.description ?? '');
      added.add(s.name);
      report('add', 'station', s.name);
    }
    // Die CSV lässt Steuerungen ohne Baugruppen weg: dann leer anlegen.
    for (const s of inFile.values()) {
      if (s.controller === null || stationByName.has(s.controller)) continue;
      createStation(s.controller, '');
      added.add(s.controller);
      report('add', 'station', s.controller);
    }
  }
  const nameOfStation = (id: EntityId | null): string =>
    id === null ? '' : (b.get('plcStation', id)?.name ?? '');
  const hasSubordinates = (id: EntityId): boolean =>
    b.all('plcStation', (s) => s.controllerId === id).length > 0;
  const applyStation = (s: PlcExchangeStation): void => {
    const current = stationByName.get(s.name);
    if (current === undefined) {
      report('skip', 'station', s.name, [], 'notInProject');
      return;
    }
    const station = b.get('plcStation', current.id) ?? current;
    const changes: Change[] = [];
    let next: PlcStation = station;
    if (
      s.description !== undefined &&
      diff(changes, 'description', station.description, s.description)
    ) {
      next = { ...next, description: s.description };
    }
    if (s.controller !== nameOfStation(station.controllerId) && s.controller !== station.name) {
      const target = s.controller === null ? null : stationByName.get(s.controller);
      const controller =
        target === null || target === undefined ? target : b.get('plcStation', target.id);
      if (controller === undefined && s.controller !== null) {
        report('conflict', 'station', s.name, [], 'unknownController');
      } else if (
        controller !== null &&
        controller !== undefined &&
        (controller.controllerId !== null || hasSubordinates(station.id))
      ) {
        report('conflict', 'station', s.name, [], 'invalidController');
      } else {
        diff(changes, 'controller', nameOfStation(station.controllerId), s.controller ?? '');
        next = { ...next, controllerId: controller?.id ?? null };
      }
    }
    b.put('plcStation', next);
    if (!added.has(s.name)) settle('station', s.name, changes);
  };
  // Erst Zuordnungen lösen, dann setzen, damit ein Rollentausch nicht an der Zwischenstufe scheitert.
  const stationsInFile = [...inFile.values()];
  for (const s of stationsInFile.filter((x) => x.controller === null)) applyStation(s);
  for (const s of stationsInFile.filter((x) => x.controller !== null)) applyStation(s);

  /** Kanäle mit neuer oder geänderter Adresse → Index ihres Eintrags (für den Vermerk „doppelt“). */
  const addressed = new Map<EntityId, number>();
  const moduleLabels = new Map<EntityId, string>();

  // --- Baugruppen und Kanäle -------------------------------------------------------------------
  const seenModules = new Set<EntityId>();
  const onlyPlcSymbols = (deviceId: EntityId): boolean =>
    getElectricalObjectIds(state, deviceId).every((id) => {
      const o = state.pageObjects.get(id);
      if (o?.kind !== 'symbol') return true;
      const kind = b.symbol(o.symbolId)?.definition.functionKind;
      return kind !== undefined && (kind in PlcFunctionSignalTypes || kind === 'plcPowerSupply');
    });

  const newChannel = (
    moduleId: EntityId,
    c: PlcExchangeChannel,
    sortIndex: number,
  ): PlcChannel => ({
    id: generateId(),
    moduleId,
    sortIndex,
    name: c.name,
    signalType: c.signalType,
    address: c.address,
    tagName: c.tagName,
    comment: c.comment,
    signal: c.signal,
    terminals: c.terminals,
  });

  const applyChannels = (module: PlcModule, moduleLabel: string, m: PlcExchangeModule): void => {
    moduleLabels.set(module.id, moduleLabel);
    const existing = state
      .getPlcChannelIds(module.id)
      .flatMap((id) => state.plcChannels.get(id) ?? []);
    const byName = new Map(existing.map((c) => [c.name, c]));
    interface Planned {
      readonly before: PlcChannel | undefined;
      readonly file: PlcExchangeChannel;
      readonly changes: Change[];
    }
    const planned: Planned[] = [];
    const style = state.settings.plc.addressStyle;
    for (const c of m.channels) {
      const channelLabel = `${moduleLabel}:${c.name}`;
      const before = byName.get(c.name);
      if (before === undefined) {
        if (add) planned.push({ before, file: c, changes: [] });
        else report('skip', 'channel', channelLabel, [], 'notInProject');
        continue;
      }
      const changes: Change[] = [];
      diff(changes, 'signalType', SignalCode[before.signalType], SignalCode[c.signalType]);
      diff(
        changes,
        'address',
        formatPlcAddress(before.signalType, before.address, style),
        formatPlcAddress(c.signalType, c.address, style),
      );
      diff(changes, 'tagName', before.tagName, c.tagName);
      diff(changes, 'comment', before.comment, c.comment);
      diff(changes, 'signal', before.signal, c.signal);
      if (!sameList(before.terminals, c.terminals)) {
        changes.push({
          field: 'terminals',
          before: before.terminals.join(', '),
          after: c.terminals.join(', '),
        });
      }
      if (
        (before.signalType !== c.signalType || before.terminals.length !== c.terminals.length) &&
        state.getPlcChannelUsage(before.id).length > 0
      ) {
        report('conflict', 'channel', channelLabel, changes, 'channelInUse');
        continue;
      }
      planned.push({ before, file: c, changes });
    }

    // Anschlüsse müssen im Endzustand je Baugruppe eindeutig sein; betroffene Zeilen fallen heraus.
    for (;;) {
      const terminals = new Map<string, readonly string[]>(
        existing.map((c) => [c.name, c.terminals]),
      );
      for (const p of planned) terminals.set(p.file.name, p.file.terminals);
      const uses = new Map<string, number>();
      for (const list of terminals.values()) {
        for (const t of list) uses.set(t, (uses.get(t) ?? 0) + 1);
      }
      const clash = planned.findIndex(
        (p) =>
          (p.before === undefined || !sameList(p.before.terminals, p.file.terminals)) &&
          p.file.terminals.some((t) => (uses.get(t) ?? 0) > 1),
      );
      if (clash < 0) break;
      const [p] = planned.splice(clash, 1);
      if (p !== undefined) {
        report(
          'conflict',
          'channel',
          `${moduleLabel}:${p.file.name}`,
          p.changes,
          'duplicateTerminal',
        );
      }
    }

    // Vorhandene und neue Kanäle zusammen dürfen die Grenze je Baugruppe nicht überschreiten.
    let total = existing.length;
    for (let i = 0; i < planned.length; i++) {
      const p = planned[i];
      if (p === undefined || p.before !== undefined) continue;
      if (total < PlcLimits.maxChannelsPerModule) {
        total++;
        continue;
      }
      report('conflict', 'channel', `${moduleLabel}:${p.file.name}`, [], 'tooManyChannels');
      planned.splice(i--, 1);
    }

    let sortIndex = existing.reduce((max, c) => Math.max(max, c.sortIndex), 0);
    for (const p of planned) {
      const channelLabel = `${moduleLabel}:${p.file.name}`;
      if (p.before === undefined) {
        sortIndex += PlcLimits.sortIndexStep;
        const channel = newChannel(module.id, p.file, sortIndex);
        b.put('plcChannel', channel);
        report('add', 'channel', channelLabel);
        addressed.set(channel.id, items.length - 1);
        continue;
      }
      settle('channel', channelLabel, p.changes);
      if (p.changes.length === 0) continue;
      const after: PlcChannel = {
        ...newChannel(module.id, p.file, p.before.sortIndex),
        id: p.before.id,
      };
      b.put('plcChannel', after);
      if (p.changes.some((c) => c.field === 'address' || c.field === 'signalType')) {
        addressed.set(after.id, items.length - 1);
      }
      if (!sameList(p.before.terminals, after.terminals)) {
        for (const id of new Set(state.getPlcChannelUsage(after.id).map((u) => u.objectId))) {
          const o = b.instance(id);
          if (o === undefined) continue;
          const names: Record<string, string> = { ...o.connectionNames };
          for (const [connectionId, ref] of Object.entries(o.channelAssignments ?? {})) {
            const name = after.terminals[ref.terminal];
            if (ref.channelId === after.id && name !== undefined) names[connectionId] = name;
          }
          b.putObject({ ...o, connectionNames: names });
        }
      }
    }
    const listed = new Set(m.channels.map((c) => c.name));
    for (const c of existing) {
      if (!listed.has(c.name)) report('missingInFile', 'channel', `${moduleLabel}:${c.name}`);
    }
  };

  for (const s of model.stations) {
    for (const m of s.modules) {
      const moduleLabel = label(m.designation);
      const station = s.name === '' ? undefined : stationByName.get(s.name);
      let device = findDevice(m.designation);
      let module: PlcModule | undefined =
        device === undefined ? undefined : state.getPlcModuleByDevice(device.id);
      if (module === undefined) {
        if (
          device !== undefined &&
          (state.getStripByDevice(device.id) !== undefined ||
            state.getCableByDevice(device.id) !== undefined ||
            !onlyPlcSymbols(device.id))
        ) {
          report('conflict', 'module', moduleLabel, [], 'notAModule');
          continue;
        }
        if (!add) {
          report('skip', 'module', moduleLabel, [], 'notInProject');
          continue;
        }
        const notes: Change[] = [];
        if (device === undefined) {
          const known = structure.changes.length;
          device = createDevice(m.designation, m.description ?? '');
          noteStructure(notes, known);
        } else if (
          // Ein vorhandener Funktionstext wird nie durch „leer“ ersetzt, jede Änderung steht in der Vorschau.
          m.description !== undefined &&
          m.description !== '' &&
          diff(notes, 'description', device.description, m.description)
        ) {
          b.putDevice({ ...device, description: m.description });
        }
        module = {
          id: generateId(),
          deviceId: device.id,
          stationId: station?.id ?? null,
          rack: m.rack,
          slot: m.slot,
          typeLabel: m.typeLabel ?? '',
        };
        b.put('plcModule', module);
        seenModules.add(module.id);
        report('add', 'module', moduleLabel, notes);
        applyChannels(module, moduleLabel, m);
        continue;
      }
      seenModules.add(module.id);
      const changes: Change[] = [];
      let next: PlcModule = module;
      if (
        device !== undefined &&
        m.description !== undefined &&
        m.description !== '' &&
        diff(changes, 'description', device.description, m.description)
      ) {
        b.putDevice({ ...device, description: m.description });
      }
      // Fehlt die Station im Projekt (nur ändern), bleibt die Zuordnung, wie sie ist.
      if (s.name === '' || station !== undefined) {
        const stationId = station?.id ?? null;
        if (diff(changes, 'station', nameOfStation(module.stationId), s.name)) {
          next = { ...next, stationId };
        }
      }
      if (diff(changes, 'rack', String(module.rack), String(m.rack)))
        next = { ...next, rack: m.rack };
      if (diff(changes, 'slot', String(module.slot), String(m.slot)))
        next = { ...next, slot: m.slot };
      if (m.typeLabel !== undefined && diff(changes, 'typeLabel', module.typeLabel, m.typeLabel)) {
        next = { ...next, typeLabel: m.typeLabel };
      }
      b.put('plcModule', next);
      settle('module', moduleLabel, changes);
      applyChannels(next, moduleLabel, m);
    }
  }
  function deviceLabel(deviceId: EntityId): string {
    const d = state.devices.get(deviceId);
    return d === undefined
      ? ''
      : label({
          functionCodes: structureChainCodes(d.functionNodeId, state.structureNodes),
          locationCodes: structureChainCodes(d.locationNodeId, state.structureNodes),
          productCode: d.productCode,
        });
  }
  for (const module of state.plcModules.values()) {
    if (!seenModules.has(module.id)) {
      report('missingInFile', 'module', deviceLabel(module.deviceId));
    }
  }
  // CSV (ohne Netze) nennt Stationen ohne Baugruppen nie.
  const usedAsController = new Set(model.stations.map((s) => s.controller));
  for (const s of state.plcStations.values()) {
    if (inFile.has(s.name) || usedAsController.has(s.name)) continue;
    if (model.networks !== undefined || state.getPlcModuleIds(s.id).length > 0) {
      report('missingInFile', 'station', s.name);
    }
  }

  /** Nennt an neuen bzw. umadressierten Kanälen, mit welchem Kanal sie sich nach dem Import überschneiden. */
  function noteDuplicateAddresses(): void {
    if (addressed.size === 0) return;
    const channels = b.all('plcChannel');
    const byId = new Map(channels.map((c) => [c.id, c]));
    const intervals = channels.flatMap((c, rank) => {
      const module = b.get('plcModule', c.moduleId);
      if (c.address === null || module === undefined) return [];
      const space =
        module.stationId === null
          ? module.id
          : (b.get('plcStation', module.stationId)?.controllerId ?? module.stationId);
      return [
        {
          channelId: c.id,
          space: `${space}|${PlcSignalTypeInfo[c.signalType].area}`,
          ...plcAddressBits(c.signalType, c.address),
          rank,
        },
      ];
    });
    const channelLabel = (id: EntityId): string => {
      const c = byId.get(id);
      const module = c === undefined ? undefined : b.get('plcModule', c.moduleId);
      if (c === undefined || module === undefined) return '';
      return `${moduleLabels.get(module.id) ?? deviceLabel(module.deviceId)}:${c.name}`;
    };
    const noted = new Set<EntityId>();
    const note = (id: EntityId, other: EntityId): void => {
      const index = addressed.get(id);
      const item = index === undefined ? undefined : items[index];
      const c = byId.get(id);
      if (index === undefined || item === undefined || c === undefined || noted.has(id)) return;
      noted.add(id);
      const address = formatPlcAddress(c.signalType, c.address, state.settings.plc.addressStyle);
      items[index] = {
        ...item,
        changes: [
          ...item.changes,
          { field: 'duplicateAddress', before: '', after: `${address} ↔ ${channelLabel(other)}` },
        ],
      };
    };
    for (const [a, c] of plcOverlapPairs(intervals)) {
      note(a.channelId, c.channelId);
      note(c.channelId, a.channelId);
    }
  }

  // --- Netzwerke -------------------------------------------------------------------------------
  if (model.networks !== undefined) {
    const byName = new Map<string, BusNetwork>();
    for (const n of state.busNetworks.values()) byName.set(n.name, n);
    for (const n of model.networks) {
      const current = byName.get(n.name);
      let network: BusNetwork;
      if (current === undefined) {
        if (!add) {
          report('skip', 'network', n.name, [], 'notInProject');
          continue;
        }
        network = {
          id: generateId(),
          name: n.name,
          protocol: n.protocol,
          description: n.description,
        };
        report('add', 'network', n.name);
      } else {
        const changes: Change[] = [];
        diff(changes, 'protocol', current.protocol, n.protocol);
        diff(changes, 'description', current.description, n.description);
        network = { ...current, protocol: n.protocol, description: n.description };
        settle('network', n.name, changes);
      }
      b.put('busNetwork', network);
      const nodes = new Map<EntityId, BusNode>(
        state
          .getBusNodeIds(network.id)
          .flatMap((id) => state.busNodes.get(id) ?? [])
          .map((node) => [node.deviceId, node]),
      );
      const seenNodes = new Set<EntityId>();
      for (const entry of n.nodes) {
        const nodeLabel = `${n.name} · ${label(entry.designation)}`;
        let device = findDevice(entry.designation);
        const node = device === undefined ? undefined : nodes.get(device.id);
        if (node === undefined) {
          if (!add) {
            report('skip', 'node', nodeLabel, [], 'notInProject');
            continue;
          }
          const notes: Change[] = [];
          if (device === undefined) {
            const known = structure.changes.length;
            device = createDevice(entry.designation, '');
            notes.push({ field: 'newDevice', before: '', after: label(entry.designation) });
            noteStructure(notes, known);
          }
          const created: BusNode = {
            id: generateId(),
            networkId: network.id,
            deviceId: device.id,
            address: entry.address,
            nodeName: entry.nodeName,
          };
          b.put('busNode', created);
          seenNodes.add(created.id);
          report('add', 'node', nodeLabel, notes);
          continue;
        }
        seenNodes.add(node.id);
        const changes: Change[] = [];
        diff(changes, 'address', node.address, entry.address);
        diff(changes, 'nodeName', node.nodeName, entry.nodeName);
        b.put('busNode', { ...node, address: entry.address, nodeName: entry.nodeName });
        settle('node', nodeLabel, changes);
      }
      for (const node of nodes.values()) {
        if (!seenNodes.has(node.id)) {
          report('missingInFile', 'node', `${n.name} · ${deviceLabel(node.deviceId)}`);
        }
      }
    }
    const listed = new Set(model.networks.map((n) => n.name));
    for (const n of state.busNetworks.values()) {
      if (!listed.has(n.name)) report('missingInFile', 'network', n.name);
    }
  }

  noteDuplicateAddresses();
  return { items, unchangedCount, changes: [...structure.changes, ...b.build().changes] };
}

/** Vorschau; ungültige Modelle ergeben eine leere Vorschau (der Befehl lehnt sie mit Fehler ab). */
export const planPlcImport: PlanPlcImport = (state, model, mode) => {
  if (!validatePlcExchange(model).ok) return { items: [], unchangedCount: 0 };
  let n = 0;
  const { items, unchangedCount } = analyse(state, model, mode, () => `plc-preview-${String(n++)}`);
  return { items, unchangedCount };
};

/** Ein Undo-Schritt; `conflict`- und `skip`-Einträge bleiben unberührt. */
export const createPlcImportCommand: CreatePlcImportCommand = (model, mode): Command => ({
  labelKey: 'commands.importPlc',
  prepare({ state, generateId }) {
    const valid = validatePlcExchange(model);
    if (!valid.ok) return err(valid.error);
    return ok({ changes: analyse(state, valid.value, mode, generateId).changes });
  },
});
