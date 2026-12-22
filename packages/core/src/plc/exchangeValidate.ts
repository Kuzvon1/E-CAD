import { DeviceLimits } from '../contracts/device';
import { StructureLimits } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import { PlcLimits, PlcSignalTypeInfo, PlcSignalTypes } from '../contracts/plc';
import type { PlcCsvScope, PlcExchangeModel, ValidatePlcExchange } from '../contracts/plcExchange';
import { ValidationFailure, asRec, fail, int, oneOf, str, type Rec } from '../model/primitives';
import { ecadError, err, ok } from '../result';

/**
 * Prüfung des neutralen Austauschmodells (ADR 0042) und Kürzen auf den CSV-Umfang. Rein; für io-Leser und den
 * Main-Prozess. Fehler → `VALIDATION_FAILED` mit `params.reason` und `params.field` (Pfad im Modell).
 */

const NamePattern = new RegExp(PlcLimits.namePattern);
const ChannelNamePattern = new RegExp(PlcLimits.channelNamePattern);
const TerminalPattern = new RegExp(PlcLimits.terminalNamePattern);
const TagNamePattern = new RegExp(PlcLimits.tagNamePattern);
const TextPattern = new RegExp(PlcLimits.textPattern);
const CodePattern = new RegExp(StructureLimits.codePattern);
const ProductCodePattern = new RegExp(DeviceLimits.productCodePattern);

/** Genau diese Schlüssel; `optional` darf fehlen (oder `undefined` sein). */
function record(
  v: unknown,
  field: string,
  required: readonly string[],
  optional: readonly string[] = [],
): Rec {
  const r = asRec(v, field);
  for (const k of Object.keys(r)) {
    if (!required.includes(k) && !optional.includes(k)) fail('unknownField', `${field}.${k}`);
  }
  for (const k of required) {
    if (!Object.hasOwn(r, k) || r[k] === undefined) fail('missingField', `${field}.${k}`);
  }
  return r;
}

function list(v: unknown, field: string, max: number): readonly unknown[] {
  if (!Array.isArray(v)) fail('notArray', field);
  if (v.length > max) fail('tooMany', field);
  return v as readonly unknown[];
}

function matching(v: unknown, field: string, pattern: RegExp, max: number): string {
  const s = str(v, field, max);
  if (!pattern.test(s)) fail('invalidText', field);
  return s;
}

const name = (v: unknown, field: string): string => matching(v, field, NamePattern, 64);
const text = (v: unknown, field: string): string =>
  matching(v, field, TextPattern, PlcLimits.textMaxLength);

function unique(seen: Set<string>, key: string, field: string): void {
  if (seen.has(key)) fail('duplicate', field);
  seen.add(key);
}

/** Prüft ein Kennzeichen und liefert seinen Vergleichsschlüssel. Ohne Produktcode ist nichts zuzuordnen. */
function designation(v: unknown, field: string): string {
  const r = record(v, field, ['functionCodes', 'locationCodes', 'productCode']);
  const codes = (key: 'functionCodes' | 'locationCodes'): readonly string[] =>
    list(r[key], `${field}.${key}`, StructureLimits.maxDepth).map((code, i) =>
      matching(code, `${field}.${key}.${String(i)}`, CodePattern, StructureLimits.codeMaxLength),
    );
  const functionCodes = codes('functionCodes');
  const locationCodes = codes('locationCodes');
  const productCode = str(
    r['productCode'],
    `${field}.productCode`,
    DeviceLimits.productCodeMaxLength,
    1,
  );
  if (!ProductCodePattern.test(productCode)) fail('invalidText', `${field}.productCode`);
  return JSON.stringify([functionCodes, locationCodes, productCode]);
}

function address(v: unknown, bits: 1 | 16, field: string): void {
  if (v === null) return;
  const r = record(v, field, ['byte', 'bit']);
  // Ein Analogwort belegt zwei Bytes (wie model/plcValidate.ts).
  int(r['byte'], `${field}.byte`, 0, PlcLimits.maxByteAddress - (bits === 16 ? 1 : 0));
  if (bits === 1) int(r['bit'], `${field}.bit`, 0, 7);
  else if (r['bit'] !== null) fail('outOfRange', `${field}.bit`);
}

function channel(v: unknown, field: string, names: Set<string>, terminals: Set<string>): void {
  const r = record(v, field, [
    'name',
    'signalType',
    'address',
    'tagName',
    'comment',
    'signal',
    'terminals',
  ]);
  unique(names, matching(r['name'], `${field}.name`, ChannelNamePattern, 16), `${field}.name`);
  const signalType = oneOf(r['signalType'], PlcSignalTypes, `${field}.signalType`);
  address(r['address'], PlcSignalTypeInfo[signalType].bits, `${field}.address`);
  matching(r['tagName'], `${field}.tagName`, TagNamePattern, 128);
  text(r['comment'], `${field}.comment`);
  text(r['signal'], `${field}.signal`);
  const pins = list(r['terminals'], `${field}.terminals`, PlcLimits.maxTerminalsPerChannel);
  pins.forEach((pin, i) => {
    const at = `${field}.terminals.${String(i)}`;
    unique(terminals, matching(pin, at, TerminalPattern, 16), at);
  });
}

