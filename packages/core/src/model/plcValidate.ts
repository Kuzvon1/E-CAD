import {
  DefaultPlcSettings,
  PlcAddressStyles,
  PlcLimits,
  PlcSignalTypeInfo,
  PlcSignalTypes,
  type PlcSettings,
  type PlcSignalType,
} from '../contracts/plc';
import { SymbolLimits } from '../contracts/symbol';
import type { NormalizedSettings } from './crossReferenceSettings';
import { asRec, checkKeys, fail, id, idOrNull, int, isRec, oneOf, str } from './primitives';

/**
 * Entitätsvalidatoren M7 (ADR 0039, 0040, 0043, 0044): Station, Baugruppe, Kanal, Netzwerk, Teilnehmer,
 * `ProjectSettings.plc` und die Form von `channelAssignments`. Nur die Entität selbst (Wertebereiche, Muster,
 * Enums, Grenzen); Referenzen, Eindeutigkeiten und Zuordnungs-Invarianten prüft `plcReferences.ts`.
 */

const NamePattern = new RegExp(PlcLimits.namePattern);
const ChannelNamePattern = new RegExp(PlcLimits.channelNamePattern);
const TerminalNamePattern = new RegExp(PlcLimits.terminalNamePattern);
const TagNamePattern = new RegExp(PlcLimits.tagNamePattern);
const TextPattern = new RegExp(PlcLimits.textPattern);
const ConnectionIdPattern = new RegExp(SymbolLimits.connectionIdPattern);

/** Höchster Wert von `PlcChannel.sortIndex` (Lücken erlaubt, wie `TerminalLimits.maxSortIndex`). */
export const PlcChannelMaxSortIndex = 1_000_000_000;

function matching(v: unknown, pattern: RegExp, field: string): string {
  if (typeof v !== 'string') fail('notString', field);
  if (!pattern.test(v)) fail('invalidFormat', field);
  return v;
}

function text(v: unknown, field: string): void {
  str(v, field, PlcLimits.textMaxLength);
  matching(v, TextPattern, field);
}

export function checkPlcStation(value: unknown, field = 'plcStation'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'name', 'description', 'controllerId'], field);
  id(r['id'], `${field}.id`);
  matching(r['name'], NamePattern, `${field}.name`);
  text(r['description'], `${field}.description`);
  idOrNull(r['controllerId'], `${field}.controllerId`);
}

export function checkPlcModule(value: unknown, field = 'plcModule'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'deviceId', 'stationId', 'rack', 'slot', 'typeLabel'], field);
  id(r['id'], `${field}.id`);
  id(r['deviceId'], `${field}.deviceId`);
  idOrNull(r['stationId'], `${field}.stationId`);
  int(r['rack'], `${field}.rack`, 0, PlcLimits.maxRack);
  int(r['slot'], `${field}.slot`, 0, PlcLimits.maxSlot);
  text(r['typeLabel'], `${field}.typeLabel`);
}

/** Adresse passend zur Signalart: digital mit Bit 0..7, analog mit `bit = null`. */
function checkAddress(v: unknown, signalType: PlcSignalType, field: string): void {
  if (v === null) return;
  const r = asRec(v, field);
  checkKeys(r, ['byte', 'bit'], field);
  // Ein Analogwort belegt zwei Bytes
  const word = PlcSignalTypeInfo[signalType].bits === 16;
  int(r['byte'], `${field}.byte`, 0, PlcLimits.maxByteAddress - (word ? 1 : 0));
  if (PlcSignalTypeInfo[signalType].bits === 1) {
    if (r['bit'] === null) fail('bitRequired', `${field}.bit`);
    int(r['bit'], `${field}.bit`, 0, 7);
  } else if (r['bit'] !== null) {
    fail('bitNotAllowed', `${field}.bit`);
  }
}

