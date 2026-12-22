import type { Command } from '../contracts/commands';
import type { DeviceRole, SymbolInstanceObject } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import {
  PlcLimits,
  PlcPlacementIssueLevels,
  PlcSignalTypeInfo,
  type BusNetwork,
  type BusNode,
  type PlacePlcSymbolInput,
  type PlcChannel,
  type PlcChannelAssignments,
  type PlcChannelInput,
  type PlcCommandFactories,
  type PlcModule,
  type PlcStation,
} from '../contracts/plc';
import type { SymbolDefinition } from '../contracts/symbol';
import type { DeviceLetterCodes } from '../contracts/terminals';
import {
  checkBusNetwork,
  checkBusNode,
  checkPlcModule,
  checkPlcStation,
} from '../model/plcValidate';
import { checkPlcPlacement } from '../plc/placement';
import { resolvePlcSlots } from '../plc/slots';
import { ok } from '../result';
import { ChangeBuilder } from './builder';
import { failResult, roundDeep } from './helpers';
import {
  addressedChannels,
  channelConnectionNames,
  checkChannelSet,
  checkChannelShape,
  removeModuleContents,
  unassignChannel,
  withoutChannels,
} from './plcSupport';
import { buildOwnerDevice, checkShape, dropOrphanDevice, reject } from './stripSupport';
import { WireDraft, reconcileWires } from './wireSupport';

/**
 * Befehle für SPS-Hardware, Kanalzuordnung und Busteilnehmer (Contract `PlcCommandFactories`, plc.ts;
 * ADR 0039, 0040, 0043). Jeder Befehl erzeugt EIN ChangeSet. Fehler: `INVALID_DOCUMENT_CHANGE` mit
 * `params.reason` = `plc.<grund>` bzw. allgemeine Gründe (`unknownDevice`, `layerLocked` …).
 */

/** Kennbuchstaben einer neuen Baugruppe. */
const PlcModuleLetterCodes: DeviceLetterCodes = { singleLetter: 'A', twoLetter: 'KF' };

function command(
  labelKey: string,
  run: (b: ChangeBuilder, newId: () => EntityId) => EcadResult<void>,
) {
  const result: Command = {
    labelKey,
    prepare({ state, generateId }) {
      const b = new ChangeBuilder(state);
      const r = run(b, generateId);
      if (!r.ok) return r;
      return ok(b.build());
    },
  };
  return result;
}

const done: EcadResult<void> = ok(undefined);

function lockedLayer(b: ChangeBuilder, layerId: EntityId): boolean {
  return b.state.layers.get(layerId)?.locked === true;
}

function lookupStation(b: ChangeBuilder, id: EntityId): EcadResult<PlcStation> {
  const s = b.get('plcStation', id);
  return s === undefined ? reject('commandErrors.plc.unknownStation', { id }) : ok(s);
}

function lookupModule(b: ChangeBuilder, id: EntityId): EcadResult<PlcModule> {
  const m = b.get('plcModule', id);
  return m === undefined ? reject('commandErrors.plc.unknownModule', { id }) : ok(m);
}

function lookupChannel(b: ChangeBuilder, id: EntityId): EcadResult<PlcChannel> {
  const c = b.get('plcChannel', id);
  return c === undefined ? reject('commandErrors.plc.unknownChannel', { id }) : ok(c);
}

function lookupNetwork(b: ChangeBuilder, id: EntityId): EcadResult<BusNetwork> {
  const n = b.get('busNetwork', id);
  return n === undefined ? reject('commandErrors.plc.unknownNetwork', { id }) : ok(n);
}

function lookupNode(b: ChangeBuilder, id: EntityId): EcadResult<BusNode> {
  const n = b.get('busNode', id);
  return n === undefined ? reject('commandErrors.plc.unknownNode', { id }) : ok(n);
}

// --- Stationen ----------------------------------------------------------------------------------

function writeStation(b: ChangeBuilder, station: PlcStation): EcadResult<void> {
  const shape = checkShape('commandErrors.plc.invalidStation', () => {
    checkPlcStation(station);
  });
  if (!shape.ok) return shape;
  if (b.all('plcStation', (s) => s.name === station.name && s.id !== station.id).length > 0) {
    return reject('commandErrors.plc.duplicateName', { name: station.name });
  }
  const controllerId = station.controllerId;
  if (controllerId !== null) {
    if (controllerId === station.id) return reject('commandErrors.plc.selfController');
    const controller = lookupStation(b, controllerId);
    if (!controller.ok) return controller;
    const remotes = b.all('plcStation', (s) => s.controllerId === station.id);
    if (controller.value.controllerId !== null || remotes.length > 0) {
      return reject('commandErrors.plc.controllerDepth');
    }
  }
  b.put('plcStation', station);
  return done;
}

