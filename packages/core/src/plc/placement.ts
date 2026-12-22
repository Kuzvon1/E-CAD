import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import {
  PlcSignalTypeInfo,
  type CheckPlcPlacement,
  type PlcChannel,
  type PlcPlacementIssue,
  type PlcPlacementIssueCode,
  type PlcSlot,
} from '../contracts/plc';
import { plcAddressBits, plcAddressSpace } from './addressSpace';
import { resolvePlcSlots } from './slots';

/** Vorprüfung beim Platzieren und Zuordnen eines Kanalsymbols (ADR 0039): Dialog und Befehl gemeinsam. */

/** Adressraum über die Baugruppen-ID (Kanäle verweisen immer auf eine vorhandene Baugruppe). */
function spaceOf(state: DocumentState, moduleId: EntityId): EntityId {
  const module = state.plcModules.get(moduleId);
  return module === undefined ? moduleId : plcAddressSpace(state, module);
}

function hasAddressConflict(state: DocumentState, channel: PlcChannel): boolean {
  const address = channel.address;
  if (address === null) return false;
  const area = PlcSignalTypeInfo[channel.signalType].area;
  const space = spaceOf(state, channel.moduleId);
  const own = plcAddressBits(channel.signalType, address);
  for (const other of state.plcChannels.values()) {
    if (other.id === channel.id || other.address === null) continue;
    if (PlcSignalTypeInfo[other.signalType].area !== area) continue;
    const bits = plcAddressBits(other.signalType, other.address);
    if (own.start >= bits.end || bits.start >= own.end) continue;
    if (spaceOf(state, other.moduleId) === space) return true;
  }
  return false;
}

const fits = (c: PlcChannel, slot: PlcSlot): boolean =>
  c.signalType === slot.signalType && c.terminals.length === slot.connectionIds.length;

export const checkPlcPlacement: CheckPlcPlacement = (state, input) => {
  const issues: PlcPlacementIssue[] = [];
  const issue = (code: PlcPlacementIssueCode, channelId: EntityId | null = null): void => {
    issues.push({ code, channelId });
  };
  // Versorgungssymbole stellen keinen Kanal dar
  if (input.definition.functionKind === 'plcPowerSupply') return { channelIds: [], issues };
  const slots = resolvePlcSlots(input.definition);
  if (slots.length === 0) {
    issue('slotCountMismatch');
    return { channelIds: [], issues };
  }
  const occupied = (id: EntityId): boolean =>
    state.getPlcChannelUsage(id).some((u) => u.objectId !== input.ignoreObjectId);

  let channels: PlcChannel[] = [];
  if (input.channels === 'nextFree') {
    const all = state
      .getPlcChannelIds(input.moduleId)
      .map((id) => state.plcChannels.get(id))
      .filter((c): c is PlcChannel => c !== undefined);
    const free = all.filter((c) => !occupied(c.id));
    for (const slot of slots) {
      const next = free.find((c) => fits(c, slot) && !channels.includes(c));
      if (next !== undefined) channels.push(next);
    }
    if (channels.length < slots.length) {
      const type = slots[0]?.signalType;
      const sameType = all.filter((c) => c.signalType === type);
      if (all.length > 0 && sameType.length === 0) issue('signalTypeMismatch');
      else if (sameType.length > 0 && !sameType.some((c) => slots.some((s) => fits(c, s)))) {
        issue('terminalCountMismatch');
      } else issue('notEnoughFreeChannels');
      channels = [];
    }
  } else {
    const ids = input.channels;
    if (ids.length !== slots.length) issue('slotCountMismatch');
    if (new Set(ids).size !== ids.length) issue('sameChannelTwice');
    ids.forEach((id, i) => {
      const c = state.plcChannels.get(id);
      const slot = slots[i];
      if (c?.moduleId !== input.moduleId) {
        issue('notEnoughFreeChannels', id);
        return;
      }
      channels.push(c);
      if (slot === undefined) return;
      if (c.signalType !== slot.signalType) issue('signalTypeMismatch', id);
      else if (c.terminals.length !== slot.connectionIds.length) issue('terminalCountMismatch', id);
      if (occupied(id)) issue('channelOccupied', id);
    });
  }
  for (const c of channels) {
    if (c.address === null) issue('addressMissing', c.id);
    else if (hasAddressConflict(state, c)) issue('addressConflict', c.id);
  }
  return { channelIds: channels.map((c) => c.id), issues };
};
