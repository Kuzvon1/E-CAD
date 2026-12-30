import type { Command } from '../contracts/commands';
import type { Device, DeviceRole, SymbolInstanceObject } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import type {
  DeviceAssignment,
  DevicePatch,
  PlaceSymbolInput,
  SymbolInstancePatch,
} from '../contracts/editing';
import type { ProjectSymbol } from '../contracts/symbol';
import { ok } from '../result';
import { FunctionDefinitions } from '../rules/functionDefinitions';
import { isElectricalPage } from '../rules/discipline';
import { getOrderedPages } from '../titleblock/pageOrder';
import { ChangeBuilder } from './builder';
import { WireDraft, reconcileWires } from './wireSupport';
import {
  autoProductCode,
  buildNewDevice,
  checkStructureRefs,
  findDesignationConflict,
  instanceFunction,
  isMainFunction,
  mayBeMain,
  numberNewContacts,
  takeOverMainRole,
} from './deviceSupport';
import { failResult, isKeptPlacementKey, roundDeep } from './helpers';
import { removeModuleContents, withoutChannels } from './plcSupport';
import { removeCableContents, removeStripContents, withoutAssignments } from './stripSupport';

function lockedLayer(b: ChangeBuilder, layerId: EntityId): boolean {
  return b.state.layers.get(layerId)?.locked === true;
}

/** Macht jedes andere Hauptsymbol des Betriebsmittels (außer `keepId`) zum Nebensymbol. */
function demoteOtherMains(b: ChangeBuilder, deviceId: EntityId, keepId: EntityId | null): void {
  for (const i of b.instancesOfDevice(deviceId)) {
    if (i.id !== keepId && i.role === 'main') b.putObject({ ...i, role: 'secondary' });
  }
}

/** Symbol platzieren: Projektsymbol anlegen/verwenden, Betriebsmittel zuordnen, Instanz anlegen. */
export function placeSymbol(input: PlaceSymbolInput): Command {
  return {
    labelKey: 'commands.placeSymbol',
    prepare({ state, generateId }) {
      const b = new ChangeBuilder(state);
      const page = state.pages.get(input.pageId);
      if (page === undefined) return failResult('unknownPage', { id: input.pageId });
      const layerId = input.layerId ?? BuiltinIds.layers.symbols;
      const layer = state.layers.get(layerId);
      if (layer === undefined) return failResult('unknownLayer', { id: layerId });
      if (layer.locked) return failResult('layerLocked', { id: layerId });

      // Projektsymbol
      let symbol: ProjectSymbol | undefined;
      if (input.source.type === 'project') {
        symbol = state.projectSymbols.get(input.source.projectSymbolId);
        if (symbol === undefined) {
          return failResult('unknownSymbol', { id: input.source.projectSymbolId });
        }
      } else {
        const src = input.source;
        symbol = state.findProjectSymbol(src.libraryId, src.definition.key);
        if (symbol === undefined) {
          symbol = {
            id: generateId(),
            libraryId: src.libraryId,
            libraryVersion: src.libraryVersion,
            connectionGrid: src.connectionGrid,
            definition: src.definition,
          };
          b.putSymbol(symbol);
        }
      }
      const kind = symbol.definition.functionKind;
      const fd = FunctionDefinitions[kind];

      // Betriebsmittel
      let deviceId: EntityId | null = null;
      const a = input.device;
      if (a.type === 'none') {
        if (fd.requiresDevice) return failResult('deviceRequired');
      } else if (a.type === 'existing') {
        if (b.device(a.deviceId) === undefined)
          return failResult('unknownDevice', { id: a.deviceId });
        deviceId = a.deviceId;
      } else {
        const created = buildNewDevice(
          b,
          a,
          { functionNodeId: page.functionNodeId, locationNodeId: page.locationNodeId },
          kind,
          generateId(),
        );
        if (!created.ok) return created;
        b.putDevice(created.value);
        deviceId = created.value.id;
      }

      const id = generateId();
      let role: DeviceRole = 'secondary';
      if (deviceId !== null) {
        const candidate = { id, pageId: input.pageId, symbolId: symbol.id };
        const hasMain = b.instancesOfDevice(deviceId).some((i) => i.role === 'main');
        const allowed = mayBeMain(b, deviceId, candidate);
        if (input.role === 'main' && !allowed) return failResult('roleNotAllowed');
        if (input.role === undefined && takeOverMainRole(b, deviceId, candidate)) role = 'main';
        else role = input.role ?? (fd.isMainFunction && !hasMain && allowed ? 'main' : 'secondary');
        if (role === 'main') demoteOtherMains(b, deviceId, null);
      }

      const instance: SymbolInstanceObject = roundDeep({
        id,
        pageId: input.pageId,
        layerId,
        z: b.topZ(input.pageId, layerId) + 1,
        kind: 'symbol' as const,
        symbolId: symbol.id,
        deviceId,
        role,
        position: input.placement.position,
        rotation: input.placement.rotation,
        mirrored: input.placement.mirrored,
        connectionNames: {},
        textPlacements: {},
      });
      b.putObject(instance);
      if (a.type === 'existing') {
        numberNewContacts(b, [id], { placing: true, preferred: input.preferredFunctions });
      }
      return ok(b.build());
    },
  };
}