export const createStation: PlcCommandFactories['createStation'] = (input) =>
  command('commands.createPlcStation', (b, newId) => {
    if (b.all('plcStation').length >= PlcLimits.maxStations) {
      return reject('commandErrors.plc.tooManyStations');
    }
    return writeStation(b, { ...input, id: newId() });
  });

export const updateStation: PlcCommandFactories['updateStation'] = (id, patch) =>
  command('commands.updatePlcStation', (b) => {
    const s = lookupStation(b, id);
    if (!s.ok) return s;
    return writeStation(b, { ...s.value, ...patch, id });
  });

export const deleteStation: PlcCommandFactories['deleteStation'] = (id) =>
  command('commands.deletePlcStation', (b) => {
    const s = lookupStation(b, id);
    if (!s.ok) return s;
    for (const m of b.modulesOfStation(id)) b.put('plcModule', { ...m, stationId: null });
    for (const remote of b.all('plcStation', (x) => x.controllerId === id)) {
      b.put('plcStation', { ...remote, controllerId: null });
    }
    b.remove('plcStation', id);
    return done;
  });

// --- Baugruppen ---------------------------------------------------------------------------------

/** Kern von `updateModule` im Entwurf (auch für das Eigenschaftenfenster). */
export function applyModulePatch(
  b: ChangeBuilder,
  id: EntityId,
  patch: Parameters<PlcCommandFactories['updateModule']>[1],
): EcadResult<void> {
  const found = lookupModule(b, id);
  if (!found.ok) return found;
  const next: PlcModule = { ...found.value, ...patch, id, deviceId: found.value.deviceId };
  return writeModule(b, next);
}

function writeModule(b: ChangeBuilder, module: PlcModule): EcadResult<void> {
  const shape = checkShape('commandErrors.plc.invalidModule', () => {
    checkPlcModule(module);
  });
  if (!shape.ok) return shape;
  if (module.stationId !== null) {
    const s = lookupStation(b, module.stationId);
    if (!s.ok) return s;
  }
  b.put('plcModule', module);
  return done;
}

/** Neue Kanäle hinter den vorhandenen anlegen. */
function appendChannels(
  b: ChangeBuilder,
  moduleId: EntityId,
  inputs: readonly PlcChannelInput[],
  newId: () => EntityId,
): EcadResult<void> {
  const last = b.channelsOfModule(moduleId).at(-1)?.sortIndex ?? 0;
  let sortIndex = last;
  for (const input of inputs) {
    sortIndex += PlcLimits.sortIndexStep;
    const channel: PlcChannel = { ...input, id: newId(), moduleId, sortIndex };
    const shape = checkChannelShape(channel);
    if (!shape.ok) return shape;
    b.put('plcChannel', channel);
  }
  return checkChannelSet(b, moduleId);
}

export const createModule: PlcCommandFactories['createModule'] = (input) =>
  command('commands.createPlcModule', (b, newId) => {
    if (b.all('plcModule').length >= PlcLimits.maxModules) {
      return reject('commandErrors.plc.tooManyModules');
    }
    let deviceId: EntityId;
    if ('existingDeviceId' in input.device) {
      deviceId = input.device.existingDeviceId;
      if (b.device(deviceId) === undefined) return failResult('unknownDevice', { id: deviceId });
      if (
        b.moduleOfDevice(deviceId) !== undefined ||
        b.stripOfDevice(deviceId) !== undefined ||
        b.cableOfDevice(deviceId) !== undefined
      ) {
        return reject('commandErrors.plc.deviceHasOwner', { id: deviceId });
      }
    } else {
      const d = buildOwnerDevice(b, input.device, PlcModuleLetterCodes, newId());
      if (!d.ok) return d;
      b.putDevice(d.value);
      deviceId = d.value.id;
    }
    const id = newId();
    const written = writeModule(b, {
      id,
      deviceId,
      stationId: input.stationId,
      rack: input.rack,
      slot: input.slot,
      typeLabel: input.typeLabel,
    });
    if (!written.ok) return written;
    const added = appendChannels(b, id, input.channels, newId);
    if (!added.ok) return added;
    if (input.startBytes !== undefined) {
      const addressed = addressedChannels(b.channelsOfModule(id), input.startBytes);
      if (!addressed.ok) return addressed;
      for (const c of addressed.value) b.put('plcChannel', c);
    }
    return done;
  });

