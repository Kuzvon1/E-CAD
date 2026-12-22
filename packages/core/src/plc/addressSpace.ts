import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import { PlcSignalTypeInfo, type PlcAddress, type PlcSignalType } from '../contracts/plc';

/**
 * Adressraum und belegte Bits (ADR 0040), gemeinsam für die Vorprüfung beim Platzieren und die Konfliktliste der
 * Belegung (`plc.duplicateAddress`).
 */

/** Adressraum einer Baugruppe: ihre Steuerung samt dezentraler Stationen, ohne Station sie selbst. */
export function plcAddressSpace(state: DocumentState, moduleId: EntityId): EntityId {
  const stationId = state.plcModules.get(moduleId)?.stationId ?? null;
  if (stationId === null) return moduleId;
  return state.plcStations.get(stationId)?.controllerId ?? stationId;
}

/** Belegte Bits `[start, end)` innerhalb eines Bereichs (Ein- bzw. Ausgang); ein Wort hat 16. */
export function plcAddressBits(
  signalType: PlcSignalType,
  address: PlcAddress,
): { readonly start: number; readonly end: number } {
  const start = address.byte * 8 + (address.bit ?? 0);
  return { start, end: start + PlcSignalTypeInfo[signalType].bits };
}
