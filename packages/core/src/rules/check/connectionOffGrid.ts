import { type CheckContext, type Finding, objectTarget } from './context';

/**
 * `connection.offGrid`: Anschlusspunkt einer Symbolinstanz liegt nicht auf dem Seitenraster
 * (Seite `gridSize`, sonst Projekteinstellung). Eine Meldung je Instanz mit dem ersten betroffenen
 * Anschluss als Ziel und der Anzahl betroffener Anschlüsse. Reiner Zeichenstil-Hinweis.
 */
export function checkConnectionOffGrid(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const page of ctx.checkedPages) {
    const grid = page.gridSize ?? ctx.state.settings.gridSize;
    if (grid <= 0) continue;
    for (const o of ctx.objectsOnPage(page.id)) {
      if (o.kind !== 'symbol') continue;
      const def = ctx.state.projectSymbols.get(o.symbolId)?.definition;
      if (def === undefined) continue;
      let first: { id: string; point: { x: number; y: number } } | undefined;
      let count = 0;
      for (const c of def.connections) {
        const p = ctx.pinPosition(o, c.id);
        if (p === undefined || (p.x % grid === 0 && p.y % grid === 0)) continue;
        count++;
        first ??= { id: c.id, point: p };
      }
      if (first === undefined) continue;
      out.push({
        params: {
          device: ctx.instanceDesignation(o),
          connection: ctx.connectionName(o, first.id),
          count,
          grid,
        },
        targets: [objectTarget(o, { connectionId: first.id, point: first.point })],
        pageIds: [o.pageId],
      });
    }
  }
  return out;
}