function moduleEntry(v: unknown, field: string, designations: Set<string>): void {
  const r = record(
    v,
    field,
    ['designation', 'rack', 'slot', 'channels'],
    ['description', 'typeLabel'],
  );
  unique(
    designations,
    designation(r['designation'], `${field}.designation`),
    `${field}.designation`,
  );
  // Gerätebeschreibung: es gilt die Grenze des Betriebsmittels, nicht die der SPS-Texte.
  if (r['description'] !== undefined) {
    str(r['description'], `${field}.description`, DeviceLimits.descriptionMaxLength);
  }
  if (r['typeLabel'] !== undefined) text(r['typeLabel'], `${field}.typeLabel`);
  int(r['rack'], `${field}.rack`, 0, PlcLimits.maxRack);
  int(r['slot'], `${field}.slot`, 0, PlcLimits.maxSlot);
  const names = new Set<string>();
  const terminals = new Set<string>();
  list(r['channels'], `${field}.channels`, PlcLimits.maxChannelsPerModule).forEach((c, i) => {
    channel(c, `${field}.channels.${String(i)}`, names, terminals);
  });
}

function stations(v: unknown): void {
  // +1 für die Gruppe ohne Station.
  const all = list(v, 'stations', PlcLimits.maxStations + 1);
  const names = new Set<string>();
  const designations = new Set<string>();
  const controllers: {
    readonly station: string;
    readonly controller: string;
    readonly field: string;
  }[] = [];
  const subordinate = new Set<string>();
  let modules = 0;
  all.forEach((s, i) => {
    const field = `stations.${String(i)}`;
    const r = record(s, field, ['name', 'controller', 'modules'], ['description']);
    const ungrouped = r['name'] === '';
    if (ungrouped && i !== all.length - 1) fail('ungroupedNotLast', `${field}.name`);
    const stationName = ungrouped ? '' : name(r['name'], `${field}.name`);
    unique(names, stationName, `${field}.name`);
    if (r['description'] !== undefined) text(r['description'], `${field}.description`);
    if (ungrouped && r['description'] !== undefined && r['description'] !== '') {
      fail('ungroupedStation', `${field}.description`);
    }
    if (r['controller'] !== null) {
      if (ungrouped) fail('ungroupedStation', `${field}.controller`);
      const controller = name(r['controller'], `${field}.controller`);
      controllers.push({ station: stationName, controller, field: `${field}.controller` });
      subordinate.add(stationName);
    }
    const items = list(r['modules'], `${field}.modules`, PlcLimits.maxModules);
    modules += items.length;
    if (modules > PlcLimits.maxModules) fail('tooMany', `${field}.modules`);
    items.forEach((m, j) => {
      moduleEntry(m, `${field}.modules.${String(j)}`, designations);
    });
  });
  if (names.size - (names.has('') ? 1 : 0) > PlcLimits.maxStations) fail('tooMany', 'stations');
  // Die Steuerung darf im Modell fehlen (CSV lässt leere Stationen weg). Höchstens eine Stufe.
  for (const c of controllers) {
    if (c.controller === c.station || subordinate.has(c.controller)) {
      fail('invalidController', c.field);
    }
  }
}

function networks(v: unknown): void {
  const names = new Set<string>();
  list(v, 'networks', PlcLimits.maxNetworks).forEach((n, i) => {
    const field = `networks.${String(i)}`;
    const r = record(n, field, ['name', 'protocol', 'description', 'nodes']);
    unique(names, name(r['name'], `${field}.name`), `${field}.name`);
    text(r['protocol'], `${field}.protocol`);
    text(r['description'], `${field}.description`);
    const designations = new Set<string>();
    list(r['nodes'], `${field}.nodes`, PlcLimits.maxNodesPerNetwork).forEach((node, j) => {
      const at = `${field}.nodes.${String(j)}`;
      const nr = record(node, at, ['designation', 'address', 'nodeName']);
      unique(
        designations,
        designation(nr['designation'], `${at}.designation`),
        `${at}.designation`,
      );
      text(nr['address'], `${at}.address`);
      text(nr['nodeName'], `${at}.nodeName`);
    });
  });
}

export const validatePlcExchange: ValidatePlcExchange = (payload): EcadResult<PlcExchangeModel> => {
  try {
    const r = record(payload, 'model', ['stations'], ['networks']);
    stations(r['stations']);
    if (r['networks'] !== undefined) networks(r['networks']);
    return ok(payload as PlcExchangeModel);
  } catch (e) {
    if (!(e instanceof ValidationFailure)) throw e;
    return err(
      ecadError(
        'VALIDATION_FAILED',
        { reason: e.reason, field: e.field },
        `invalid plc exchange model: ${e.message}`,
      ),
    );
  }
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
