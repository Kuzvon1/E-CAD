import { effectiveAssignments } from '../articles/resolve';
import type { DocumentState } from '../contracts/commands';
import type { Device } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import {
  PlcSignalTypeInfo,
  type PlcChannel,
  type PlcModule,
  type PlcStation,
} from '../contracts/plc';
import {
  PlcApcExportNoticeCodes,
  PlcApcLimits,
  PlcApcNames,
  type BuildPlcApc,
  type PlcApcAddress,
  type PlcApcChannel,
  type PlcApcIoType,
  type PlcApcModule,
  type PlcApcSubnet,
} from '../contracts/plcApc';
import { createNaturalCompare } from '../connectivity/natural';
import { ecadError, err, ok } from '../result';
import { formatDesignation } from '../rules/designation';
import { plcAddressBits } from './addressSpace';
import { formatPlcAddress } from './address';
import { plcApcBusType } from './apcBus';
import { createNotices } from './apcNotices';
import { validatePlcApc } from './apcValidate';
import { createPlcDesignations, orderPlcModules } from './assignments';
import { exportPlcExchange, plcExchangeDesignation } from './exchange';

/** Wirksamer Artikel eines Betriebsmittels (erste Zuordnung der aktiven Variante). */
export function plcApcArticle(state: DocumentState, deviceId: EntityId) {
  const [assignment] = effectiveAssignments(
    state,
    { kind: 'device', id: deviceId },
    state.settings.articles.activeVariant,
  );
  return assignment === undefined ? undefined : state.articles.get(assignment.articleId);
}

/** Projekt → Dateimodell nach AR APC (ADR 0057). Verluste werden als Hinweise gemeldet. */

interface Planned {
  readonly module: PlcModule;
  readonly device: Device;
  readonly label: string;
  readonly channels: readonly PlcChannel[];
}

interface Station {
  readonly station: PlcStation;
  readonly modules: readonly Planned[];
  controller: Station | null;
  cpu: Planned | null;
}

const clip = (s: string): string => s.slice(0, PlcApcLimits.maxTextLength);
const ioTypeOf = (c: PlcChannel): PlcApcIoType => PlcSignalTypeInfo[c.signalType].area;

/** Adressbereiche je lückenloser Folge gleicher Richtung, in Kanalreihenfolge; Länge in Bit. */
function addressRanges(
  channels: readonly PlcChannel[],
  incomplete: ReadonlySet<PlcApcIoType>,
): PlcApcAddress[] {
  const ranges: { ioType: PlcApcIoType; start: number; end: number }[] = [];
  let last: (typeof ranges)[number] | undefined;
  for (const c of channels) {
    const ioType = ioTypeOf(c);
    if (c.address === null || incomplete.has(ioType)) continue;
    const bits = plcAddressBits(c.signalType, c.address);
    if (last?.ioType === ioType && last.end === bits.start) last.end = bits.end;
    else ranges.push((last = { ioType, ...bits }));
  }
  return ranges.map((r) => ({
    ioType: r.ioType,
    startAddress: Math.floor(r.start / 8),
    bitOffset: r.start % 8,
    length: r.end - r.start,
  }));
}

/** `0.3` bzw. `W64`, ohne Richtung; '' ohne Adresse. */
function logicalAddress(c: PlcChannel): string {
  return formatPlcAddress(c.signalType, c.address, 'international').replace(/^[IQ]/, '');
}

