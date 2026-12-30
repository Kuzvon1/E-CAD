/**
 * Ersatzdarstellung eines Bilds: Rahmen mit Kreuz. Gilt, wenn die Daten fehlen (ADR 0094), und bis die einzelnen
 * Ausgaben Bilder selbst zeichnen.
 */
import type { ImageDrawCommand } from '../contracts/images';
import type { DrawCommand, ResolvedStroke } from '../contracts/render';

const stroke: ResolvedStroke = { color: '#808080', width: 25, lineType: 'solid' };

export function imagePlaceholderCommands(c: ImageDrawCommand): readonly DrawCommand[] {
  const right = c.x + c.width;
  const bottom = c.y + c.height;
  return [
    { op: 'rect', x: c.x, y: c.y, width: c.width, height: c.height, stroke, fill: null },
    { op: 'line', x1: c.x, y1: c.y, x2: right, y2: bottom, stroke },
    { op: 'line', x1: right, y1: c.y, x2: c.x, y2: bottom, stroke },
  ];
}
