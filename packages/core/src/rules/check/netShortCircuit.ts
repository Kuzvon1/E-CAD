import type { EntityId } from '../../contracts/document';
import type { RuleTarget } from '../../contracts/ruleCheck';
import type { PotentialType } from '../../contracts/wiring';
import { type CheckContext, type Finding, objectTarget, sortedNetObjects } from './context';

const protective: ReadonlySet<PotentialType> = new Set(['PE', 'PEN']);

/**
 * Schutzleiterverbindungen, die fachlich gewollt sein können und deshalb nur als Warnung gelten:
 * - nur PE/PEN/0 V (DC minus) mit mindestens einem PE/PEN (z. B. geerdeter Steuerstromkreis nach
 *   IEC 60204-1: eine Seite des Steuerstromkreises am Schutzleitersystem),
 * - PEN zusammen mit PE und/oder N (Aufteilung des PEN-Leiters im TN-C-S-System).
 * N und PE ohne PEN bleibt ein Fehler.
 */
export function isProtectiveBonding(types: readonly PotentialType[]): boolean {
  if (!types.some((t) => protective.has(t))) return false;
  if (types.every((t) => t === 'PE' || t === 'PEN' || t === 'DCMinus')) return true;
  return (
    types.includes('PEN') &&
    types.every((t) => t !== 'L' && t !== 'DCPlus' && t !== 'signal' && t !== 'other')
  );
}

/**
 * `net.shortCircuit`: Ein Netz enthält zwei oder mehr verschiedene direkt (über Potenzialverbinder)
 * festgelegte Potenziale. Ziele: je Potenzial ein Verbinder im Netz (bevorzugt auf einer Seite, auf
 * der auch ein anderes beteiligtes Potenzial steht).
 */
export function checkNetShortCircuit(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const net of ctx.connectivity.nets) {
    if (net.potentialIds.length < 2) continue;
    if (!net.pageIds.some((p) => ctx.isCheckedPage(p))) continue;
    const connectors = sortedNetObjects(ctx, net.connectorIds).filter(
      (o) => o.kind === 'potentialConnector',
    );
    const potentialOf = (id: EntityId): EntityId | undefined => {
      const o = ctx.state.pageObjects.get(id);
      return o?.kind === 'potentialConnector' ? o.potentialId : undefined;
    };
    // Seiten mit Verbindern von mindestens zwei beteiligten Potenzialen
    const perPage = new Map<EntityId, Set<EntityId>>();
    for (const c of connectors) {
      const pid = potentialOf(c.id);
      if (pid === undefined) continue;
      let s = perPage.get(c.pageId);
      if (s === undefined) perPage.set(c.pageId, (s = new Set()));
      s.add(pid);
    }
    const shared = (pageId: EntityId): number => ((perPage.get(pageId)?.size ?? 0) >= 2 ? 0 : 1);
    const names = ctx.potentialNames(net.potentialIds);
    const potentialIds = [...net.potentialIds].sort((a, b) =>
      ctx.naturalCompare(
        ctx.state.potentials.get(a)?.name ?? a,
        ctx.state.potentials.get(b)?.name ?? b,
      ),
    );
    const targets: RuleTarget[] = [];
    for (const pid of potentialIds) {
      const candidates = connectors
        .filter((c) => potentialOf(c.id) === pid)
        .sort((a, b) => shared(a.pageId) - shared(b.pageId));
      const first = candidates[0];
      if (first !== undefined) targets.push(objectTarget(first));
    }
    if (targets.length === 0) continue;
    const types = net.potentialIds
      .map((id) => ctx.state.potentials.get(id)?.type)
      .filter((t): t is PotentialType => t !== undefined);
    out.push({
      params: {
        net: net.name,
        potentials: names.join(', '),
        first: names[0] ?? '',
        second: names[1] ?? '',
      },
      targets,
      pageIds: net.pageIds,
      ...(isProtectiveBonding(types) ? { severity: 'warning' as const } : {}),
    });
  }
  return out;
}
