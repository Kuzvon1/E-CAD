import type { SymbolInstanceObject } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import {
  PlcLimits,
  PlcSignalTypeInfo,
  type PlcChannel,
  type PlcChannelAssignments,
  type PlcModule,
  type PlcStartBytes,
} from '../contracts/plc';
import type { EcadResult } from '../contracts/errors';
import { checkPlcChannel } from '../model/plcValidate';
import { checkChannelAssignments, type PlcView } from '../model/plcReferences';
import { ValidationFailure } from '../model/primitives';
import { ok } from '../result';
import type { ChangeBuilder } from './builder';
import { checkShape, reject } from './stripSupport';

/** Gemeinsame Bausteine der SPS-Befehle (M7, ADR 0039). */

/**
 * Instanz ohne Kanalzuordnung (loses Symbol): Feld entfällt, ebenso die vom Kanal geschriebenen
 * Anschlussbezeichnungen.
 */
export function withoutChannels(inst: SymbolInstanceObject): SymbolInstanceObject {
  const { channelAssignments, ...rest } = inst;
  if (channelAssignments === undefined) return inst;
  return {
    ...rest,
    connectionNames: Object.fromEntries(
      Object.entries(rest.connectionNames).filter(([k]) => channelAssignments[k] === undefined),
    ),
  };
}

/** Anschlussbezeichnungen laut Zuordnung (`PlcChannel.terminals`) über die übrigen Namen legen. */
export function channelConnectionNames(
  b: ChangeBuilder,
  inst: SymbolInstanceObject,
  assignments: PlcChannelAssignments,
): Record<string, string> {
  const names: Record<string, string> = { ...inst.connectionNames };
  for (const [connectionId, ref] of Object.entries(assignments)) {
    const name = b.get('plcChannel', ref.channelId)?.terminals[ref.terminal];
    if (name !== undefined) names[connectionId] = name;
  }
  return names;
}

/** Erfüllt die Zuordnung der Instanz die Invarianten im Entwurf (dieselbe Logik wie beim Schreiben)? */
export function channelAssignmentsValid(b: ChangeBuilder, inst: SymbolInstanceObject): boolean {
  const view: PlcView = {
    device: (id) => b.device(id),
    object: (id) => b.object(id),
    projectSymbol: (id) => b.symbol(id),
    station: (id) => b.get('plcStation', id),
    module: (id) => b.get('plcModule', id),
    channel: (id) => b.get('plcChannel', id),
    network: (id) => b.get('busNetwork', id),
    node: (id) => b.get('busNode', id),
    group: () => [],
  };
  try {
    checkChannelAssignments(inst, view);
    return true;
  } catch (e) {
    if (e instanceof ValidationFailure) return false;
    throw e;
  }
}

/** Darstellungen des Kanals verlieren ihre (ganze) Zuordnung. */
export function unassignChannel(b: ChangeBuilder, channelId: EntityId): void {
  for (const inst of b.instancesOfChannel(channelId)) b.putObject(withoutChannels(inst));
}

/** Kanäle und Baugruppe löschen; Darstellungen verlieren ihre Zuordnung. Das Device bleibt. */
export function removeModuleContents(b: ChangeBuilder, module: PlcModule): void {
  for (const c of b.channelsOfModule(module.id)) {
    unassignChannel(b, c.id);
    b.remove('plcChannel', c.id);
  }
  b.remove('plcModule', module.id);
}

/**
 * Fortlaufende Adressen in Kanalreihenfolge je Bereich: erst digitale Bits ab `Startbyte.0`, dann analoge
 * Worte ab dem nächsten geraden Byte. Bereiche ohne Startbyte bleiben unverändert. Liefert nur die
 * geänderten Kanäle.
 */
export function addressedChannels(
  channels: readonly PlcChannel[],
  start: PlcStartBytes,
): EcadResult<PlcChannel[]> {
  const out: PlcChannel[] = [];
  for (const area of ['input', 'output'] as const) {
    const first = start[area];
    if (first === null) continue;
    if (!Number.isInteger(first) || first < 0 || first > PlcLimits.maxByteAddress) {
      return reject('commandErrors.plc.addressRange');
    }
    const own = channels.filter((c) => PlcSignalTypeInfo[c.signalType].area === area);
    let bit = first * 8;
    for (const c of own) {
      if (PlcSignalTypeInfo[c.signalType].bits !== 1) continue;
      const byte = Math.floor(bit / 8);
      if (byte > PlcLimits.maxByteAddress) return reject('commandErrors.plc.addressRange');
      out.push({ ...c, address: { byte, bit: bit % 8 } });
      bit += 1;
    }
    let byte = Math.ceil(bit / 8);
    byte += byte % 2;
    for (const c of own) {
      if (PlcSignalTypeInfo[c.signalType].bits !== 16) continue;
      // Ein Wort belegt zwei Bytes
      if (byte + 1 > PlcLimits.maxByteAddress) return reject('commandErrors.plc.addressRange');
      out.push({ ...c, address: { byte, bit: null } });
      byte += 2;
    }
  }
  return ok(out);
}

/** Feldprüfung eines Kanals als Befehlsfehler. */
export function checkChannelShape(channel: PlcChannel): EcadResult<void> {
  return checkShape('commandErrors.plc.invalidChannel', () => {
    checkPlcChannel(channel);
  });
}

/** Anzahl, Kanalnamen und Anschlussbezeichnungen der Baugruppe im Entwurf. */
export function checkChannelSet(b: ChangeBuilder, moduleId: EntityId): EcadResult<void> {
  const channels = b.channelsOfModule(moduleId);
  if (channels.length > PlcLimits.maxChannelsPerModule) {
    return reject('commandErrors.plc.tooManyChannels');
  }
  const names = new Set<string>();
  const terminals = new Set<string>();
  for (const c of channels) {
    if (names.has(c.name))
      return reject('commandErrors.plc.duplicateChannelName', { name: c.name });
    names.add(c.name);
    for (const t of c.terminals) {
      if (terminals.has(t)) return reject('commandErrors.plc.duplicateTerminal', { name: t });
      terminals.add(t);
    }
  }
  return ok(undefined);
}