/** Neues Betriebsmittel ohne Darstellung. */
export function createDevice(device: Omit<Device, 'id'>): Command {
  return {
    labelKey: 'commands.createDevice',
    prepare({ state, generateId }) {
      const b = new ChangeBuilder(state);
      const refs = checkStructureRefs(b, device.functionNodeId, device.locationNodeId);
      if (!refs.ok) return refs;
      const clash = findDesignationConflict(
        b,
        device.functionNodeId,
        device.locationNodeId,
        device.productCode,
      );
      if (clash !== undefined) return failResult('duplicateDesignation', { deviceId: clash.id });
      b.putDevice({ ...device, id: generateId() });
      return ok(b.build());
    },
  };
}

/** Ändert Felder eines Betriebsmittels; doppeltes Kennzeichen → `duplicateDesignation`. */
export function updateDevice(deviceId: EntityId, patch: DevicePatch): Command {
  return {
    labelKey: 'commands.updateDevice',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      const d = b.device(deviceId);
      if (d === undefined) return failResult('unknownDevice', { id: deviceId });
      const after: Device = { ...d, ...patch, id: d.id };
      const refs = checkStructureRefs(b, after.functionNodeId, after.locationNodeId);
      if (!refs.ok) return refs;
      const clash = findDesignationConflict(
        b,
        after.functionNodeId,
        after.locationNodeId,
        after.productCode,
        d.id,
      );
      if (clash !== undefined) return failResult('duplicateDesignation', { deviceId: clash.id });
      b.putDevice(after);
      return ok(b.build());
    },
  };
}

/** Löscht Betriebsmittel UND alle ihre Darstellungen. */
export function deleteDevices(deviceIds: readonly EntityId[]): Command {
  return {
    labelKey: 'commands.deleteDevices',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      for (const id of new Set(deviceIds)) {
        if (b.device(id) === undefined) return failResult('unknownDevice', { id });
        // Kaskade M5/M7: Leiste, Kabel bzw. SPS-Baugruppe mit allem löschen, Zuordnungen lösen
        const module = b.moduleOfDevice(id);
        if (module !== undefined) removeModuleContents(b, module);
        const strip = b.stripOfDevice(id);
        if (strip !== undefined) removeStripContents(b, strip);
        const cable = b.cableOfDevice(id);
        if (cable !== undefined) {
          for (const o of b.cableDefinitionsOfDevice(id)) {
            if (lockedLayer(b, o.layerId)) return failResult('layerLocked', { id: o.id });
          }
          removeCableContents(b, cable);
        }
        for (const inst of b.instancesOfDevice(id)) {
          if (lockedLayer(b, inst.layerId)) return failResult('layerLocked', { id: inst.id });
          b.removeObject(inst.id);
        }
        b.removeDevice(id);
      }
      // Pflicht 2 (wiringEditing.ts): Leitungsenden an gelöschten Darstellungen werden frei
      reconcileWires(new WireDraft(b));
      return ok(b.build());
    },
  };
}

