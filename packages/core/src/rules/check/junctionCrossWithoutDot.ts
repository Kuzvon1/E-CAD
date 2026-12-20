import { layoutJunction } from '../../wiring/layout';
import { type CheckContext, type Finding, objectTarget } from './context';

/**
 * `junction.crossWithoutDot`: Kreuzungsabzweig (4 Leitungen) ohne Punkt. IEC 60617/61082: Ein
 * Verbindungspunkt an einer Kreuzung muss als Punkt erkennbar sein, sonst liest man eine Kreuzung
 * ohne Verbindung.
 */
export function checkJunctionCrossWithoutDot(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const page of ctx.checkedPages) {
    for (const o of ctx.objectsOnPage(page.id)) {
      if (o.kind !== 'junction') continue;
      const layout = layoutJunction(ctx.state, o);
      if (layout.kind !== 'cross' || layout.drawDot) continue;
      out.push({
        params: { net: ctx.connectivity.netOfObject(o.id)?.name ?? '' },
        targets: [objectTarget(o, { point: o.position })],
        pageIds: [o.pageId],
      });
    }
  }
  return out;
}
