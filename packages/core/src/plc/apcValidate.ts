import { PlcLimits } from '../contracts/plc';
import { PlcApcLimits, type PlcApcModel, type ValidatePlcApc } from '../contracts/plcApc';
import type { EcadResult } from '../contracts/errors';
import { ValidationFailure, fail, int, oneOf, str } from '../model/primitives';
import { ecadError, err, ok } from '../result';
import { list, record, unique } from './validateHelpers';

/**
 * Prüfung des Dateimodells nach AR APC (ADR 0057): Form, Grenzen, eindeutige Namen und Schlüssel, Verweise. Was
 * nur das Schreiben verhindert (Symbol ohne Zentralbaugruppe, Steuerung ohne gemeinsames Netz …), prüft der
 * Schreiber in io, damit fremde Dateien lesbar bleiben.
 */

/** Größte Zahl aus einer Datei (Rack, Platz, Kanalnummer, Byteadresse); core prüft danach `PlcLimits`. */
const MaxNumber = 1_000_000;
const ItemTypes = ['cpu', 'headModule', 'other'] as const;
const IoTypes = ['input', 'output'] as const;
const ChannelTypes = ['digital', 'analog'] as const;

const text = (v: unknown, field: string): string => str(v, field, PlcApcLimits.maxTextLength);
const name = (v: unknown, field: string): string => str(v, field, PlcApcLimits.maxTextLength, 1);
const number = (v: unknown, field: string): number => int(v, field, 0, MaxNumber);

function optionalText(r: Readonly<Record<string, unknown>>, key: string, field: string): void {
  if (r[key] !== undefined) text(r[key], `${field}.${key}`);
}

function tag(v: unknown, field: string): void {
  if (v === null) return;
  const r = record(v, field, ['name', 'dataType', 'ioType', 'logicalAddress'], ['comment']);
  name(r['name'], `${field}.name`);
  text(r['dataType'], `${field}.dataType`);
  if (r['ioType'] !== null) oneOf(r['ioType'], IoTypes, `${field}.ioType`);
  text(r['logicalAddress'], `${field}.logicalAddress`);
  optionalText(r, 'comment', field);
}

function moduleEntry(v: unknown, field: string, keys: Set<string>): void {
  const r = record(
    v,
    field,
    ['key', 'name', 'rack', 'slot', 'itemType', 'typeIdentifier', 'addresses', 'channels'],
    [
      'typeName',
      'manufacturer',
      'comment',
      'plantDesignation',
      'locationDesignation',
      'productDesignation',
    ],
  );
  unique(keys, name(r['key'], `${field}.key`), `${field}.key`);
  name(r['name'], `${field}.name`);
  number(r['rack'], `${field}.rack`);
  if (r['slot'] !== null) number(r['slot'], `${field}.slot`);
  oneOf(r['itemType'], ItemTypes, `${field}.itemType`);
  if (r['typeIdentifier'] !== null) text(r['typeIdentifier'], `${field}.typeIdentifier`);
  for (const key of [
    'typeName',
    'manufacturer',
    'comment',
    'plantDesignation',
    'locationDesignation',
    'productDesignation',
  ]) {
    optionalText(r, key, field);
  }
  list(r['addresses'], `${field}.addresses`, PlcApcLimits.maxAddressesPerModule).forEach((a, i) => {
    const at = `${field}.addresses.${String(i)}`;
    const ar = record(a, at, ['ioType', 'startAddress', 'bitOffset', 'length']);
    oneOf(ar['ioType'], IoTypes, `${at}.ioType`);
    number(ar['startAddress'], `${at}.startAddress`);
    int(ar['bitOffset'], `${at}.bitOffset`, 0, 7);
    if (ar['length'] !== null) number(ar['length'], `${at}.length`);
  });
  const names = new Set<string>();
  const numbers = new Set<string>();
  list(r['channels'], `${field}.channels`, PlcLimits.maxChannelsPerModule).forEach((c, i) => {
    const at = `${field}.channels.${String(i)}`;
    const cr = record(c, at, ['name', 'type', 'ioType', 'number', 'length', 'tag']);
    unique(names, name(cr['name'], `${at}.name`), `${at}.name`);
    const type = oneOf(cr['type'], ChannelTypes, `${at}.type`);
    const ioType = oneOf(cr['ioType'], IoTypes, `${at}.ioType`);
    unique(numbers, `${type}|${ioType}|${String(number(cr['number'], `${at}.number`))}`, at);
    if (cr['length'] !== null) number(cr['length'], `${at}.length`);
    tag(cr['tag'], `${at}.tag`);
  });
}

function check(payload: unknown): void {
  const r = record(payload, 'model', ['projectName', 'devices', 'subnets']);
  name(r['projectName'], 'projectName');
  const keys = new Set<string>();
  const controllers = new Map<string, string | null>();
  let modules = 0;
  list(r['devices'], 'devices', PlcLimits.maxStations).forEach((d, i) => {
    const field = `devices.${String(i)}`;
    const dr = record(d, field, ['name', 'controller', 'modules'], ['comment']);
    const deviceName = name(dr['name'], `${field}.name`);
    if (controllers.has(deviceName)) fail('duplicate', `${field}.name`);
    controllers.set(
      deviceName,
      dr['controller'] === null ? null : name(dr['controller'], `${field}.controller`),
    );
    optionalText(dr, 'comment', field);
    const items = list(dr['modules'], `${field}.modules`, PlcLimits.maxModules);
    modules += items.length;
    if (modules > PlcLimits.maxModules) fail('tooMany', `${field}.modules`);
    items.forEach((m, j) => {
      moduleEntry(m, `${field}.modules.${String(j)}`, keys);
    });
  });
  // Höchstens eine Stufe: Die Steuerung ist vorhanden, ein anderes Gerät und selbst ohne Steuerung.
  let index = 0;
  for (const [deviceName, controller] of controllers) {
    if (
      controller !== null &&
      (controller === deviceName || controllers.get(controller) !== null)
    ) {
      fail('invalidController', `devices.${String(index)}.controller`);
    }
    index++;
  }
  const subnets = new Set<string>();
  list(r['subnets'], 'subnets', PlcLimits.maxNetworks).forEach((s, i) => {
    const field = `subnets.${String(i)}`;
    const sr = record(s, field, ['name', 'type', 'nodes']);
    unique(subnets, name(sr['name'], `${field}.name`), `${field}.name`);
    text(sr['type'], `${field}.type`);
    const nodes = new Set<string>();
    list(sr['nodes'], `${field}.nodes`, PlcLimits.maxNodesPerNetwork).forEach((n, j) => {
      const at = `${field}.nodes.${String(j)}`;
      const nr = record(n, at, ['moduleKey', 'address'], ['deviceName']);
      const key = name(nr['moduleKey'], `${at}.moduleKey`);
      if (!keys.has(key)) fail('unknownReference', `${at}.moduleKey`);
      unique(nodes, key, `${at}.moduleKey`);
      text(nr['address'], `${at}.address`);
      optionalText(nr, 'deviceName', at);
    });
  });
}

export const validatePlcApc: ValidatePlcApc = (payload): EcadResult<PlcApcModel> => {
  try {
    check(payload);
    return ok(payload as PlcApcModel);
  } catch (e) {
    if (!(e instanceof ValidationFailure)) throw e;
    return err(
      ecadError(
        'VALIDATION_FAILED',
        { reason: e.reason, field: e.field },
        `invalid plc apc model: ${e.message}`,
      ),
    );
  }
};
