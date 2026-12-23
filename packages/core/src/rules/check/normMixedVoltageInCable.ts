import type { EntityId } from '../../contracts/document';
import type { WireObject } from '../../contracts/wiring';
import { cableDesignationOfCore, sortedWires, wirePageIds, wireTargets } from './cableCommon';
import type { CheckContext, Finding } from './context';

/** Kleinspannungsgrenzen (Volt) nach IEC 61140; dort gilt der DC-Wert für oberschwingungsfreie Gleichspannung. */
const limit = { AC: 50, DC: 120 } as const;

type Range = 'low' | 'high';

/**
 * Spannungsbereich aus dem Freitext eines Potenzials, z. B. `24 V DC`, `400 V AC 50 Hz`, `400/230 V AC`.
 * Ohne eindeutige Angabe „Zahl V AC/DC“ → `null`.
 */
export function voltageRange(text: string): Range | null {
  const match = /((?:\d+(?:[.,]\d+)?\s*\/\s*)*\d+(?:[.,]\d+)?)\s*V\s*(AC|DC)\b/i.exec(text);
  if (match === null) return null;
  const volts = Math.max(
    ...(match[1] ?? '').split('/').map((v) => Number(v.trim().replace(',', '.'))),
  );
  if (!(volts > 0)) return null;
  return volts <= limit[(match[2] ?? '').toUpperCase() === 'AC' ? 'AC' : 'DC'] ? 'low' : 'high';
}

/**
 * `norm.mixedVoltageInCable` (M10): In einem Kabel liegen Adern mit Kleinspannung und Adern mit höherer
 * Spannung. Die Grenze 50 V AC / 120 V DC ist die Kleinspannungsgrenze (Quelle: IEC 61140, Bereich I nach
 * IEC 60449), nicht aus IEC 60204-1; diese ist die Quelle für die Anforderung an die Isolierung bei
 * verschiedenen Spannungen. Hinweis: Mit ausreichender Isolierung aller Adern ist das zulässig; die Isolierung
 * ist der Zeichnung nicht anzusehen.
 */
export function checkNormMixedVoltageInCable(ctx: CheckContext): Finding[] {
  const { state } = ctx;
  if (state.cableCores.size === 0) return [];
  interface Group {
    readonly wires: WireObject[];
    readonly names: Set<EntityId>;
  }
  const byCable = new Map<EntityId, Map<Range, Group>>();
  for (const core of state.cableCores.values()) {
    if (core.role !== 'conductor') continue;
    for (const wire of sortedWires(ctx, state.getCoreWireIds(core.id))) {
      const net = ctx.connectivity.netOfObject(wire.id);
      if (net === undefined) continue;
      const ids = [...net.potentialIds, ...net.propagatedPotentialIds];
      const ranges = ids.map((id) => voltageRange(state.potentials.get(id)?.voltage ?? ''));
      // Das höchste anliegende Potenzial bestimmt den Bereich der Ader.
      const range = ranges.includes('high') ? 'high' : ranges.includes('low') ? 'low' : null;
      if (range === null) continue;
      let groups = byCable.get(core.cableId);
      if (groups === undefined) byCable.set(core.cableId, (groups = new Map<Range, Group>()));
      let group = groups.get(range);
      if (group === undefined) groups.set(range, (group = { wires: [], names: new Set() }));
      group.wires.push(wire);
      ids.forEach((id, i) => {
        if (ranges[i] === range) group.names.add(id);
      });
    }
  }
  const out: Finding[] = [];
  for (const [cableId, groups] of byCable) {
    const low = groups.get('low');
    const high = groups.get('high');
    if (low === undefined || high === undefined) continue;
    const wires = sortedWires(
      ctx,
      [...low.wires, ...high.wires].map((w) => w.id),
    );
    const core = [...state.cableCores.values()].find((c) => c.cableId === cableId);
    if (core === undefined) continue;
    out.push({
      params: {
        device: cableDesignationOfCore(ctx, core),
        potentials: ctx.potentialNames([...new Set([...low.names, ...high.names])]).join(', '),
      },
      targets: wireTargets(wires),
      pageIds: wirePageIds(wires),
    });
  }
  return out;
}
