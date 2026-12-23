import { type CheckContext, type Finding, objectTarget } from './context';
import { checkedWires } from './netFacts';

/** `wire.numberMissing` (M10, ab Werk aus): Leitung ohne Nummer. */
export function checkWireNumberMissing(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const w of checkedWires(ctx)) {
    if (w.attributes.number !== '') continue;
    out.push({
      params: { net: ctx.connectivity.netOfObject(w.id)?.name ?? '' },
      targets: [objectTarget(w)],
      pageIds: [w.pageId],
    });
  }
  return out;
}
