/**
 * Die vier Funktionen aus core, die io für den SPS-Austausch braucht.
 *
 * M7: T2 – ATTRAPPE. `formatPlcAddress`, `parsePlcAddress`, `validatePlcExchange` und `plcCsvScope`
 * entstehen gleichzeitig in core. Nach dem T2-Merge wird diese Datei durch den Re-Export aus
 * `@ecad/core` ersetzt; bis dahin prüft die Attrappe nur das, was die io-Tests brauchen.
 */
import type {
  EcadResult,
  FormatPlcAddress,
  ParsePlcAddress,
  PlcAddressStyle,
  PlcCsvScope,
  PlcExchangeModel,
  ValidatePlcExchange,
} from '@ecad/core';
import { PlcLimits, PlcSignalTypeInfo, ecadError, err, ok } from '@ecad/core';

const Prefixes: Readonly<Record<PlcAddressStyle, readonly [string, string, string, string]>> = {
  german: ['E', 'A', 'EW', 'AW'],
  international: ['I', 'Q', 'IW', 'QW'],
  iec: ['%IX', '%QX', '%IW', '%QW'],
};

export const formatPlcAddress: FormatPlcAddress = (signalType, address, style) => {
  if (address === null) return '';
  const { area, bits } = PlcSignalTypeInfo[signalType];
  const [i, q, iw, qw] = Prefixes[style];
  if (bits === 16) return `${area === 'input' ? iw : qw}${address.byte}`;
  return `${area === 'input' ? i : q}${address.byte}.${address.bit ?? 0}`;
};

const invalid = (reason: string, path = ''): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason, path }, `${path}: ${reason}`));

export const parsePlcAddress: ParsePlcAddress = (text) => {
  const t = text.replace(/\s+/g, '').toUpperCase();
  const m = /^(%IX|%QX|%IW|%QW|%I|%Q|EW|AW|IW|QW|E|A|I|Q)(\d+)(?:\.(\d+))?$/.exec(t);
  if (m === null) return invalid('syntax');
  const prefix = m[1] ?? '';
  const word = prefix.endsWith('W');
  if (word !== (m[3] === undefined)) return invalid('syntax');
  const byte = Number(m[2]);
  const bit = word ? null : Number(m[3]);
  if (byte > PlcLimits.maxByteAddress) return invalid('byteRange');
  if (bit !== null && bit > 7) return invalid('bitRange');
  return ok({
    area: /^(%I|E|I)/.test(prefix) ? 'input' : 'output',
    bits: word ? 16 : 1,
    address: { byte, bit },
  });
};

export const validatePlcExchange: ValidatePlcExchange = (payload) => {
  const model = payload as PlcExchangeModel;
  const seen = new Set<string>();
  const unique = (...key: unknown[]): boolean => {
    const k = JSON.stringify(key);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  };
  for (const station of model.stations) {
    if (!unique('station', station.name)) return invalid('duplicateStation', station.name);
    for (const module of station.modules) {
      if (!unique('module', module.designation)) return invalid('duplicateModule');
      for (const n of [module.rack, module.slot]) {
        if (!Number.isInteger(n) || n < 0 || n > PlcLimits.maxSlot) return invalid('outOfRange');
      }
      for (const c of module.channels) {
        if (!unique('channel', module.designation, c.name)) return invalid('duplicateChannel');
        if (!new RegExp(PlcLimits.channelNamePattern).test(c.name)) return invalid('channelName');
        const a = c.address;
        if (a !== null) {
          const digital = PlcSignalTypeInfo[c.signalType].bits === 1;
          if (digital !== (a.bit !== null)) return invalid('bitMismatch', c.name);
          if (a.byte < 0 || a.byte > PlcLimits.maxByteAddress) return invalid('outOfRange');
          if (a.bit !== null && (a.bit < 0 || a.bit > 7)) return invalid('outOfRange');
        }
      }
    }
  }
  return ok(model);
};

export const plcCsvScope: PlcCsvScope = (model) => ({
  stations: model.stations
    .filter((s) => s.modules.length > 0)
    .map((s) => ({
      name: s.name,
      controller: s.controller,
      modules: s.modules.map((m) => ({
        designation: m.designation,
        rack: m.rack,
        slot: m.slot,
        channels: m.channels,
      })),
    })),
});
