import type { DimensionObject } from '../contracts/document';
import type { AngleMdeg, Vec2 } from '../contracts/geometry';
import { angleOfVector, normalizeAngle, unitVector } from '../geometry/angle';

/** Feste Maße der Bemaßungsdarstellung (1/100 mm bzw. Faktoren). Gemeinsam für core und render. */
export const DimensionStyle = {
  /** Lücke zwischen Messpunkt und Beginn der Maßhilfslinie. */
  extensionGap: 100,
  /** Überstand der Maßhilfslinie über die Maßlinie hinaus. */
  extensionOvershoot: 200,
  /** Pfeillänge als Faktor der Texthöhe. */
  arrowLengthFactor: 1,
  /** Halbe Pfeilbreite als Bruchteil der Pfeillänge (Verhältnis 1 : 3). */
  arrowHalfWidthFactor: 1 / 6,
  /** Abstand der Textgrundlinie von der Maßlinie als Faktor der Texthöhe. */
  textGapFactor: 0.3,
} as const;

export interface DimensionSegment {
  readonly start: Vec2;
  readonly end: Vec2;
}

/** Gefülltes Dreieck: Spitze liegt auf der Maßlinienendung. */
export interface DimensionArrowhead {
  readonly tip: Vec2;
  readonly base1: Vec2;
  readonly base2: Vec2;
}

export interface DimensionGeometry {
  /** Zwei Maßhilfslinien (zu Start- und Endpunkt). */
  readonly extensionLines: readonly [DimensionSegment, DimensionSegment];
  readonly dimensionLine: DimensionSegment;
  /** Pfeile an Maßlinienanfang und -ende (innen oder, bei kurzer Maßlinie, außen). */
  readonly arrowheads: readonly [DimensionArrowhead, DimensionArrowhead];
  /** Einfügepunkt des Maßtexts (Grundlinie, horizontal zentriert in Textrichtung). */
  readonly textPosition: Vec2;
  /** Drehwinkel des Texts, immer lesbar (nie auf dem Kopf), 1/1000 Grad, `[0, 360000)`. */
  readonly textRotation: AngleMdeg;
  /** Maßwert in mm (ungerundet). */
  readonly value: number;
  /** Angezeigter Text: `textOverride` oder formatierter Wert. */
  readonly text: string;
}

export type DimensionLocale = 'de' | 'en';

export interface DimensionOptions {
  /** Zahlenformat: `de` = Dezimalkomma, `en` = Dezimalpunkt. Standard `de`. */
  readonly locale?: DimensionLocale | undefined;
}

/** Formatiert einen mm-Wert mit festen Nachkommastellen (ohne Tausendertrennzeichen). */
export function formatMeasure(value: number, decimals: number, locale: DimensionLocale): string {
  const s = value.toFixed(decimals);
  return locale === 'de' ? s.replace('.', ',') : s;
}

function unit(dx: number, dy: number, fallback: Vec2): Vec2 {
  const len = Math.hypot(dx, dy);
  return len === 0 ? fallback : { x: dx / len, y: dy / len };
}

/**
 * Geometrie einer linearen Bemaßung (alles in Dokumentkoordinaten, Gleitkomma, deterministisch).
 *
 * - `aligned`: Maßlinie parallel zur Strecke Start→Ende, verschoben um `offset` entlang der Normalen
 *   `(-dy, dx)` (bei Richtung nach rechts also nach UNTEN für positives `offset`).
 * - `horizontal`: Maßlinie waagerecht auf `y = start.y + offset`, gemessen wird `|Δx|`.
 * - `vertical`: Maßlinie senkrecht auf `x = start.x + offset`, gemessen wird `|Δy|`.
 * - Maßhilfslinien beginnen `extensionGap` hinter dem Messpunkt und ragen `extensionOvershoot` über die
 *   Maßlinie hinaus. Sind sie kürzer als die Lücke, beginnen sie am Messpunkt.
 */
