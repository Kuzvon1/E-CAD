import { PotentialPathRules, resolvePotentialPaths } from '../connectivityRules';
import { type CheckContext, type Finding, objectTarget } from './context';
import { potentialTypes } from './netFacts';

/**
 * `norm.protectiveConductorSwitched` (M10): PE oder PEN liegt an einem Anschluss eines Schaltglieds, einer
 * Sicherung oder eines Schutzschalters. Quelle: IEC 60204-1 (der Schutzleiter wird nicht unterbrochen).
 *
 * Gezählt werden Anschlüsse eines Potenzialdurchgangs bei Funktionen, die schalten oder trennen. Messgeräte,
 * Zweidrahtsensoren und Überspannungsschutz zählen nicht. Nur Netze, die ausschließlich PE bzw. PEN führen.
 */
export function checkNormProtectiveConductorSwitched(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const page of ctx.checkedPages) {
    for (const o of ctx.objectsOnPage(page.id)) {
      if (o.kind !== 'symbol') continue;
      const def = ctx.state.projectSymbols.get(o.symbolId)?.definition;
      if (def === undefined || PotentialPathRules[def.functionKind].behavior !== 'passThrough')
        continue;
      for (const id of resolvePotentialPaths(def).flat()) {
        const net = ctx.connectivity.netOfPin(o.id, id);
        if (net === undefined) continue;
        const types = potentialTypes(ctx, net.potentialIds);
        if (types.size !== 1 || !(types.has('PE') || types.has('PEN'))) continue;
        const point = ctx.pinPosition(o, id);
        out.push({
          params: {
            device: ctx.instanceDesignation(o),
            connection: ctx.connectionName(o, id),
            net: net.name,
          },
          targets: [
            objectTarget(o, { connectionId: id, ...(point === undefined ? {} : { point }) }),
          ],
          pageIds: [o.pageId],
        });
        break;
      }
    }
  }
  return out;
}
