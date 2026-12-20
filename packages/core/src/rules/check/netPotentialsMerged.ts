import type { EntityId } from '../../contracts/document';
import type { PotentialType } from '../../contracts/wiring';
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
 *
 * Ausnahme (Schwere `warning` je Befund): Das Netz hat ein direktes Potenzial der Klasse 0 V
 * (N, PE, PEN, DC−) und erreicht über ein Schaltglied ein Außenleiter-/Plus-Potenzial (L, DC+) oder
 * umgekehrt. Schaltet das Glied, ist das ein Kurzschluss. Mischungen innerhalb der Außenleiter
 * (Wendeschütz, Sternpunkt) und L1 → L1.1 hinter dem Hauptschalter bleiben Hinweis.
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
      ...(switchedShort(ctx, net.potentialIds, net.propagatedPotentialIds)
        ? { severity: 'warning' as const }
        : {}),
    });
  }
  return out;
}

function firstObjectTarget(ctx: CheckContext, ids: readonly string[]) {
  const o = sortedNetObjects(ctx, ids)[0];
  return o === undefined ? undefined : objectTarget(o);
}

const zeroVolt: ReadonlySet<PotentialType> = new Set(['N', 'PE', 'PEN', 'DCMinus']);
const live: ReadonlySet<PotentialType> = new Set(['L', 'DCPlus']);

/** Direktes 0-V-Potenzial und weitergegebenes L/DC+ (oder umgekehrt): Kurzschluss über Schaltglied. */
function switchedShort(
  ctx: CheckContext,
  direct: readonly EntityId[],
  propagated: readonly EntityId[],
): boolean {
  const types = (ids: readonly EntityId[]): PotentialType[] =>
    ids
      .map((id) => ctx.state.potentials.get(id)?.type)
      .filter((t): t is PotentialType => t !== undefined);
  const d = types(direct);
  const p = types(propagated);
  return (
    (d.some((t) => zeroVolt.has(t)) && p.some((t) => live.has(t))) ||
    (d.some((t) => live.has(t)) && p.some((t) => zeroVolt.has(t)))
  );
}
