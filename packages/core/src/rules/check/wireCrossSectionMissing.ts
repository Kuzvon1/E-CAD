import { type CheckContext, type Finding, objectTarget } from './context';
import { checkedWires } from './netFacts';

/**
 * `wire.crossSectionMissing` (M10, ab Werk aus): Leitung ohne eigenen Querschnitt und ohne Querschnitt ihrer
 * Kabelader. Vorgaben aus Potenzial oder Projekt werden nur angezeigt und zählen nicht.
 */
export function checkWireCrossSectionMissing(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const w of checkedWires(ctx)) {
    if (w.attributes.crossSection !== null) continue;
    const core = w.cableCoreId === undefined ? undefined : ctx.state.cableCores.get(w.cableCoreId);
    if ((core?.crossSection ?? null) !== null) continue;
    out.push({
      params: { net: ctx.connectivity.netOfObject(w.id)?.name ?? '' },
      targets: [objectTarget(w)],
      pageIds: [w.pageId],
    });
  }
  return out;
}
