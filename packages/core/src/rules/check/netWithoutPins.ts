import { type CheckContext, type Finding, objectTarget, sortedNetObjects } from './context';

/**
 * `net.withoutPins`: Netz aus Leitungen (mit Knoten/Verbindern), das keinen einzigen Symbolanschluss
 * erreicht – die Leitungen führen nirgendwohin. Ausnahmen:
 * - Netze ohne Leitung (z. B. ein einzelner Potenzialverbinder als Einspeisemarke) sind bewusst.
 * - Netze mit einem freien Leitungsende meldet bereits `wire.openEnd`.
 */
export function checkNetWithoutPins(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const net of ctx.connectivity.nets) {
    if (net.pins.length > 0 || net.wireIds.length === 0) continue;
    if (!net.pageIds.some((p) => ctx.isCheckedPage(p))) continue;
    const wires = sortedNetObjects(ctx, net.wireIds);
    const hasFreeEnd = wires.some(
      (w) => w.kind === 'wire' && (w.from.type === 'free' || w.to.type === 'free'),
    );
    if (hasFreeEnd) continue;
    const first = wires.find((w) => ctx.isCheckedPage(w.pageId)) ?? wires[0];
    if (first === undefined) continue;
    out.push({
      params: { net: net.name, wires: net.wireIds.length },
      targets: [objectTarget(first)],
      pageIds: net.pageIds,
    });
  }
  return out;
}
