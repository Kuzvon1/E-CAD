import type { RuleTarget } from '../../contracts/ruleCheck';
import { getPageDiscipline } from '../discipline';
import { type CheckContext, type Finding, objectTarget } from './context';

/**
 * `wire.openEnd`: Leitungsende ohne Anker (freies Ende). Eine Meldung je Leitung; bei zwei freien
 * Enden zeigen zwei Ziele (gleiche Leitung, je ein Punkt) auf beide Stellen.
 *
 * Fachrichtung (M11, ADR 0066): Im Übersichtsplan darf eine Linie frei enden (keine Meldung), in Fluidplan
 * und Fließbild ist das freie Ende eine Warnung (Abgang zu anderen Anlagenteilen ist dort üblich).
 */
export function checkWireOpenEnd(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const page of ctx.checkedPages) {
    const discipline = getPageDiscipline(ctx.state, page.id);
    if (discipline === 'singleLine') continue;
    for (const o of ctx.objectsOnPage(page.id)) {
      if (o.kind !== 'wire') continue;
      const targets: RuleTarget[] = [];
      if (o.from.type === 'free') targets.push(objectTarget(o, { point: o.from.point }));
      if (o.to.type === 'free') targets.push(objectTarget(o, { point: o.to.point }));
      if (targets.length === 0) continue;
      out.push({
        params: { net: ctx.connectivity.netOfObject(o.id)?.name ?? '', ends: targets.length },
        targets,
        pageIds: [o.pageId],
        ...(discipline === 'electrical' ? {} : { severity: 'warning' as const }),
      });
    }
  }
  return out;
}