export const updateModule: PlcCommandFactories['updateModule'] = (id, patch) =>
  command('commands.updatePlcModule', (b) => applyModulePatch(b, id, patch));

export const deleteModule: PlcCommandFactories['deleteModule'] = (id, options) =>
  command('commands.deletePlcModule', (b) => {
    const m = lookupModule(b, id);
    if (!m.ok) return m;
    removeModuleContents(b, m.value);
    if (!options.keepDevice) {
      const deviceId = m.value.deviceId;
      for (const inst of b.instancesOfDevice(deviceId)) {
        if (lockedLayer(b, inst.layerId)) return failResult('layerLocked', { id: inst.id });
        b.removeObject(inst.id);
      }
      b.removeDevice(deviceId);
      reconcileWires(new WireDraft(b));
    }
    return done;
  });

// --- Kanäle -------------------------------------------------------------------------------------

export const addChannels: PlcCommandFactories['addChannels'] = (moduleId, channels) =>
  command('commands.addPlcChannels', (b, newId) => {
    const m = lookupModule(b, moduleId);
    if (!m.ok) return m;
    return appendChannels(b, moduleId, channels, newId);
  });

/**
 * Kern von `updateChannels` im Entwurf (auch für das Eigenschaftenfenster). Wechselt die Signalbreite ohne
 * neue Adresse, entfällt die Adresse. Geänderte Anschlüsse wandern in `connectionNames` der Darstellungen.
 */
export function applyChannelPatches(
  b: ChangeBuilder,
  patches: Parameters<PlcCommandFactories['updateChannels']>[0],
): EcadResult<void> {
  const modules = new Set<EntityId>();
  const renamed: EntityId[] = [];
  for (const { id, patch } of patches) {
    const found = lookupChannel(b, id);
    if (!found.ok) return found;
    const before = found.value;
    let next: PlcChannel = {
      ...before,
      ...patch,
      id,
      moduleId: before.moduleId,
      sortIndex: before.sortIndex,
    };
    const widthChanged =
      PlcSignalTypeInfo[next.signalType].bits !== PlcSignalTypeInfo[before.signalType].bits;
    if (widthChanged && patch.address === undefined) next = { ...next, address: null };
    if (
      (next.signalType !== before.signalType ||
        next.terminals.length !== before.terminals.length) &&
      b.instancesOfChannel(id).length > 0
    ) {
      return reject('commandErrors.plc.channelInUse', { name: before.name });
    }
    const shape = checkChannelShape(next);
    if (!shape.ok) return shape;
    b.put('plcChannel', next);
    modules.add(before.moduleId);
    if (next.terminals.join(',') !== before.terminals.join(',')) renamed.push(id);
  }
  for (const moduleId of modules) {
    const set = checkChannelSet(b, moduleId);
    if (!set.ok) return set;
  }
  for (const channelId of renamed) {
    for (const inst of b.instancesOfChannel(channelId)) {
      const assignments = inst.channelAssignments ?? {};
      b.putObject({ ...inst, connectionNames: channelConnectionNames(b, inst, assignments) });
    }
  }
  return done;
}

export const updateChannels: PlcCommandFactories['updateChannels'] = (patches) =>
  command('commands.updatePlcChannels', (b) => applyChannelPatches(b, patches));

export const deleteChannels: PlcCommandFactories['deleteChannels'] = (ids) =>
  command('commands.deletePlcChannels', (b) => {
    for (const id of new Set(ids)) {
      const c = lookupChannel(b, id);
      if (!c.ok) return c;
      unassignChannel(b, id);
      b.remove('plcChannel', id);
    }
    return done;
  });

export const assignAddresses: PlcCommandFactories['assignAddresses'] = (moduleId, start) =>
  command('commands.assignPlcAddresses', (b) => {
    const m = lookupModule(b, moduleId);
    if (!m.ok) return m;
    const addressed = addressedChannels(b.channelsOfModule(moduleId), start);
    if (!addressed.ok) return addressed;
    for (const c of addressed.value) b.put('plcChannel', c);
    return done;
  });

// --- Symbole ------------------------------------------------------------------------------------

/** Rolle eines Versorgungssymbols an der Baugruppe: Hauptdarstellung, wenn es noch keine gibt. */
function supplyRole(b: ChangeBuilder, deviceId: EntityId, exceptId?: EntityId): DeviceRole {
  const hasMain = b.instancesOfDevice(deviceId).some((i) => i.role === 'main' && i.id !== exceptId);
  return hasMain ? 'secondary' : 'main';
}

