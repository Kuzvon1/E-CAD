import { PlcChannelFunctionKinds, PlcFunctionSignalTypes } from '../contracts/plc';
import type { PlcChannelFunctionKind, PlcSlot, ResolvePlcSlots } from '../contracts/plc';
import type { SymbolConnectionPoint, SymbolDefinition } from '../contracts/symbol';

/** Anschlüsse eines Symbols, die zusammen Kanäle darstellen (ADR 0039). */

/** Bei diesen Funktionen ist jeder Anschluss ein eigener Kanal, sonst bilden alle zusammen einen. */
const PerConnectionKinds: ReadonlySet<string> = new Set<PlcChannelFunctionKind>([
  'plcDigitalInput',
  'plcDigitalOutput',
  'plcCounterInput',
]);
const slotCache = new WeakMap<SymbolDefinition, readonly PlcSlot[]>();
const NO_SLOTS: readonly PlcSlot[] = Object.freeze([]);

const byXyId = (a: SymbolConnectionPoint, b: SymbolConnectionPoint): number =>
  a.position.x - b.position.x || a.position.y - b.position.y || (a.id < b.id ? -1 : 1);

export const resolvePlcSlots: ResolvePlcSlots = (definition) => {
  const known = slotCache.get(definition);
  if (known !== undefined) return known;
  let result: readonly PlcSlot[] = NO_SLOTS;
  const kind = PlcChannelFunctionKinds.find((k) => k === definition.functionKind);
  if (kind !== undefined && definition.connections.length > 0) {
    const signalType = PlcFunctionSignalTypes[kind];
    const ids = [...definition.connections].sort(byXyId).map((c) => c.id);
    const groups = PerConnectionKinds.has(kind) ? ids.map((id) => [id]) : [ids];
    result = Object.freeze(
      groups.map((g): PlcSlot => Object.freeze({ signalType, connectionIds: Object.freeze(g) })),
    );
  }
  slotCache.set(definition, result);
  return result;
};
