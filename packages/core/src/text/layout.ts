import type { AngleMdeg, Box, Coord, Point, Vec2 } from '../contracts/geometry';
import type { FontKey, TextHAlign, TextVAlign } from '../contracts/document';
import type { TextLayout, TextMetricsProvider } from '../contracts/query';
import { boxFromPoints } from '../geometry/box';
import { rotateVector } from '../geometry/angle';

/** Anteil der Schrifthöhe, den die Hüllkörper unter der letzten Grundlinie für Unterlängen vorsehen. */
export const DescenderFactor = 0.25;

/** Eingabe von `layoutText`: Textobjekt oder Schriftfeldfeld (gleiche Felder, optional `maxWidth`). */
export interface TextLayoutInput {
  readonly position: Point;
  readonly content: string;
  readonly height: Coord;
  readonly rotation: AngleMdeg;
  readonly hAlign: TextHAlign;
  readonly vAlign: TextVAlign;
  readonly font: FontKey;
  /**
   * Maximale Breite des breitesten Zeilenblocks (Schriftfeldfelder). Ist der Text breiter, wird er
   * horizontal gestaucht (`scaleX < 1`), nie abgeschnitten. `null`/fehlend = unbegrenzt.
   */
  readonly maxWidth?: Coord | null | undefined;
}

/** `TextLayout` plus Stauchungsfaktor. Zeilenbreiten und Hüllkörper enthalten die Stauchung bereits. */
export interface TextLayoutResult extends TextLayout {
  /** Horizontaler Stauchungsfaktor (1 = unverändert). Renderer skaliert die Glyphen in x damit. */
  readonly scaleX: number;
  /** Drehwinkel (1/1000 Grad) um `position` für Zeichenbefehle und Hüllkörper. */
  readonly rotation: AngleMdeg;
  /** Drehpunkt (= Einfügepunkt). */
  readonly pivot: Point;
}

/**
 * Berechnet die Lage eines Textblocks. Dieselbe Funktion bestimmt Hüllkörper (core) und Zeichenbefehle
 * (render), damit beide übereinstimmen.
 *
 * Konventionen (y nach unten):
 * - Schrifthöhe `height` = Versalhöhe. Die erste Grundlinie liegt bei `y0`, jede weitere
 *   `lineSpacing × height` tiefer.
 * - vAlign: `top` = Oberkante der ersten Zeile (Versalhöhe) am Einfügepunkt; `middle` = Mitte zwischen
 *   Oberkante erster Zeile und Grundlinie letzter Zeile; `baseline` = erste Grundlinie; `bottom` =
 *   Grundlinie der letzten Zeile.
 * - hAlign wirkt je Zeile (links/zentriert/rechts bündig am Einfügepunkt).
 * - `lines[i].origin` sind absolute Dokumentkoordinaten VOR der Drehung um `position`.
 * - Der Hüllkörper reicht von der Oberkante der ersten Zeile bis `DescenderFactor × height` unter die
 *   letzte Grundlinie und ist nach der Drehung achsparallel neu berechnet.
 */
export function layoutText(input: TextLayoutInput, metrics: TextMetricsProvider): TextLayoutResult {
  const { position, height, hAlign, vAlign, font } = input;
  const rawLines = input.content.split('\n');
  const rawWidths = rawLines.map((l) => metrics.measureLine(l, height, font));
  const widest = rawWidths.reduce((m, w) => Math.max(m, w), 0);
  const maxWidth = input.maxWidth ?? null;
  const scaleX = maxWidth !== null && widest > maxWidth && widest > 0 ? maxWidth / widest : 1;

  const pitch = metrics.lineSpacing * height;
  const n = rawLines.length;
  const lastOffset = (n - 1) * pitch;
  let y0: number;
  switch (vAlign) {
    case 'top':
      y0 = position.y + height;
      break;
    case 'middle':
      y0 = position.y - (height + lastOffset) / 2 + height;
      break;
    case 'baseline':
      y0 = position.y;
      break;
    case 'bottom':
      y0 = position.y - lastOffset;
      break;
  }

  const lines: { text: string; origin: Vec2; width: number }[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < n; i++) {
    const text = rawLines[i] ?? '';
    const width = (rawWidths[i] ?? 0) * scaleX;
    let x: number;
    switch (hAlign) {
      case 'left':
        x = position.x;
        break;
      case 'center':
        x = position.x - width / 2;
        break;
      case 'right':
        x = position.x - width;
        break;
    }
    lines.push({ text, origin: { x, y: y0 + i * pitch }, width });
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x + width);
  }

  const top = y0 - height;
  const bottom = y0 + lastOffset + DescenderFactor * height;
  const corners = [
    { x: minX, y: top },
    { x: maxX, y: top },
    { x: maxX, y: bottom },
    { x: minX, y: bottom },
  ].map((c) => {
    const r = rotateVector(c.x - position.x, c.y - position.y, input.rotation);
    return { x: position.x + r.x, y: position.y + r.y };
  });
  const bounds: Box = boxFromPoints(corners) ?? { minX, minY: top, maxX, maxY: bottom };

  return {
    lines,
    bounds,
    hAlign,
    vAlign,
    scaleX,
    rotation: input.rotation,
    pivot: position,
  };
}