/** Dieselbe Vorprüfung wie im Dialog; liefert die Zuordnung Anschluss → Kanal. */
function resolveAssignments(
  b: ChangeBuilder,
  definition: SymbolDefinition,
  target: {
    readonly moduleId: EntityId;
    readonly channels: PlacePlcSymbolInput['channels'];
    readonly allowOccupied?: boolean | undefined;
  },
  ignoreObjectId?: EntityId,
): EcadResult<PlcChannelAssignments> {
  if (target.channels !== 'nextFree') {
    for (const id of target.channels) {
      const c = lookupChannel(b, id);
      if (!c.ok) return c;
      if (c.value.moduleId !== target.moduleId) {
        return reject('commandErrors.plc.unknownChannel', { id });
      }
    }
  }
  const check = checkPlcPlacement(b.state, {
    definition,
    moduleId: target.moduleId,
    channels: target.channels,
    ignoreObjectId,
  });
  for (const issue of check.issues) {
    const level = PlcPlacementIssueLevels[issue.code];
    if (level === 'block' || (level === 'confirm' && target.allowOccupied !== true)) {
      return reject(`commandErrors.plc.${issue.code}`, { id: issue.channelId ?? '' });
    }
  }
  const assignments: Record<string, { channelId: EntityId; terminal: number }> = {};
  resolvePlcSlots(definition).forEach((slot, i) => {
    const channelId = check.channelIds[i];
    if (channelId === undefined) return;
    slot.connectionIds.forEach((connectionId, terminal) => {
      assignments[connectionId] = { channelId, terminal };
    });
  });
  return ok(assignments);
}

export const placePlcSymbol: PlcCommandFactories['placePlcSymbol'] = (input) =>
  command('commands.placePlcSymbol', (b, newId) => {
    if (b.state.pages.get(input.pageId) === undefined) {
      return failResult('unknownPage', { id: input.pageId });
    }
    const layerId = input.layerId ?? BuiltinIds.layers.symbols;
    const layer = b.state.layers.get(layerId);
    if (layer === undefined) return failResult('unknownLayer', { id: layerId });
    if (layer.locked) return failResult('layerLocked', { id: layerId });
    const symbol = b.symbol(input.projectSymbolId);
    if (symbol === undefined) return failResult('unknownSymbol', { id: input.projectSymbolId });
    const module = lookupModule(b, input.moduleId);
    if (!module.ok) return module;
    const deviceId = module.value.deviceId;
    const supply = symbol.definition.functionKind === 'plcPowerSupply';
    if (!supply && resolvePlcSlots(symbol.definition).length === 0) {
      return reject('commandErrors.plc.notAChannelSymbol', { id: symbol.id });
    }
    const base: SymbolInstanceObject = roundDeep({
      id: newId(),
      pageId: input.pageId,
      layerId,
      z: b.topZ(input.pageId, layerId) + 1,
      kind: 'symbol' as const,
      symbolId: symbol.id,
      deviceId,
      role: supply ? supplyRole(b, deviceId) : ('secondary' as const),
      position: input.position,
      rotation: input.rotation,
      mirrored: input.mirrored,
      connectionNames: {},
      textPlacements: {},
    });
    if (supply) {
      b.putObject(base);
      return done;
    }
    const assignments = resolveAssignments(b, symbol.definition, input);
    if (!assignments.ok) return assignments;
    b.putObject({
      ...base,
      channelAssignments: assignments.value,
      connectionNames: channelConnectionNames(b, base, assignments.value),
    });
    return done;
  });