export const buildPlcApc: BuildPlcApc = ({ state, projectName, assignments }) => {
  const exchange = exportPlcExchange(state);
  if (!exchange.ok) return err(exchange.error);
  if (state.plcStations.size === 0) {
    return err(
      ecadError('VALIDATION_FAILED', { reason: 'noStation' }, 'plc apc export without station'),
    );
  }
  const notices = createNotices(PlcApcExportNoticeCodes);
  const nat = createNaturalCompare();
  const designation = createPlcDesignations(state);
  const fullName = (device: Device): string => {
    const d = plcExchangeDesignation(state, device);
    const chain = [
      ...d.functionCodes.map((code) => ({ aspect: 'function' as const, code })),
      ...d.locationCodes.map((code) => ({ aspect: 'location' as const, code })),
    ];
    return `${formatDesignation(chain, 'repeatPrefix')}-${d.productCode}`;
  };

  // --- Stationen und Baugruppen in Berichtsreihenfolge ------------------------------------------
  const planned = new Map<EntityId | null, Planned[]>();
  for (const module of orderPlcModules(state, nat, designation)) {
    const device = state.devices.get(module.deviceId);
    if (device === undefined) continue;
    const item: Planned = {
      module,
      device,
      label: fullName(device),
      channels: state.getPlcChannelIds(module.id).flatMap((id) => state.plcChannels.get(id) ?? []),
    };
    const list = planned.get(module.stationId);
    if (list === undefined) planned.set(module.stationId, [item]);
    else list.push(item);
  }
  for (const m of planned.get(null) ?? []) notices.add('moduleWithoutStation', m.label);

  const all = [...state.plcStations.values()].sort((a, b) => nat(a.name, b.name));
  const stations: Station[] = all
    .filter((s) => s.controllerId === null)
    .flatMap((c) => [c, ...all.filter((s) => s.controllerId === c.id)])
    .map((station) => ({
      station,
      modules: planned.get(station.id) ?? [],
      controller: null,
      cpu: null,
    }));
  const stationById = new Map(stations.map((s) => [s.station.id, s]));

  // --- Netze -------------------------------------------------------------------------------------
  const moduleByDevice = new Map<EntityId, Planned>();
  const stationOfDevice = new Map<EntityId, EntityId>();
  for (const s of stations) {
    for (const m of s.modules) {
      moduleByDevice.set(m.device.id, m);
      stationOfDevice.set(m.device.id, s.station.id);
    }
  }
  const stationNets = new Map<EntityId, Set<EntityId>>();
  const subnets: PlcApcSubnet[] = [];
  for (const network of [...state.busNetworks.values()].sort((a, b) => nat(a.name, b.name))) {
    const type = plcApcBusType(network.protocol);
    if (type === null) {
      notices.add('busTypeUnknown', network.name);
      continue;
    }
    const profinet = type === 'Ethernet' && /profinet/i.test(network.protocol);
    const nodes = state
      .getBusNodeIds(network.id)
      .flatMap((id) => state.busNodes.get(id) ?? [])
      .sort((a, b) => nat(designation(a.deviceId), designation(b.deviceId)))
      .flatMap((node) => {
        const module = moduleByDevice.get(node.deviceId);
        const label = `${network.name} · ${designation(node.deviceId)}`;
        if (module === undefined || node.address === '') {
          notices.add('nodeSkipped', label);
          return [];
        }
        const station = stationOfDevice.get(node.deviceId) ?? '';
        const nets = stationNets.get(station) ?? new Set<EntityId>();
        stationNets.set(station, nets.add(network.id));
        if (node.nodeName !== '' && !profinet) notices.add('nodeNameLost', label);
        return [
          {
            moduleKey: module.label,
            address: node.address,
            ...(node.nodeName !== '' && profinet ? { deviceName: node.nodeName } : {}),
          },
        ];
      });
    subnets.push({ name: network.name, type, nodes });
  }

  // --- Steuerung und Zentralbaugruppe ------------------------------------------------------------
  for (const s of stations) {
    const controllerId = s.station.controllerId;
    if (controllerId === null) continue;
    const controller = stationById.get(controllerId);
    const own = stationNets.get(s.station.id);
    const theirs = stationNets.get(controllerId);
    if (controller !== undefined && [...(own ?? [])].some((n) => theirs?.has(n) === true)) {
      s.controller = controller;
    } else {
      notices.add('controllerLinkLost', s.station.name);
    }
  }
  for (const s of stations) {
    // Zentralbaugruppe nur in Steuerungen; dezentrale Stationen haben eine Kopfstation.
    if (s.station.controllerId !== null) continue;
    const empty = s.modules.filter((m) => m.channels.length === 0);
    s.cpu = empty[0] ?? s.modules[0] ?? null;
    if (s.cpu !== null && empty.length !== 1) {
      notices.add('cpuAssumed', s.cpu.label, { module: s.cpu.label });
    }
  }
  /** Zentralbaugruppe für die Symbole einer Station; ohne Verbindung nur, wenn es genau eine gibt. */
  const cpus = stations.flatMap((s) => (s.cpu === null ? [] : [s.cpu]));
  const cpuOf = (s: Station): Planned | null =>
    s.cpu ?? s.controller?.cpu ?? (cpus.length === 1 ? (cpus[0] ?? null) : null);

  // --- Geräte ------------------------------------------------------------------------------------
  const tagNames = new Map<Planned, Set<string>>();
  const devices = stations.map((s) => {
    const headModule =
      s.station.controllerId === null ? undefined : s.modules.find((m) => m.channels.length === 0);
    const cpu = cpuOf(s);
    const modules = s.modules.map((m): PlcApcModule => {
      const counts = new Map<string, number>();
      const missing = new Set<PlcApcIoType>();
      const present = new Set<PlcApcIoType>();
      for (const c of m.channels) (c.address === null ? missing : present).add(ioTypeOf(c));
      const incomplete = new Set([...missing].filter((t) => present.has(t)));
      if (incomplete.size > 0) notices.add('addressPartlyMissing', m.label);

      const channels = m.channels.map((c): PlcApcChannel => {
        const info = PlcSignalTypeInfo[c.signalType];
        const type = info.bits === 16 ? 'analog' : 'digital';
        const key = `${type}|${info.area}`;
        const number = counts.get(key) ?? 0;
        counts.set(key, number + 1);
        const comment = assignments.channels.get(c.id)?.effectiveComment ?? c.comment;
        const label = `${m.label}:${c.name}`;
        let tag: PlcApcChannel['tag'] = null;
        if (cpu === null) {
          if (c.tagName !== '' || comment !== '') notices.add('tagsWithoutCpu', label);
        } else if (c.tagName === '') {
          if (comment !== '') notices.add('commentWithoutTag', label);
        } else {
          const used = tagNames.get(cpu) ?? new Set<string>();
          tagNames.set(cpu, used);
          if (used.has(c.tagName)) {
            notices.add('duplicateTag', `${label} (${c.tagName})`);
          } else {
            used.add(c.tagName);
            tag = {
              name: c.tagName,
              dataType: type === 'analog' ? 'WORD' : 'BOOL',
              ioType: info.area,
              logicalAddress: logicalAddress(c),
              ...(comment === '' ? {} : { comment: clip(comment) }),
            };
          }
        }
        return { name: c.name, type, ioType: info.area, number, length: info.bits, tag };
      });

      const article = plcApcArticle(state, m.device.id);
      if (article === undefined) notices.add('typeUnknown', m.label);

      const d = plcExchangeDesignation(state, m.device);
      const aspect = (kind: 'function' | 'location', codes: readonly string[]): string =>
        formatDesignation(
          codes.map((code) => ({ aspect: kind, code })),
          'repeatPrefix',
        );
      const plant = aspect('function', d.functionCodes);
      const location = aspect('location', d.locationCodes);
      return {
        key: m.label,
        name: m.label,
        rack: m.module.rack,
        slot: m.module.slot,
        itemType: m === s.cpu ? 'cpu' : m === headModule ? 'headModule' : 'other',
        typeIdentifier:
          article === undefined
            ? PlcApcNames.unknownType
            : `${PlcApcNames.orderNumberPrefix}${article.orderNumber}`,
        ...(m.module.typeLabel === '' ? {} : { typeName: m.module.typeLabel }),
        ...(article === undefined ? {} : { manufacturer: article.manufacturer }),
        ...(m.device.description === '' ? {} : { comment: clip(m.device.description) }),
        ...(plant === '' ? {} : { plantDesignation: plant }),
        ...(location === '' ? {} : { locationDesignation: location }),
        productDesignation: `-${d.productCode}`,
        addresses: addressRanges(m.channels, incomplete),
        channels,
      };
    });
    return {
      name: s.station.name,
      ...(s.station.description === '' ? {} : { comment: s.station.description }),
      controller: s.controller?.station.name ?? null,
      modules,
    };
  });

  const model = validatePlcApc({
    projectName: clip(projectName.trim()) || 'ECAD Studio',
    devices,
    subnets,
  });
  if (!model.ok) return err(model.error);
  return ok({ model: model.value, notices: notices.list() });
};
