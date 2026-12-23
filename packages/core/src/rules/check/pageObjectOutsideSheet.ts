import type { Page, PageObject } from '../../contracts/document';
import { PageFormats } from '../../contracts/document';
import type { Box, Point } from '../../contracts/geometry';
import { boxFromPoints } from '../../geometry/box';
import { getObjectBounds } from '../../model/bounds';
import { layoutSymbolInstance } from '../../symbols/layout';
import { approximateTextMetrics } from '../../text/metrics';
import { type CheckContext, type Finding, objectTarget } from './context';

/** 1 mm Spielraum für Linienbreiten und geschätzte Textmaße. */
const tolerance = 100;

/** Größte Entfernung eines Grafik- oder Anschlusspunkts vom Einfügepunkt (gilt für alle Drehungen). */
function symbolReach(ctx: CheckContext, symbolId: string, cache: Map<string, number>): number {
  let reach = cache.get(symbolId);
  if (reach !== undefined) return reach;
  reach = 0;
  const def = ctx.state.projectSymbols.get(symbolId)?.definition;
  const see = (x: number, y: number, extra = 0): void => {
    reach = Math.max(reach ?? 0, Math.abs(x) + extra, Math.abs(y) + extra);
  };
  for (const c of def?.connections ?? []) see(c.position.x, c.position.y);
  for (const g of def?.graphics ?? []) {
    switch (g.kind) {
      case 'line':
        see(g.start.x, g.start.y);
        see(g.end.x, g.end.y);
        break;
      case 'polyline':
        for (const p of g.points) see(p.x, p.y);
        break;
      case 'rectangle':
        see(g.origin.x, g.origin.y);
        see(g.origin.x + g.width, g.origin.y + g.height);
        break;
      case 'circle':
      case 'arc':
        see(g.center.x, g.center.y, g.radius);
        break;
      case 'text':
        see(g.position.x, g.position.y, g.height * (g.content.length + 1));
        break;
    }
  }
  cache.set(symbolId, reach);
  return reach;
}

/** Punkte, die den Umfang eines Objekts beschreiben; `null` = nichts zu prüfen. */
function extent(
  ctx: CheckContext,
  o: PageObject,
  sheet: Box,
  reaches: Map<string, number>,
): Box | null {
  switch (o.kind) {
    case 'wire':
      return boxFromPoints(ctx.wirePoints(o));
    case 'symbol': {
      // Der Regelfall liegt weit innen; nur randnahe Instanzen werden genau berechnet.
      const reach = symbolReach(ctx, o.symbolId, reaches);
      const { x, y } = o.position;
      if (
        x - reach >= sheet.minX &&
        x + reach <= sheet.maxX &&
        y - reach >= sheet.minY &&
        y + reach <= sheet.maxY
      )
        return null;
      const symbol = ctx.state.projectSymbols.get(o.symbolId);
      if (symbol === undefined) return boxFromPoints([o.position]);
      // Ohne Textwerte: überstehende Gerätebeschriftungen sind kein Befund.
      return layoutSymbolInstance(o, symbol, {}, approximateTextMetrics).bounds;
    }
    case 'junction':
    case 'potentialConnector':
    case 'continuation':
    case 'cabinetView':
      return boxFromPoints([o.position]);
    default:
      return getObjectBounds(o, approximateTextMetrics);
  }
}

function sheetOf(page: Page): Box {
  const paper = PageFormats[page.format];
  const landscape = page.orientation === 'landscape';
  const width = landscape ? paper.height : paper.width;
  const height = landscape ? paper.width : paper.height;
  return { minX: -tolerance, minY: -tolerance, maxX: width + tolerance, maxY: height + tolerance };
}

/**
 * `page.objectOutsideSheet` (M10): Objekt liegt ganz oder teilweise außerhalb des Blatts und fehlt damit im
 * Ausdruck. Textmaße sind geschätzt, darum 1 mm Spielraum. Beschriftungen von Symbolen, Leitungen und
 * Verbindern zählen nicht.
 */
export function checkPageObjectOutsideSheet(ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  const reaches = new Map<string, number>();
  for (const page of ctx.checkedPages) {
    const sheet = sheetOf(page);
    for (const o of ctx.objectsOnPage(page.id)) {
      const box = extent(ctx, o, sheet, reaches);
      if (
        box === null ||
        (box.minX >= sheet.minX &&
          box.minY >= sheet.minY &&
          box.maxX <= sheet.maxX &&
          box.maxY <= sheet.maxY)
      )
        continue;
      const point: Point = {
        x: Math.round((box.minX + box.maxX) / 2),
        y: Math.round((box.minY + box.maxY) / 2),
      };
      out.push({ params: {}, targets: [objectTarget(o, { point })], pageIds: [page.id] });
    }
  }
  return out;
}
