import { approximateTextMetrics } from '@ecad/core';
import type { DisplayItem, DrawCommand, PageDisplayList } from '@ecad/core/contracts';

/** Ab dieser Anzahl Display-Items wird während Zoom/Pan vereinfacht gezeichnet. */
export const LodMinItems = 2000;

/** Ab dieser Anzahl Textbefehle lohnt sich die vereinfachte Darstellung während Zoom/Pan. */
export const LodMinTextCommands = 200;

function textToBar(c: Extract<DrawCommand, { op: 'text' }>): DrawCommand {
  const width = approximateTextMetrics.measureLine(c.text, c.height, c.font) * c.scaleX;
  const x0 = c.hAlign === 'left' ? 0 : c.hAlign === 'center' ? -width / 2 : -width;
  const y0 = -c.height * 0.75;
  const h = c.height * 0.5;
  if (c.rotation === 0) {
    return { op: 'rect', x: c.x + x0, y: c.y + y0, width, height: h, stroke: null, fill: c.color };
  }
  const rad = (c.rotation * Math.PI) / 180_000;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const corner = (px: number, py: number): [number, number] => [
    c.x + px * cos - py * sin,
    c.y + px * sin + py * cos,
  ];
  const points = [
    corner(x0, y0),
    corner(x0 + width, y0),
    corner(x0 + width, y0 + h),
    corner(x0, y0 + h),
  ];
  return { op: 'polyline', points: points.flat(), closed: true, stroke: null, fill: c.color };
}

/**
 * Vereinfachte Display-Liste für laufendes Zoomen/Verschieben: Texte werden als Balken gezeichnet
 * (wie die Detailstufe des Renderers bei sehr kleiner Schrift). Liefert `null`, wenn sich das nicht lohnt.
 */
export function buildInteractionList(list: PageDisplayList): PageDisplayList | null {
  if (list.items.length < LodMinItems) return null;
  let texts = 0;
  for (const item of list.items) {
    for (const c of item.commands) if (c.op === 'text') texts++;
  }
  const bars = texts >= LodMinTextCommands;
  const simplify = (c: DrawCommand): DrawCommand => {
    if (c.op === 'text') return bars ? textToBar(c) : c;
    // Gestrichelte Linien sind in der Software-Rasterung teuer: während der Geste durchgezogen.
    if (c.stroke !== null && c.stroke.lineType !== 'solid') {
      return { ...c, stroke: { ...c.stroke, lineType: 'solid' } };
    }
    return c;
  };
  const items: DisplayItem[] = list.items.map((item) => ({
    ...item,
    commands: item.commands.map(simplify),
  }));
  return { ...list, items };
}