/** Hängt Instanzen an ein anderes oder neues Betriebsmittel (bzw. löst die Zuordnung). */
export function assignDevice(
  objectIds: readonly EntityId[],
  assignment: DeviceAssignment,
): Command {
  return {
    labelKey: 'commands.assignDevice',
    prepare({ state, generateId }) {
      const b = new ChangeBuilder(state);
      const instances: SymbolInstanceObject[] = [];
      for (const id of new Set(objectIds)) {
        const o = b.object(id);
        if (o === undefined) return failResult('unknownObject', { id });
        if (o.kind !== 'symbol') return failResult('notASymbol', { id });
        if (lockedLayer(b, o.layerId)) return failResult('layerLocked', { id });
        instances.push(o);
      }
      if (instances.length === 0) return ok({ changes: [] });

      if (assignment.type === 'none') {
        for (const i of instances) {
          const k = instanceFunction(b, i);
          if (k === null || FunctionDefinitions[k].requiresDevice) {
            return failResult('deviceRequired', { id: i.id });
          }
          b.putObject(
            withoutChannels(withoutAssignments({ ...i, deviceId: null, role: 'secondary' })),
          );
        }
        return ok(b.build());
      }

      let targetId: EntityId;
      if (assignment.type === 'existing') {
        if (b.device(assignment.deviceId) === undefined) {
          return failResult('unknownDevice', { id: assignment.deviceId });
        }
        targetId = assignment.deviceId;
      } else {
        const first = instances.find((i) => isMainFunction(instanceFunction(b, i))) ?? instances[0];
        const kind = first === undefined ? null : instanceFunction(b, first);
        const page = first === undefined ? undefined : b.state.pages.get(first.pageId);
        if (kind === null) return failResult('unknownSymbol');
        const created = buildNewDevice(
          b,
          assignment,
          {
            functionNodeId: page?.functionNodeId ?? null,
            locationNodeId: page?.locationNodeId ?? null,
          },
          kind,
          generateId(),
        );
        if (!created.ok) return created;
        b.putDevice(created.value);
        targetId = created.value.id;
      }

      const moving = new Set(instances.map((i) => i.id));
      let hasMain = b
        .instancesOfDevice(targetId)
        .some((i) => i.role === 'main' && !moving.has(i.id));
      // Elektrische Darstellungen zuerst: Sie haben bei der Hauptdarstellung Vorrang.
      const electricalFirst = [...instances].sort(
        (p, q) =>
          Number(isElectricalPage(state, q.pageId)) - Number(isElectricalPage(state, p.pageId)),
      );
      const moved: EntityId[] = [];
      for (const i of electricalFirst) {
        if (i.deviceId === targetId) {
          if (i.role === 'main') hasMain = true;
          continue;
        }
        const wantsMain = i.role === 'main' || isMainFunction(instanceFunction(b, i));
        let role: DeviceRole =
          wantsMain && !hasMain && mayBeMain(b, targetId, i) ? 'main' : 'secondary';
        if (role === 'secondary' && takeOverMainRole(b, targetId, i)) role = 'main';
        if (role === 'main') hasMain = true;
        // Leisten- und Kanalzuordnung gelten nur für das Betriebsmittel der Leiste bzw. Baugruppe
        b.putObject(withoutChannels(withoutAssignments({ ...i, deviceId: targetId, role })));
        moved.push(i.id);
      }
      numberNewContacts(b, moved);
      return ok(b.build());
    },
  };
}

/** Setzt die Instanz als Hauptsymbol; bisheriges Hauptsymbol wird `secondary`. */
export function setMainSymbol(objectId: EntityId): Command {
  return {
    labelKey: 'commands.setMainSymbol',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      const i = b.instance(objectId);
      if (i === undefined) return failResult('unknownObject', { id: objectId });
      if (i.deviceId === null) return failResult('noDevice', { id: objectId });
      if (lockedLayer(b, i.layerId)) return failResult('layerLocked', { id: objectId });
      if (i.channelAssignments !== undefined) return failResult('roleNotAllowed', { id: objectId });
      if (!mayBeMain(b, i.deviceId, i)) return failResult('roleNotAllowed', { id: objectId });
      demoteOtherMains(b, i.deviceId, i.id);
      b.putObject({ ...i, role: 'main' });
      return ok(b.build());
    },
  };
}

