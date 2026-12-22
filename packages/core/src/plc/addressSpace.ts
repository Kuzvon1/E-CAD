import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import {
  PlcSignalTypeInfo,
  type PlcAddress,
  type PlcModule,
  type PlcSignalType,
} from '../contracts/plc';

/**
 * Adressraum und belegte Bits (ADR 0040), gemeinsam für die Vorprüfung beim Platzieren und die Konfliktliste der
 * Belegung (`plc.duplicateAddress`).
 */

/** Adressraum einer Baugruppe: ihre Steuerung samt dezentraler Stationen, ohne Station sie selbst. */
export function plcAddressSpace(state: DocumentState, module: PlcModule): EntityId {
  if (module.stationId === null) return module.id;
  return state.plcStations.get(module.stationId)?.controllerId ?? module.stationId;
}

/** Belegte Bits `[start, end)` innerhalb eines Bereichs (Ein- bzw. Ausgang); ein Wort hat 16. */
export function plcAddressBits(
  signalType: PlcSignalType,
  address: PlcAddress,
): { readonly start: number; readonly end: number } {
  const start = address.byte * 8 + (address.bit ?? 0);
  return { start, end: start + PlcSignalTypeInfo[signalType].bits };
}

/** Belegte Bits eines Kanals in seinem Adressraum und Bereich; `rank` = Berichtsreihenfolge. */
export interface PlcBitInterval {
  readonly channelId: EntityId;
  /** Adressraum und Bereich; nur gleiche Schlüssel können sich überlappen. */
  readonly space: string;
  readonly start: number;
  readonly end: number;
  readonly rank: number;
}

/**
 * Überlappende Paare in Berichtsreihenfolge, höchstens eines weniger als Kanäle: Jeder Kanal wird mit EINEM
 * früher beginnenden Kanal gepaart (dem, der am weitesten reicht). Jeder doppelt belegte Kanal kommt damit in
 * mindestens einem Paar vor, ohne dass die Liste bei vielen gleichen Adressen quadratisch wächst.
 */
export function plcOverlapPairs(
  intervals: readonly PlcBitInterval[],
): readonly (readonly [PlcBitInterval, PlcBitInterval])[] {
  const spaces = new Map<string, PlcBitInterval[]>();
  for (const i of intervals) {
    const list = spaces.get(i.space);
    if (list === undefined) spaces.set(i.space, [i]);
    else list.push(i);
  }
  const pairs: (readonly [PlcBitInterval, PlcBitInterval])[] = [];
  for (const list of spaces.values()) {
    list.sort((a, b) => a.start - b.start || a.rank - b.rank);
    let reach: PlcBitInterval | undefined;
    for (const item of list) {
      if (reach !== undefined && item.start < reach.end) {
        pairs.push(item.rank < reach.rank ? [item, reach] : [reach, item]);
      }
      if (reach === undefined || item.end > reach.end) reach = item;
    }
  }
  return pairs.sort((x, y) => x[0].rank - y[0].rank || x[1].rank - y[1].rank);
}