export function checkPlcChannel(value: unknown, field = 'plcChannel'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    [
      'id',
      'moduleId',
      'sortIndex',
      'name',
      'signalType',
      'address',
      'tagName',
      'comment',
      'signal',
      'terminals',
    ],
    field,
  );
  id(r['id'], `${field}.id`);
  id(r['moduleId'], `${field}.moduleId`);
  int(r['sortIndex'], `${field}.sortIndex`, 0, PlcChannelMaxSortIndex);
  matching(r['name'], ChannelNamePattern, `${field}.name`);
  const signalType = oneOf(r['signalType'], PlcSignalTypes, `${field}.signalType`);
  checkAddress(r['address'], signalType, `${field}.address`);
  matching(r['tagName'], TagNamePattern, `${field}.tagName`);
  text(r['comment'], `${field}.comment`);
  text(r['signal'], `${field}.signal`);
  const terminals = r['terminals'];
  if (!Array.isArray(terminals)) fail('notArray', `${field}.terminals`);
  if (terminals.length > PlcLimits.maxTerminalsPerChannel) fail('tooMany', `${field}.terminals`);
  terminals.forEach((t, i) => {
    matching(t, TerminalNamePattern, `${field}.terminals[${String(i)}]`);
  });
  if (new Set(terminals).size !== terminals.length) {
    fail('duplicateTerminal', `${field}.terminals`);
  }
}

export function checkBusNetwork(value: unknown, field = 'busNetwork'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'name', 'protocol', 'description'], field);
  id(r['id'], `${field}.id`);
  matching(r['name'], NamePattern, `${field}.name`);
  text(r['protocol'], `${field}.protocol`);
  text(r['description'], `${field}.description`);
}

export function checkBusNode(value: unknown, field = 'busNode'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'networkId', 'deviceId', 'address', 'nodeName'], field);
  id(r['id'], `${field}.id`);
  id(r['networkId'], `${field}.networkId`);
  id(r['deviceId'], `${field}.deviceId`);
  text(r['address'], `${field}.address`);
  text(r['nodeName'], `${field}.nodeName`);
}

/** Nur die Form (nie leer); Passung zu Symbol, Device und Kanälen prüft `plcReferences.ts`. */
export function checkChannelAssignmentsShape(v: unknown, field: string): void {
  const r = asRec(v, field);
  const keys = Object.keys(r);
  if (keys.length === 0) fail('emptyObject', field);
  if (keys.length > SymbolLimits.maxConnections) fail('tooMany', field);
  for (const k of keys) {
    const at = `${field}.${k}`;
    if (!ConnectionIdPattern.test(k)) fail('invalidKey', at);
    const ref = asRec(r[k], at);
    checkKeys(ref, ['channelId', 'terminal'], at);
    id(ref['channelId'], `${at}.channelId`);
    int(ref['terminal'], `${at}.terminal`, 0, PlcLimits.maxTerminalsPerChannel - 1);
  }
}

/** `ProjectSettings.plc` streng (Schreiben). */
export function checkPlcSettings(value: unknown, field = 'plc'): void {
  const r = asRec(value, field);
  checkKeys(r, ['addressStyle'], field);
  oneOf(r['addressStyle'], PlcAddressStyles, `${field}.addressStyle`);
}

/** Ladetolerant (ADR 0044): fehlend oder ungültig → Standard, mit Warnung; unbekannte Felder entfallen. */
export function normalizePlcSettings(
  value: unknown,
  field = 'plc',
): NormalizedSettings<PlcSettings> {
  if (!isRec(value)) {
    return {
      value: { ...DefaultPlcSettings },
      warnings: [`${field}: ${value === undefined ? 'missing' : 'invalid'}`],
    };
  }
  const warnings = Object.keys(value)
    .filter((k) => k !== 'addressStyle')
    .sort()
    .map((k) => `${field}.${k}: unknownField`);
  const style = value['addressStyle'];
  const known = PlcAddressStyles.find((s) => s === style);
  if (known === undefined) {
    warnings.push(`${field}.addressStyle: ${style === undefined ? 'missing' : 'invalid'}`);
  }
  return { value: { addressStyle: known ?? DefaultPlcSettings.addressStyle }, warnings };
}
