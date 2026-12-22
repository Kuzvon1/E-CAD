import type { Coord, FontKey, TextMetricsProvider } from '@ecad/core';
import { approximateTextMetrics } from '@ecad/core';
import { CapHeightRatio } from './constants';
import { AdvanceRuns, FontUnitsPerEm, MissingGlyphAdvance } from './fontWidths.data';

let table: ReadonlyMap<number, number> | null = null;

/** Zeichen (Codepoint) → Vorschubbreite in Schrifteinheiten. */
export function fontAdvances(): ReadonlyMap<number, number> {
  if (table !== null) return table;
  const map = new Map<number, number>();
  for (const run of AdvanceRuns) {
    const [start, widths = ''] = run.split(':');
    let code = Number.parseInt(start ?? '', 16);
    for (const part of widths.split(',')) {
      const [width, count = '1'] = part.split('*');
      for (let i = 0; i < Number(count); i++) map.set(code++, Number(width));
    }
  }
  table = map;
  return map;
}

/**
 * Breite mit der gebündelten Schrift. Nur für das Stauchen von Schriftfeldfeldern mit `maxWidth`;
 * Hüllkörper und Auswahl rechnen weiter mit der Näherung aus core (ADR 0007).
 */
export const fontTextMetrics: TextMetricsProvider = {
  measureLine(text: string, height: Coord, _font: FontKey): number {
    const advances = fontAdvances();
    let units = 0;
    for (const char of text) units += advances.get(char.codePointAt(0) ?? 0) ?? MissingGlyphAdvance;
    return (units * height) / (FontUnitsPerEm * CapHeightRatio);
  },
  lineSpacing: approximateTextMetrics.lineSpacing,
};
