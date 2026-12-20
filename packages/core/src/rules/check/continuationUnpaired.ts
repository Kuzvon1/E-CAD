import type { ContinuationObject } from '../../contracts/wiring';
import { type CheckContext, type Finding, objectTarget } from './context';

/**
 * `continuation.unpaired`: Unterbrechungsstelle, deren Bezeichnung im ganzen Projekt nur einmal
 * vorkommt – die Leitung „geht weiter“, aber nirgendwohin (IEC 61082: Fortsetzungen müssen ein Ziel
 * haben). Gezählt wird projektweit, gemeldet nur auf den geprüften Seiten.
 */
export function checkContinuationUnpaired(ctx: CheckContext): Finding[] {
  const byName = new Map<string, ContinuationObject[]>();
  for (const page of ctx.pages) {
    for (const o of ctx.objectsOnPage(page.id)) {
      if (o.kind !== 'continuation') continue;
      const name = o.name.trim();
      const list = byName.get(name);
      if (list === undefined) byName.set(name, [o]);
      else list.push(o);
    }
  }
  const out: Finding[] = [];
  for (const [name, list] of byName) {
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
