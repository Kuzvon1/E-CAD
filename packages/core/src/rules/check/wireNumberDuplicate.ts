import type { EntityId, PageObject } from '../../contracts/document';
import { type CheckContext, type Finding, objectTarget } from './context';

/**
 * `wireNumber.duplicate`: Dieselbe (nicht leere) Leitungsnummer in verschiedenen Netzen. Eine Meldung
 * je Nummer; Ziele: je Netz die erste Leitung (Seitenbaum, dann ID).
 */
export function checkWireNumberDuplicate(ctx: CheckContext): Finding[] {
  // Nummer → Netzindex → erste Leitung
  const byNumber = new Map<string, Map<number, PageObject>>();
  for (const page of ctx.pages) {
    for (const o of ctx.objectsOnPage(page.id)) {
      if (o.kind !== 'wire' || o.attributes.number === '') continue;
      const net = ctx.connectivity.netOfObject(o.id);
      if (net === undefined) continue;
      let nets = byNumber.get(o.attributes.number);
      if (nets === undefined)
        byNumber.set(o.attributes.number, (nets = new Map<number, PageObject>()));
      const known = nets.get(net.index);
      if (known === undefined || (known.pageId === o.pageId && o.id < known.id))
        nets.set(net.index, o);
    }
  }
  const out: Finding[] = [];
  const numbers = [...byNumber.keys()].sort((a, b) => ctx.naturalCompare(a, b));
  for (const number of numbers) {
    const nets = byNumber.get(number);
    if (nets === undefined || nets.size < 2) continue;
    const entries = [...nets.entries()].sort((a, b) => a[0] - b[0]);
    const pageIds: EntityId[] = [];
    for (const [index] of entries) pageIds.push(...(ctx.connectivity.nets[index]?.pageIds ?? []));
    out.push({
      params: {
        number,
        nets: entries.map(([i]) => ctx.connectivity.nets[i]?.name ?? '').join(', '),
        count: nets.size,
      },
      targets: entries.map(([, w]) => objectTarget(w)),
      pageIds,
    });
  }
  return out;
}
