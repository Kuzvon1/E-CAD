import type { EntityId } from '../../contracts/document';
import { stripEntryLabel } from '../../connectivity/strip';
import { type CheckContext, type Finding, devicePageIds } from './context';

/**
 * `terminal.withoutRepresentation` (M5, ADR 0028): Klemme ohne Darstellung auf der verbrückten Ebene, die in
 * einer Brücke steckt. Reserveklemmen ohne Darstellung sind üblich und kein Befund; eine Brücke auf eine
 * nicht gezeichnete Klemme führt aber Potenzial an eine Stelle, die im Schaltplan nicht zu sehen ist
 * (Klemmenplan und Schaltplan widersprechen sich leicht, Gefahr beim Belegen der Reserve).
 *
 * Eingestuft als Hinweis: elektrisch korrekt modelliert, nur die Darstellung fehlt.
 *
 * Ein Befund je Leiste (Ziel: Leisten-Betriebsmittel, damit der Schlüssel je Leiste stabil ist), Parameter
 * `device` (Leiste), `name` (betroffene Klemmen in Leistenreihenfolge, Ebene > 1 als `5.2`), `count`.
 * Brücken verbinden nur Klemmen; Pins kommen hier nicht vor.
 */
export function checkTerminalWithoutRepresentation(ctx: CheckContext): Finding[] {
  const { state } = ctx;
  const byStrip = new Map<EntityId, { entryId: EntityId; level: number }[]>();
  for (const b of state.terminalBridges.values()) {
    for (const entryId of b.entryIds) {
      if (state.getStripEntryUsage(entryId).some((u) => u.level === b.level)) continue;
      let list = byStrip.get(b.stripId);
      if (list === undefined) {
        list = [];
        byStrip.set(b.stripId, list);
      }
      list.push({ entryId, level: b.level });
    }
  }
  const out: Finding[] = [];
  for (const [stripId, refs] of byStrip) {
    const strip = state.terminalStrips.get(stripId);
    const device = strip === undefined ? undefined : state.devices.get(strip.deviceId);
    if (strip === undefined || device === undefined) continue;
    const order = new Map<EntityId, number>();
    state.getStripEntryIds(stripId).forEach((id, i) => order.set(id, i));
    refs.sort(
      (a, b) =>
        (order.get(a.entryId) ?? Infinity) - (order.get(b.entryId) ?? Infinity) ||
        a.level - b.level,
    );
    const labels = refs.map((r) => stripEntryLabel(state, r) ?? r.entryId);
    const pages = devicePageIds(ctx, device.id);
    out.push({
      params: {
        device: ctx.deviceDesignation(device),
        name: labels.join(', '),
        count: refs.length,
      },
      targets: [{ type: 'device', deviceId: device.id }],
      ...(pages.length === 0 ? {} : { pageIds: pages }),
    });
  }
  return out;
}