/** Änderbare Felder einer Instanz (Anschlussnamen, Textlagen, Rolle, Layer). */
export function updateSymbolInstance(objectId: EntityId, patch: SymbolInstancePatch): Command {
  return {
    labelKey: 'commands.updateSymbolInstance',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      const i = b.instance(objectId);
      if (i === undefined) return failResult('unknownObject', { id: objectId });
      if (lockedLayer(b, i.layerId)) return failResult('layerLocked', { id: objectId });
      const def = b.symbol(i.symbolId)?.definition;
      if (patch.connectionNames !== undefined && def !== undefined) {
        const ids = new Set(def.connections.map((c) => c.id));
        for (const k of Object.keys(patch.connectionNames)) {
          if (!ids.has(k)) return failResult('unknownConnection', { id: k });
        }
      }
      if (patch.textPlacements !== undefined && def !== undefined) {
        const keys = new Set(def.textSlots.map((s) => s.key));
        for (const k of Object.keys(patch.textPlacements)) {
          if (!isKeptPlacementKey(keys, k)) return failResult('unknownTextSlot', { id: k });
        }
      }
      if (patch.layerId !== undefined && patch.layerId !== i.layerId) {
        const l = state.layers.get(patch.layerId);
        if (l === undefined) return failResult('unknownLayer', { id: patch.layerId });
        if (l.locked) return failResult('layerLocked', { id: patch.layerId });
      }
      const assigned = i.channelAssignments;
      if (assigned !== undefined && patch.connectionNames !== undefined) {
        // Anschlussnamen kommen vom Kanal (ADR 0039)
        const names = patch.connectionNames;
        if (Object.keys(assigned).some((k) => names[k] !== i.connectionNames[k])) {
          return failResult('plc.namesFromChannel', { id: objectId });
        }
      }
      if (patch.role === 'main') {
        if (assigned !== undefined) return failResult('roleNotAllowed', { id: objectId });
        if (i.deviceId === null) return failResult('noDevice', { id: objectId });
        if (!mayBeMain(b, i.deviceId, i)) return failResult('roleNotAllowed', { id: objectId });
        demoteOtherMains(b, i.deviceId, i.id);
      }
      b.putObject(roundDeep({ ...i, ...patch, id: i.id }));
      return ok(b.build());
    },
  };
}

/**
 * Neue Kennzeichen per Auto-BMK für die genannten Betriebsmittel. Reihenfolge: Seitenreihenfolge der
 * Darstellung (Hauptsymbol bevorzugt), dann y, dann x; Betriebsmittel ohne Darstellung bleiben unverändert.
 */
export function renumberDevices(deviceIds: readonly EntityId[]): Command {
  return {
    labelKey: 'commands.renumberDevices',
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      const ranks = new Map(getOrderedPages(state).map((p, i) => [p.id, i] as const));
      interface Item {
        readonly device: Device;
        readonly kind: NonNullable<ReturnType<typeof instanceFunction>>;
        readonly page: number;
        readonly x: number;
        readonly y: number;
      }
      const items: Item[] = [];
      for (const id of new Set(deviceIds)) {
        const d = b.device(id);
        if (d === undefined) return failResult('unknownDevice', { id });
        const reps = b.instancesOfDevice(id);
        // M11: elektrische Darstellungen vor denen anderer Fachrichtungen
        const electrical = reps.filter((i) => isElectricalPage(state, i.pageId));
        const rep = reps.find((i) => i.role === 'main') ?? electrical[0] ?? reps[0];
        if (rep === undefined) continue;
        const kind = instanceFunction(b, rep);
        if (kind === null) continue;
        items.push({
          device: d,
          kind,
          page: ranks.get(rep.pageId) ?? Number.MAX_SAFE_INTEGER,
          x: rep.position.x,
          y: rep.position.y,
        });
      }
      items.sort(
        (p, q) =>
          p.page - q.page ||
          p.y - q.y ||
          p.x - q.x ||
          (p.device.id < q.device.id ? -1 : p.device.id > q.device.id ? 1 : 0),
      );
      // Die betroffenen Betriebsmittel geben ihre Kennzeichen frei, damit die Zählung lückenlos neu beginnt.
      for (const it of items) b.putDevice({ ...it.device, productCode: '' });
      for (const it of items) {
        const d = it.device;
        const code = autoProductCode(b, it.kind, d.functionNodeId, d.locationNodeId);
        b.putDevice({ ...d, productCode: code });
      }
      return ok(b.build());
    },
  };
}
