import {
  type CheckContext,
  type Finding,
  netPinTarget,
  sortedNetObjects,
  objectTarget,
} from './context';

/**
 * `net.potentialsMerged`: Ein Netz erreicht über Potenzialdurchgänge (Schaltglieder, Schutzorgane)
 * mehrere Potenziale, z. B. der Sternpunkt hinter dem Sternschütz (L1, L2, L3) oder der
 * Phasentausch hinter dem Wendeschütz (L1, L3). Fachlich normal, wenn die Schütze gegeneinander
 * verriegelt sind – deshalb nur Hinweis. Netze mit zwei direkten Potenzialen meldet
 * `net.shortCircuit`, nicht diese Regel.
 */
export function checkNetPotentialsMerged(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const net of ctx.connectivity.nets) {
    if (net.propagatedPotentialIds.length === 0 || net.potentialIds.length >= 2) continue;
    const all = [...net.potentialIds, ...net.propagatedPotentialIds];
    if (all.length < 2) continue;
    if (!net.pageIds.some((p) => ctx.isCheckedPage(p))) continue;
    const target = netPinTarget(ctx, net) ?? firstObjectTarget(ctx, net.wireIds);
    if (target === undefined) continue;
    out.push({
      params: {
        net: net.name,
        potentials: ctx.potentialNames(all).join(', '),
        direct: ctx.potentialNames(net.potentialIds).join(', '),
      },
      targets: [target],
      pageIds: net.pageIds,
    });
  }
  return out;
}

function firstObjectTarget(ctx: CheckContext, ids: readonly string[]) {
  const o = sortedNetObjects(ctx, ids)[0];
  return o === undefined ? undefined : objectTarget(o);
}
