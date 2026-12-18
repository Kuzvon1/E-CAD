import type {
  Color,
  FontKey,
  TextHAlign,
  TextLayoutInput,
  TextMetricsProvider,
  TextVAlign,
  DrawCommand,
  Coord,
  Point,
  AngleMdeg,
} from '@ecad/core';
import { layoutText, rotateVector } from '@ecad/core';
import { r, r4 } from './round';

export interface TextSpec {
  readonly position: Point | { readonly x: number; readonly y: number };
  readonly content: string;
  readonly height: Coord;
  readonly rotation: AngleMdeg;
  readonly hAlign: TextHAlign;
  readonly vAlign: TextVAlign;
  readonly font: FontKey;
  readonly maxWidth?: Coord | null | undefined;
}

/**
 * Zerlegt einen Textblock in je einen `text`-Befehl je nichtleerer Zeile. Position (x, y) ist der
 * Ankerpunkt der Zeile auf der Grundlinie (nach Drehung um den Einfügepunkt); `hAlign` bleibt erhalten,
 * damit die echte Schrift korrekt ausgerichtet wird, `vAlign` ist immer 'baseline'. Gleiche
 * `layoutText`-Funktion wie für die Hüllkörper in core.
 */
export function textCommands(
  spec: TextSpec,
  color: Color,
  metrics: TextMetricsProvider,
): DrawCommand[] {
  const input: TextLayoutInput = { ...spec };
  const layout = layoutText(input, metrics);
  const out: DrawCommand[] = [];
  const px = spec.position.x;
  const scaleX = r4(layout.scaleX);
  for (const line of layout.lines) {
    if (line.text === '') continue;
    // Ankerpunkt vor Drehung: abhängig von hAlign
    const ax =
      spec.hAlign === 'left'
        ? line.origin.x
        : spec.hAlign === 'center'
          ? line.origin.x + line.width / 2
          : line.origin.x + line.width;
    const rot = rotateVector(ax - px, line.origin.y - spec.position.y, layout.rotation);
    out.push({
      op: 'text',
      x: r(px + rot.x),
      y: r(spec.position.y + rot.y),
      text: line.text,
      height: r(spec.height),
      rotation: r(layout.rotation),
      hAlign: spec.hAlign,
      vAlign: 'baseline',
      font: spec.font,
      color,
      scaleX,
    });
  }
  return out;
}
