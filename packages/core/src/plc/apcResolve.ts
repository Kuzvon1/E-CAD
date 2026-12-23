import { DeviceLimits, type Device } from '../contracts/device';
import type { DocumentState } from '../contracts/commands';
import {
  PlcLimits,
  PlcSignalTypeInfo,
  type PlcAddress,
  type PlcChannel,
  type PlcModule,
  type PlcSignalType,
  type PlcStation,
} from '../contracts/plc';
import {
  PlcApcImportNoticeCodes,
  PlcApcNames,
  type PlcApcChannel,
  type PlcApcDevice,
  type PlcApcModule,
  type ResolvePlcApc,
} from '../contracts/plcApc';
import type {
  PlcExchangeChannel,
  PlcExchangeDesignation,
  PlcExchangeModel,
  PlcExchangeModule,
  PlcExchangeNetwork,
  PlcExchangeStation,
} from '../contracts/plcExchange';
import { createNaturalCompare } from '../connectivity/natural';
import { err, ok } from '../result';
import { parseDeviceDesignation, proposeProductCode } from '../rules/deviceDesignation';
import { plcAddressBits } from './addressSpace';
import { parsePlcAddress } from './address';
import { plcApcArticle } from './apcBuild';
import { plcApcBusType } from './apcBus';
import { createNotices } from './apcNotices';
import { validatePlcApc } from './apcValidate';
import { orderPlcModules } from './assignments';
import { plcExchangeDesignation } from './exchange';
import { validatePlcExchange } from './exchangeValidate';

/**
 * Dateimodell nach AR APC → Austauschmodell für dieses Projekt (ADR 0057). Was die Datei nicht kennt, kommt aus
 * dem Projekt, damit der Import nichts leert. Vorschau und Befehl sind danach die aus M7.
 */

type Notices = ReturnType<typeof createNotices<(typeof PlcApcImportNoticeCodes)[number]>>;

const signalTypeOf = (c: PlcApcChannel): PlcSignalType =>
  c.type === 'digital'
    ? c.ioType === 'input'
      ? 'digitalInput'
      : 'digitalOutput'
    : c.ioType === 'input'
      ? 'analogInput'
      : 'analogOutput';

