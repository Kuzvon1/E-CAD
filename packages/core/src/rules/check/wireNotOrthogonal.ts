import { type CheckContext, type Finding, objectTarget } from './context';

/** `wire.notOrthogonal`: Leitung mit mindestens einem schrägen Segment (Ziel: Mitte des ersten). */
export function checkWireNotOrthogonal(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const page of ctx.checkedPages) {
    for (const o of ctx.objectsOnPage(page.id)) {
      if (o.kind !== 'wire') continue;
      const pts = ctx.wirePoints(o);
      let count = 0;
      let point: { x: number; y: number } | undefined;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        if (a === undefined || b === undefined || a.x === b.x || a.y === b.y) continue;
        count++;
        point ??= { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) };
      }
      if (point === undefined) continue;
      out.push({
        params: { net: ctx.connectivity.netOfObject(o.id)?.name ?? '', count },
        targets: [objectTarget(o, { point })],
        pageIds: [o.pageId],
      });
    }
  }
  return out;
}
