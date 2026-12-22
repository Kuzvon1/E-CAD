import type { DocumentState } from '../contracts/commands';
import type { Device } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import type { PlcAssignmentModel } from '../contracts/plc';
import type {
  BuildPlcExchange,
  PlcExchangeDesignation,
  PlcExchangeInfoMap,
  PlcExchangeModel,
  PlcExchangeModule,
  PlcExchangeStation,
} from '../contracts/plcExchange';
import { createNaturalCompare } from '../connectivity/natural';
import { ecadError, err } from '../result';
import { formatPageDesignation } from '../rules/designation';
import { createDeviceDesignationFormatter, structureChainCodes } from '../rules/deviceDesignation';
import { computePagePaths, getPathAt } from '../rules/pagePaths';
import { createPlcDesignations, orderPlcModules } from './assignments';
import { validatePlcExchange } from './exchangeValidate';

/** Neutrales Austauschmodell aus dem Projekt (ADR 0042). Ohne IDs. */

export function plcExchangeDesignation(
  state: DocumentState,
  device: Device,
): PlcExchangeDesignation {
  return {
    functionCodes: structureChainCodes(device.functionNodeId, state.structureNodes),
    locationCodes: structureChainCodes(device.locationNodeId, state.structureNodes),
    productCode: device.productCode,
  };
}

export const buildPlcExchange: BuildPlcExchange = (state): PlcExchangeModel => {
  const nat = createNaturalCompare();
  const designation = createPlcDesignations(state);
  const modules = orderPlcModules(state, nat, designation);
  const exchangeModule = (moduleId: EntityId): PlcExchangeModule | undefined => {
    const module = state.plcModules.get(moduleId);
    const device = module === undefined ? undefined : state.devices.get(module.deviceId);
    if (module === undefined || device === undefined) return undefined;
    return {
      designation: plcExchangeDesignation(state, device),
      description: device.description,
      typeLabel: module.typeLabel,
      rack: module.rack,
      slot: module.slot,
      channels: state.getPlcChannelIds(module.id).flatMap((id) => {
        const c = state.plcChannels.get(id);
        if (c === undefined) return [];
        return [
          {
            name: c.name,
            signalType: c.signalType,
            address: c.address,
            tagName: c.tagName,
            comment: c.comment,
            signal: c.signal,
            terminals: c.terminals,
          },
        ];
      }),
    };
  };
  const modulesOf = (stationId: EntityId | null): PlcExchangeModule[] =>
    modules.filter((m) => m.stationId === stationId).flatMap((m) => exchangeModule(m.id) ?? []);

  const all = [...state.plcStations.values()].sort((a, b) => nat(a.name, b.name));
  const ordered = all
    .filter((s) => s.controllerId === null)
    .flatMap((c) => [c, ...all.filter((s) => s.controllerId === c.id)]);
  const stations: PlcExchangeStation[] = ordered.map((s) => ({
    name: s.name,
    description: s.description,
    controller:
      s.controllerId === null ? null : (state.plcStations.get(s.controllerId)?.name ?? null),
    modules: modulesOf(s.id),
  }));
  const loose = modulesOf(null);
  if (loose.length > 0) stations.push({ name: '', controller: null, modules: loose });

  const networks = [...state.busNetworks.values()]
    .sort((a, b) => nat(a.name, b.name))
    .map((n) => ({
      name: n.name,
      protocol: n.protocol,
      description: n.description,
      nodes: state
        .getBusNodeIds(n.id)
        .flatMap((id) => {
          const node = state.busNodes.get(id);
          const device = node === undefined ? undefined : state.devices.get(node.deviceId);
          return node === undefined || device === undefined ? [] : [{ node, device }];
        })
        .sort((a, b) => nat(designation(a.device.id), designation(b.device.id)))
        .map(({ node, device }) => ({
          designation: plcExchangeDesignation(state, device),
          address: node.address,
          nodeName: node.nodeName,
        })),
    }));
  return { stations, networks };
};

/**
 * Austauschmodell für den Export: geprüft und mit verständlichem Fehler. Baugruppen und Teilnehmer ohne
 * Produktkennzeichen ließen sich beim Import nicht zuordnen (`params.reason = 'missingProductCode'`,
 * `params.count`, `params.device` = Funktionstext bzw. Typtext des ersten betroffenen Betriebsmittels).
 */
export function exportPlcExchange(state: DocumentState): EcadResult<PlcExchangeModel> {
  const owners = [
    ...[...state.plcModules.values()].map((m) => ({ id: m.deviceId, fallback: m.typeLabel })),
    ...[...state.busNodes.values()].map((n) => ({ id: n.deviceId, fallback: n.nodeName })),
  ];
  const missing = new Map<EntityId, string>();
  for (const o of owners) {
    const device = state.devices.get(o.id);
    if (device?.productCode === '') missing.set(o.id, device.description || o.fallback);
  }
  const [first] = missing.values();
  if (first !== undefined) {
    return err(
      ecadError(
        'VALIDATION_FAILED',
        { reason: 'missingProductCode', count: missing.size, device: first },
        'plc export: device without product code',
      ),
    );
  }
  return validatePlcExchange(buildPlcExchange(state));
}

/**
 * Informationsspalten der CSV (Betriebsmittel, Seite/Pfad) je Kanal, Schlüssel = vollständiges Kennzeichen +
 * `|` + Kanalname. Kennzeichen und Seite relativ zur Struktur der Baugruppe (`differing`).
 */
export function buildPlcExchangeInfo(
  state: DocumentState,
  assignments: PlcAssignmentModel,
): PlcExchangeInfoMap {
  const designation = createPlcDesignations(state);
  const style = state.settings.designationStyle;
  const format = createDeviceDesignationFormatter(state.structureNodes, style, 'differing');
  const out: Record<string, { fieldDevices: string; path: string }> = {};
  for (const a of assignments.channels.values()) {
    const channel = state.plcChannels.get(a.channelId);
    const module = state.plcModules.get(a.moduleId);
    const own = module === undefined ? undefined : state.devices.get(module.deviceId);
    if (channel === undefined || own === undefined) continue;
    const fieldDevices = a.fieldDevices
      .flatMap((f) => {
        const d = state.devices.get(f.deviceId);
        return d === undefined ? [] : [format(d, { mode: 'differing', relativeTo: own })];
      })
      .join(', ');
    const path = a.representations
      .flatMap((r) => {
        const page = state.pages.get(r.pageId);
        const o = state.pageObjects.get(r.objectId);
        if (page === undefined || o?.kind !== 'symbol') return [];
        let showFunction = own.functionNodeId !== page.functionNodeId;
        let showLocation = own.locationNodeId !== page.locationNodeId;
        // Fehlt der Seite ein abweichender Aspekt, wird ihre ganze Kennung genannt (wie `formatPathReference`).
        if (
          (showFunction && page.functionNodeId === null) ||
          (showLocation && page.locationNodeId === null)
        ) {
          showFunction = true;
          showLocation = true;
        }
        const prefix = formatPageDesignation(
          showFunction ? structureChainCodes(page.functionNodeId, state.structureNodes) : [],
          showLocation ? structureChainCodes(page.locationNodeId, state.structureNodes) : [],
          page.number,
          style,
        );
        const column = getPathAt(computePagePaths(state, page.id), o.position.x);
        return [column === null ? prefix : `${prefix}.${column.label}`];
      })
      .join(', ');
    out[`${designation(own.id)}|${channel.name}`] = { fieldDevices, path };
  }
  return out;
}
