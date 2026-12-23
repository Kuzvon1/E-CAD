import type { ContinuationObject } from '../../contracts/wiring';
import { getPageDiscipline } from '../discipline';
import { type CheckContext, type Finding, objectTarget } from './context';

/**
 * `continuation.unpaired`: Unterbrechungsstelle, deren Bezeichnung im ganzen Projekt nur einmal
 * vorkommt – die Leitung „geht weiter“, aber nirgendwohin (IEC 61082: Fortsetzungen müssen ein Ziel
 * haben). Gezählt wird projektweit je Fachrichtung (M11, ADR 0066), gemeldet nur auf den geprüften Seiten.
 */
export function checkContinuationUnpaired(ctx: CheckContext): Finding[] {
  const groups = new Map<string, { name: string; list: ContinuationObject[] }>();
  for (const page of ctx.pages) {
    for (const o of ctx.objectsOnPage(page.id)) {
      if (o.kind !== 'continuation') continue;
      const name = o.name.trim();
      const key = `${getPageDiscipline(ctx.state, page.id)}\u0000${name}`;
      const group = groups.get(key);
      if (group === undefined) groups.set(key, { name, list: [o] });
      else group.list.push(o);
    }
  }
  const out: Finding[] = [];
  for (const { name, list } of groups.values()) {
    const only = list[0];
    if (list.length !== 1 || only === undefined || !ctx.isCheckedPage(only.pageId)) continue;
    out.push({
      params: { name },
      targets: [objectTarget(only, { point: only.position })],
      pageIds: [only.pageId],
    });
  }
  return out;
}