export function computeDimensionGeometry(
  dimension: Pick<
    DimensionObject,
    'start' | 'end' | 'orientation' | 'offset' | 'decimals' | 'textOverride' | 'textHeight'
  >,
  options?: DimensionOptions,
): DimensionGeometry {
  const { start: p1, end: p2, orientation, offset, textHeight } = dimension;
  const locale = options?.locale ?? 'de';

  let d1: Vec2;
  let d2: Vec2;
  let value: number;
  let fallbackExt: Vec2;
  if (orientation === 'aligned') {
    const dir = unit(p2.x - p1.x, p2.y - p1.y, { x: 1, y: 0 });
    const n = { x: -dir.y, y: dir.x };
    d1 = { x: p1.x + n.x * offset, y: p1.y + n.y * offset };
    d2 = { x: p2.x + n.x * offset, y: p2.y + n.y * offset };
    value = Math.hypot(p2.x - p1.x, p2.y - p1.y) / 100;
    fallbackExt = offset < 0 ? { x: -n.x, y: -n.y } : n;
  } else if (orientation === 'horizontal') {
    const y = p1.y + offset;
    d1 = { x: p1.x, y };
    d2 = { x: p2.x, y };
    value = Math.abs(p2.x - p1.x) / 100;
    fallbackExt = { x: 0, y: offset < 0 ? -1 : 1 };
  } else {
    const x = p1.x + offset;
    d1 = { x, y: p1.y };
    d2 = { x, y: p2.y };
    value = Math.abs(p2.y - p1.y) / 100;
    fallbackExt = { x: offset < 0 ? -1 : 1, y: 0 };
  }

  const extension = (p: Vec2, d: Vec2): DimensionSegment => {
    const dist = Math.hypot(d.x - p.x, d.y - p.y);
    const e = unit(d.x - p.x, d.y - p.y, fallbackExt);
    const gap = Math.min(DimensionStyle.extensionGap, dist);
    return {
      start: { x: p.x + e.x * gap, y: p.y + e.y * gap },
      end: {
        x: d.x + e.x * DimensionStyle.extensionOvershoot,
        y: d.y + e.y * DimensionStyle.extensionOvershoot,
      },
    };
  };
  const extensionLines: [DimensionSegment, DimensionSegment] = [
    extension(p1, d1),
    extension(p2, d2),
  ];

  // Maßlinie und Pfeile
  const lineLen = Math.hypot(d2.x - d1.x, d2.y - d1.y);
  const dirLine = unit(d2.x - d1.x, d2.y - d1.y, { x: 1, y: 0 });
  const arrowLen = textHeight * DimensionStyle.arrowLengthFactor;
  const half = arrowLen * DimensionStyle.arrowHalfWidthFactor;
  const inside = lineLen >= 2 * arrowLen;
  const arrow = (tip: Vec2, towardOther: Vec2): DimensionArrowhead => {
    const s = inside ? 1 : -1;
    const bx = tip.x + towardOther.x * arrowLen * s;
    const by = tip.y + towardOther.y * arrowLen * s;
    const px = -towardOther.y * half;
    const py = towardOther.x * half;
    return { tip, base1: { x: bx + px, y: by + py }, base2: { x: bx - px, y: by - py } };
  };
  const arrowheads: [DimensionArrowhead, DimensionArrowhead] = [
    arrow(d1, dirLine),
    arrow(d2, { x: -dirLine.x, y: -dirLine.y }),
  ];

  // Text: lesbare Richtung im Bereich [-90°, 90°)
  let a = angleOfVector(dirLine.x, dirLine.y); // (-180000, 180000]
  if (a >= 90_000) a -= 180_000;
  else if (a < -90_000) a += 180_000;
  const textRotation = normalizeAngle(Math.round(a));
  const up = unitVector(textRotation + 270_000); // „oben“ im Textsystem
  const mid = { x: (d1.x + d2.x) / 2, y: (d1.y + d2.y) / 2 };
  const gapText = textHeight * DimensionStyle.textGapFactor;
  const textPosition = { x: mid.x + up.x * gapText, y: mid.y + up.y * gapText };

  const text = dimension.textOverride ?? formatMeasure(value, dimension.decimals, locale);
  return {
    extensionLines,
    dimensionLine: { start: d1, end: d2 },
    arrowheads,
    textPosition,
    textRotation,
    value,
    text,
  };
}