export const assignPlcSymbol: PlcCommandFactories['assignPlcSymbol'] = (objectId, target) =>
  command(target === null ? 'commands.unassignPlcSymbol' : 'commands.assignPlcSymbol', (b) => {
    const inst = b.instance(objectId);
    if (inst === undefined) return failResult('unknownObject', { id: objectId });
    if (lockedLayer(b, inst.layerId)) return failResult('layerLocked', { id: objectId });
    if (target === null) {
      b.putObject(withoutChannels(inst));
      return done;
    }
    const symbol = b.symbol(inst.symbolId);
    if (symbol === undefined) return failResult('unknownSymbol', { id: inst.symbolId });
    const module = lookupModule(b, target.moduleId);
    if (!module.ok) return module;
    const deviceId = module.value.deviceId;
    const oldDevice = inst.deviceId;
    const loose = withoutChannels(inst);
    if (symbol.definition.functionKind === 'plcPowerSupply') {
      b.putObject({ ...loose, deviceId, role: supplyRole(b, deviceId, inst.id) });
    } else {
      if (resolvePlcSlots(symbol.definition).length === 0) {
        return reject('commandErrors.plc.notAChannelSymbol', { id: inst.id });
      }
      const assignments = resolveAssignments(b, symbol.definition, target, inst.id);
      if (!assignments.ok) return assignments;
      b.putObject({
        ...loose,
        deviceId,
        role: 'secondary',
        channelAssignments: assignments.value,
        connectionNames: channelConnectionNames(b, loose, assignments.value),
      });
    }
    if (oldDevice !== deviceId) dropOrphanDevice(b, oldDevice);
    return done;
  });

// --- Netzwerke und Teilnehmer -------------------------------------------------------------------

function writeNetwork(b: ChangeBuilder, network: BusNetwork): EcadResult<void> {
  const shape = checkShape('commandErrors.plc.invalidNetwork', () => {
    checkBusNetwork(network);
  });
  if (!shape.ok) return shape;
  if (b.all('busNetwork', (n) => n.name === network.name && n.id !== network.id).length > 0) {
    return reject('commandErrors.plc.duplicateName', { name: network.name });
  }
  b.put('busNetwork', network);
  return done;
}

export const createNetwork: PlcCommandFactories['createNetwork'] = (input) =>
  command('commands.createBusNetwork', (b, newId) => {
    if (b.all('busNetwork').length >= PlcLimits.maxNetworks) {
      return reject('commandErrors.plc.tooManyNetworks');
    }
    return writeNetwork(b, { ...input, id: newId() });
  });

export const updateNetwork: PlcCommandFactories['updateNetwork'] = (id, patch) =>
  command('commands.updateBusNetwork', (b) => {
    const n = lookupNetwork(b, id);
    if (!n.ok) return n;
    return writeNetwork(b, { ...n.value, ...patch, id });
  });

export const deleteNetwork: PlcCommandFactories['deleteNetwork'] = (id) =>
  command('commands.deleteBusNetwork', (b) => {
    const n = lookupNetwork(b, id);
    if (!n.ok) return n;
    for (const node of b.nodesOfNetwork(id)) b.remove('busNode', node.id);
    b.remove('busNetwork', id);
    return done;
  });

function writeNode(b: ChangeBuilder, node: BusNode): EcadResult<void> {
  const shape = checkShape('commandErrors.plc.invalidNode', () => {
    checkBusNode(node);
  });
  if (!shape.ok) return shape;
  b.put('busNode', node);
  return done;
}

export const addNode: PlcCommandFactories['addNode'] = (input) =>
  command('commands.addBusNode', (b, newId) => {
    const n = lookupNetwork(b, input.networkId);
    if (!n.ok) return n;
    if (b.device(input.deviceId) === undefined) {
      return failResult('unknownDevice', { id: input.deviceId });
    }
    const nodes = b.nodesOfNetwork(input.networkId);
    if (nodes.some((x) => x.deviceId === input.deviceId)) {
      return reject('commandErrors.plc.duplicateNode', { id: input.deviceId });
    }
    if (nodes.length >= PlcLimits.maxNodesPerNetwork) {
      return reject('commandErrors.plc.tooManyNodes');
    }
    return writeNode(b, { ...input, id: newId() });
  });

export const updateNode: PlcCommandFactories['updateNode'] = (id, patch) =>
  command('commands.updateBusNode', (b) => {
    const n = lookupNode(b, id);
    if (!n.ok) return n;
    return writeNode(b, { ...n.value, ...patch, id });
  });

export const removeNode: PlcCommandFactories['removeNode'] = (id) =>
  command('commands.removeBusNode', (b) => {
    const n = lookupNode(b, id);
    if (!n.ok) return n;
    b.remove('busNode', id);
    return done;
  });

/** Alle Fabrikfunktionen als Objekt gemäß Contract `PlcCommandFactories` (plc.ts). */
export const plcCommandFactories: PlcCommandFactories = {
  createStation,
  updateStation,
  deleteStation,
  createModule,
  updateModule,
  deleteModule,
  addChannels,
  updateChannels,
  deleteChannels,
  assignAddresses,
  placePlcSymbol,
  assignPlcSymbol,
  createNetwork,
  updateNetwork,
  deleteNetwork,
  addNode,
  updateNode,
  removeNode,
};