/** Einzeilig, ohne Randleerzeichen und ohne führendes `'`, höchstens `max` Zeichen. */
function clean(value: string, max: number): string {
  return value
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .replace(/^['\s]+/, '')
    .slice(0, max)
    .replace(/[\ud800-\udbff]$/, '')
    .trim();
}

/** Wie `clean`; meldet `textAdjusted`, wenn sich etwas ändert. */
function fit(notices: Notices, value: string, max: number, label: string): string {
  const result = clean(value, max);
  if (result !== value) notices.add('textAdjusted', label);
  return result;
}

/** Eindeutiger Name innerhalb `used`. */
function unique(used: Set<string>, name: string, max: number): string {
  let result = name;
  for (let i = 2; used.has(result); i++) {
    const suffix = `_${String(i)}`;
    result = `${name.slice(0, max - suffix.length)}${suffix}`;
  }
  used.add(result);
  return result;
}

const withSign = (text: string | undefined, sign: string): string => {
  const t = text?.trim() ?? '';
  return t === '' || t.startsWith(sign) ? t : `${sign}${t}`;
};

function parseDesignationText(text: string): PlcExchangeDesignation | null {
  for (const style of ['repeatPrefix', 'dotSeparated'] as const) {
    const parsed = parseDeviceDesignation(text, style);
    if (parsed.ok && parsed.value.productCode !== '') return parsed.value;
  }
  return null;
}

/**
 * Kennzeichen aus den drei IEC-Angaben, sonst aus dem Namen. Ein Name zählt nur mit Vorzeichen: `DI8` ist eine
 * Bezeichnung, `-A2` ein Kennzeichen.
 */
function fileDesignation(module: PlcApcModule): PlcExchangeDesignation | null {
  const aspects = `${withSign(module.plantDesignation, '=')}${withSign(module.locationDesignation, '+')}`;
  const product = withSign(module.productDesignation, '-');
  if (product !== '') {
    const parsed = parseDesignationText(`${aspects}${product}`);
    if (parsed !== null) return parsed;
  }
  const name = module.name.trim();
  if (!/^[=+-]/.test(name)) return null;
  const parsed = parseDesignationText(name);
  if (parsed === null) return null;
  if (parsed.functionCodes.length + parsed.locationCodes.length > 0 || aspects === '') {
    return parsed;
  }
  return parseDesignationText(`${aspects}-${parsed.productCode}`) ?? parsed;
}

const designationKey = (d: PlcExchangeDesignation): string =>
  JSON.stringify([d.functionCodes, d.locationCodes, d.productCode]);

/** Adresse am Symbol: `0.3`, `W64`, auch mit Richtung (`I0.3`, `E0.3`, `%IW64`). */
function symbolAddress(text: string, signalType: PlcSignalType): PlcAddress | null {
  const compact = text.replace(/\s+/g, '').toUpperCase();
  const info = PlcSignalTypeInfo[signalType];
  const full = /^[0-9W]/.test(compact) ? `${info.area === 'input' ? 'I' : 'Q'}${compact}` : compact;
  const parsed = parsePlcAddress(full);
  if (!parsed.ok || parsed.value.area !== info.area || parsed.value.bits !== info.bits) return null;
  return parsed.value.address;
}

/** Bitposition → Adresse innerhalb der Grenzen; `null` = nicht darstellbar. */
function addressAt(bit: number, bits: 1 | 16): PlcAddress | null {
  const byte = Math.floor(bit / 8);
  if (byte > PlcLimits.maxByteAddress - (bits === 16 ? 1 : 0)) return null;
  if (bits === 1) return { byte, bit: bit % 8 };
  return bit % 8 === 0 ? { byte, bit: null } : null;
}

const widthOf = (c: PlcApcChannel): number => c.length ?? (c.type === 'digital' ? 1 : 16);

/**
 * Bitpositionen aus den Adressbereichen der Baugruppe, je Richtung aus der Kanalnummer, nie aus der Reihenfolge
 * der Datei. Lieber keine Adresse als eine geratene: Eine Richtung mit gemischten Signalarten oder Breiten bleibt
 * ohne, ebenso eine Nummerierung, die nicht 0..n-1 ist, solange bei mehreren Arten offen ist, ob je Art neu oder
 * über die Baugruppe gezählt wird (das Dokument sagt nur „ab 0“), und jede Stelle außerhalb eines bekannten
 * Bereichs.
 */
function rangeAddresses(module: PlcApcModule): ReadonlyMap<PlcApcChannel, number> {
  const out = new Map<PlcApcChannel, number>();
  const numbers = new Set(module.channels.map((c) => c.number));
  const kinds = new Set(module.channels.map((c) => `${c.type}|${c.ioType}`));
  // Dieselbe Nummer in zwei Arten beweist, dass je Art neu gezählt wird.
  const perKind = kinds.size === 1 || numbers.size < module.channels.length;

  for (const ioType of ['input', 'output'] as const) {
    const ranges = module.addresses.filter((a) => a.ioType === ioType);
    const channels = module.channels.filter((c) => c.ioType === ioType);
    const [first] = ranges;
    const [sample] = channels;
    if (first === undefined || sample === undefined) continue;
    const width = widthOf(sample);
    if (width === 0 || channels.some((c) => c.type !== sample.type || widthOf(c) !== width)) {
      continue;
    }
    // Nummern sind je Art eindeutig: lückenlos ab 0 genau dann, wenn die größte n-1 ist.
    const complete = channels.every((c) => c.number < channels.length);
    if (!complete && !perKind) continue;
    const total = ranges.reduce<number | null>(
      (sum, r) => (sum === null || r.length === null ? null : sum + r.length),
      0,
    );
    const needed = channels.length * width;
    if (total !== null && total < needed) continue;
    // Mehrere Bereiche nur, wenn die Rechnung genau aufgeht.
    if (
      ranges.length > 1 &&
      (!complete || total !== needed || ranges.some((r) => (r.length ?? 0) % width !== 0))
    ) {
      continue;
    }
    for (const c of channels) {
      let offset = c.number * width;
      for (const r of ranges) {
        if (r.length === null || offset + width <= r.length) {
          out.set(c, r.startAddress * 8 + r.bitOffset + offset);
          break;
        }
        offset -= r.length;
      }
    }
  }
  return out;
}

/** Die Stelle liegt außerhalb aller Bereiche ihrer Richtung; ohne bekannte Längen ist das nicht zu sagen. */
function outsideRanges(
  ranges: PlcApcModule['addresses'],
  address: PlcAddress,
  bits: 1 | 16,
): boolean {
  const { start, end } = plcAddressBits(bits === 16 ? 'analogInput' : 'digitalInput', address);
  return (
    ranges.length > 0 &&
    ranges.every((r) => {
      // Länge 0: vorhanden, aber nicht zuordenbar (Leser, Unterbaugruppen) – sagt nichts über das Symbol.
      if (r.length === null || r.length === 0) return false;
      const from = r.startAddress * 8 + r.bitOffset;
      return start < from || end > from + r.length;
    })
  );
}

const sameAddress = (a: PlcAddress, b: PlcAddress): boolean => a.byte === b.byte && a.bit === b.bit;

interface Resolved {
  readonly module: PlcApcModule;
  readonly station: string;
  designation: PlcExchangeDesignation | null;
}

export const resolvePlcApc: ResolvePlcApc = (state, input, assignments) => {
  const valid = validatePlcApc(input);
  if (!valid.ok) return err(valid.error);
  const file = valid.value;
  const notices: Notices = createNotices(PlcApcImportNoticeCodes);

  const stationByName = new Map<string, PlcStation>();
  for (const s of state.plcStations.values()) stationByName.set(s.name, s);

  // --- Stationsnamen -----------------------------------------------------------------------------
  const stationNames = new Set<string>();
  const nameOfDevice = new Map<PlcApcDevice, string>();
  const nameByFileName = new Map<string, string>();
  for (const device of file.devices) {
    const name = unique(stationNames, fit(notices, device.name, 64, device.name) || 'Station', 64);
    nameOfDevice.set(device, name);
    nameByFileName.set(device.name, name);
  }

  // --- Vorhandene Baugruppen ---------------------------------------------------------------------
  const projectModules = orderPlcModules(state, createNaturalCompare()).flatMap((module) => {
    const device = state.devices.get(module.deviceId);
    return device === undefined
      ? []
      : [{ module, device, designation: plcExchangeDesignation(state, device) }];
  });
  const byDesignation = new Map(
    projectModules
      .filter((m) => m.device.productCode !== '')
      .map((m) => [designationKey(m.designation), m]),
  );
  const bySlot = new Map<string, (typeof projectModules)[number]>();
  const slotKey = (station: string, rack: number, slot: number): string =>
    JSON.stringify([station, rack, slot]);
  for (const m of projectModules) {
    const station =
      m.module.stationId === null ? undefined : state.plcStations.get(m.module.stationId);
    if (station === undefined || m.device.productCode === '') continue;
    const key = slotKey(station.name, m.module.rack, m.module.slot);
    if (!bySlot.has(key)) bySlot.set(key, m);
  }

  // --- Kennzeichen -------------------------------------------------------------------------------
  const taken = new Set<string>();
  const resolved: Resolved[] = [];
  for (const device of file.devices) {
    const station = nameOfDevice.get(device) ?? '';
    for (const module of device.modules) {
      if (
        module.slot === null ||
        module.slot > PlcLimits.maxSlot ||
        module.rack > PlcLimits.maxRack
      ) {
        notices.add('positionUnsupported', module.name);
        continue;
      }
      const designation = fileDesignation(module);
      if (designation !== null) taken.add(designationKey(designation));
      resolved.push({ module, station, designation });
    }
  }
  const undesignated = resolved.filter((r) => r.designation === null);
  if (undesignated.length > 0) {
    const open = undesignated.filter((r) => {
      const found = bySlot.get(slotKey(r.station, r.module.rack, r.module.slot ?? 0));
      if (found === undefined || taken.has(designationKey(found.designation))) return true;
      r.designation = found.designation;
      taken.add(designationKey(found.designation));
      notices.add('matchedBySlot', r.module.name);
      return false;
    });
    assignDesignations(state, open, resolved, projectModules, taken, notices);
  }

  // --- Baugruppen und Kanäle ---------------------------------------------------------------------
  const designationByKey = new Map<string, PlcExchangeDesignation>();
  const resolvedByStation = new Map<string, Resolved[]>();
  for (const r of resolved) {
    const list = resolvedByStation.get(r.station);
    if (list === undefined) resolvedByStation.set(r.station, [r]);
    else list.push(r);
  }

  const exchangeModule = (r: Resolved): PlcExchangeModule | [] => {
    const { module } = r;
    const designation = r.designation;
    if (designation === null || module.slot === null) return [];
    designationByKey.set(module.key, designation);
    const existing = byDesignation.get(designationKey(designation));
    const label = module.name;
    const article = existing === undefined ? undefined : plcApcArticle(state, existing.device.id);
    const projectType =
      article === undefined ? null : `${PlcApcNames.orderNumberPrefix}${article.orderNumber}`;
    if (
      module.typeIdentifier !== null &&
      module.typeIdentifier !== '' &&
      module.typeIdentifier !== PlcApcNames.unknownType &&
      module.typeIdentifier !== projectType
    ) {
      notices.add('typeNotImported', `${label} (${module.typeIdentifier.slice(0, 80)})`);
    }
    const description =
      module.comment === undefined || module.comment === ''
        ? undefined
        : existing?.device.description === module.comment
          ? module.comment
          : fit(notices, module.comment, DeviceLimits.descriptionMaxLength, label);
    const typeLabel =
      module.typeName === undefined || module.typeName === ''
        ? undefined
        : fit(notices, module.typeName, PlcLimits.textMaxLength, label);
    return {
      designation,
      ...(description === undefined ? {} : { description }),
      ...(typeLabel === undefined ? {} : { typeLabel }),
      rack: module.rack,
      slot: module.slot,
      channels: exchangeChannels(module, existing?.module),
    };
  };

  const exchangeChannels = (
    module: PlcApcModule,
    current: PlcModule | undefined,
  ): PlcExchangeChannel[] => {
    const existing =
      current === undefined
        ? []
        : state.getPlcChannelIds(current.id).flatMap((id) => state.plcChannels.get(id) ?? []);
    const byType = new Map<PlcSignalType, PlcChannel[]>();
    for (const c of existing) {
      const list = byType.get(c.signalType);
      if (list === undefined) byType.set(c.signalType, [c]);
      else list.push(c);
    }
    const names = new Set(existing.map((c) => c.name));
    const ranges = rangeAddresses(module);
    return module.channels.flatMap((c): PlcExchangeChannel | [] => {
      const signalType = signalTypeOf(c);
      const { bits } = PlcSignalTypeInfo[signalType];
      const label = `${module.name}:${c.name}`;
      if (c.length !== null && c.length !== bits) {
        notices.add('channelWidthUnsupported', label);
        return [];
      }
      const before = byType.get(signalType)?.[c.number];
      const name =
        before?.name ?? unique(names, fit(notices, c.name, 16, label) || String(c.number), 16);

      // Adresse: am Symbol, sonst aus Bereich und Kanalnummer, sonst die vorhandene.
      const symbolText = c.tag?.logicalAddress ?? '';
      const fromSymbol = symbolText === '' ? null : symbolAddress(symbolText, signalType);
      const at = ranges.get(c);
      const fromRange = at === undefined ? null : addressAt(at, bits);
      const own = module.addresses.filter((a) => a.ioType === c.ioType);
      if (
        fromSymbol !== null &&
        (fromRange === null
          ? outsideRanges(own, fromSymbol, bits)
          : !sameAddress(fromRange, fromSymbol))
      ) {
        notices.add('addressMismatch', label);
      }
      const address = fromSymbol ?? fromRange;
      if (address === null && (own.length > 0 || symbolText !== '')) {
        notices.add('addressUnreadable', label);
      }

      let tagName = before?.tagName ?? '';
      let comment = before?.comment ?? '';
      if (c.tag !== null) {
        const underscored = c.tag.name.trim().replace(/\s+/g, '_');
        const fitted = clean(underscored, 128);
        if (fitted !== c.tag.name) notices.add('textAdjusted', label);
        if (fitted !== '') tagName = fitted;
        const text = c.tag.comment ?? '';
        const effective =
          before === undefined
            ? ''
            : (assignments.channels.get(before.id)?.effectiveComment ?? before.comment);
        if (text !== '' && text !== effective) {
          comment = fit(notices, text, PlcLimits.textMaxLength, label);
        }
      }
      return {
        name,
        signalType,
        address: address ?? before?.address ?? null,
        tagName,
        comment,
        signal: before?.signal ?? '',
        terminals: before?.terminals ?? [],
      };
    });
  };

  // --- Stationen ---------------------------------------------------------------------------------
  const inFile = new Set(nameOfDevice.values());
  const controllerNames = new Map<string, string | null>(
    file.devices.map((d) => [
      nameOfDevice.get(d) ?? '',
      d.controller === null ? null : (nameByFileName.get(d.controller) ?? null),
    ]),
  );
  /** Nennt die Datei keine Steuerung, bleibt die des Projekts, soweit das Modell dabei einstufig bleibt. */
  const used = new Set([...controllerNames.values()].filter((c) => c !== null));
  for (const [name, controller] of controllerNames) {
    if (controller !== null || used.has(name)) continue;
    const current = stationByName.get(name)?.controllerId ?? null;
    const kept = current === null ? undefined : state.plcStations.get(current)?.name;
    if (kept === undefined || kept === name) continue;
    if (inFile.has(kept) && (controllerNames.get(kept) ?? null) !== null) continue;
    controllerNames.set(name, kept);
  }

  const stations: PlcExchangeStation[] = file.devices.map((device) => {
    const name = nameOfDevice.get(device) ?? '';
    const description =
      device.comment === undefined || device.comment === ''
        ? undefined
        : fit(notices, device.comment, PlcLimits.textMaxLength, name);
    return {
      name,
      ...(description === undefined ? {} : { description }),
      controller: controllerNames.get(name) ?? null,
      modules: (resolvedByStation.get(name) ?? []).flatMap(exchangeModule),
    };
  });

  // --- Netze -------------------------------------------------------------------------------------
  const projectNetworks = new Map([...state.busNetworks.values()].map((n) => [n.name, n]));
  const deviceByDesignation = new Map<string, Device>();
  for (const device of state.devices.values()) {
    if (device.productCode === '') continue;
    deviceByDesignation.set(designationKey(plcExchangeDesignation(state, device)), device);
  }
  const networkNames = new Set<string>();
  const networks: PlcExchangeNetwork[] = file.subnets.map((subnet) => {
    const name = unique(networkNames, fit(notices, subnet.name, 64, subnet.name) || 'Netz', 64);
    const current = projectNetworks.get(name);
    const type = clean(subnet.type, PlcLimits.textMaxLength);
    const profinet = subnet.nodes.some((n) => (n.deviceName ?? '') !== '');
    const unchanged =
      current !== undefined &&
      (current.protocol === subnet.type ||
        plcApcBusType(current.protocol)?.toLowerCase() === type.toLowerCase());
    const currentNodes = new Map(
      current === undefined
        ? []
        : state
            .getBusNodeIds(current.id)
            .flatMap((id) => state.busNodes.get(id) ?? [])
            .map((n) => [n.deviceId, n]),
    );
    return {
      name,
      protocol: unchanged
        ? current.protocol
        : profinet && type.toLowerCase() === 'ethernet'
          ? 'Profinet'
          : type,
      description: current?.description ?? '',
      nodes: subnet.nodes.flatMap((node) => {
        const designation = designationByKey.get(node.moduleKey);
        if (designation === undefined) {
          notices.add('nodeSkipped', `${name} · ${node.moduleKey}`);
          return [];
        }
        const device = deviceByDesignation.get(designationKey(designation));
        const before = device === undefined ? undefined : currentNodes.get(device.id);
        const label = `${name} · ${node.moduleKey}`;
        const address = fit(notices, node.address, PlcLimits.textMaxLength, label);
        const nodeName = fit(notices, node.deviceName ?? '', PlcLimits.textMaxLength, label);
        return [
          {
            designation,
            address: address || (before?.address ?? ''),
            nodeName: nodeName || (before?.nodeName ?? ''),
          },
        ];
      }),
    };
  });

  const model: PlcExchangeModel = { stations, networks };
  const checked = validatePlcExchange(model);
  if (!checked.ok) return err(checked.error);
  return ok({ model: checked.value, notices: notices.list() });
};

/**
 * Neue Kennzeichen für Baugruppen ohne Kennzeichen und ohne Platz im Projekt: Struktur der übrigen Baugruppen der
 * Station, nächste freie Nummer nach den Kennzeichnungsregeln des Projekts.
 */
function assignDesignations(
  state: DocumentState,
  open: readonly Resolved[],
  resolved: readonly Resolved[],
  projectModules: readonly {
    readonly module: PlcModule;
    readonly designation: PlcExchangeDesignation;
  }[],
  taken: Set<string>,
  notices: Notices,
): void {
  if (open.length === 0) return;
  type Structure = Pick<PlcExchangeDesignation, 'functionCodes' | 'locationCodes'>;
  const structureKey = (s: Structure): string => JSON.stringify([s.functionCodes, s.locationCodes]);
  const ofStation = new Map<string, Structure>();
  for (const r of resolved) {
    if (r.designation !== null && !ofStation.has(r.station)) {
      ofStation.set(r.station, r.designation);
    }
  }
  for (const m of projectModules) {
    const station =
      m.module.stationId === null ? undefined : state.plcStations.get(m.module.stationId);
    if (station !== undefined && !ofStation.has(station.name)) {
      ofStation.set(station.name, m.designation);
    }
  }
  const settings = state.settings.designation;
  const scopeOf = (s: Structure): string =>
    settings.numberingScope === 'project' ? '' : structureKey(s);
  // Kennbuchstabe nach den Projekteinstellungen; gezählt wird wie bei der Auto-BMK, aber in einem Durchlauf.
  const letter = proposeProductCode(
    [],
    { functionKind: 'plcDigitalInput', functionNodeId: null, locationNodeId: null },
    settings,
  ).replace(/[0-9]+$/, '');
  const scopes = new Map<string, { readonly used: Set<number>; next: number; highest: number }>();
  const scope = (structure: Structure) => {
    const key = scopeOf(structure);
    let found = scopes.get(key);
    if (found === undefined) scopes.set(key, (found = { used: new Set(), next: 1, highest: 0 }));
    return found;
  };
  const take = (structure: Structure, productCode: string): void => {
    if (!productCode.startsWith(letter)) return;
    const digits = productCode.slice(letter.length);
    if (!/^[0-9]{1,8}$/.test(digits)) return;
    const s = scope(structure);
    s.used.add(Number(digits));
    s.highest = Math.max(s.highest, Number(digits));
  };
  for (const device of state.devices.values()) {
    take(plcExchangeDesignation(state, device), device.productCode);
  }
  for (const r of resolved) {
    if (r.designation !== null) take(r.designation, r.designation.productCode);
  }
  for (const r of open) {
    const structure = ofStation.get(r.station) ?? { functionCodes: [], locationCodes: [] };
    const s = scope(structure);
    let designation: PlcExchangeDesignation;
    do {
      if (settings.numbering === 'increment') s.next = s.highest + 1;
      else while (s.used.has(s.next)) s.next++;
      const productCode = `${letter}${String(s.next)}`;
      take(structure, productCode);
      designation = {
        functionCodes: structure.functionCodes,
        locationCodes: structure.locationCodes,
        productCode,
      };
    } while (taken.has(designationKey(designation)));
    taken.add(designationKey(designation));
    r.designation = designation;
    notices.add('designationAssigned', `${r.module.name} → -${designation.productCode}`);
  }
}
