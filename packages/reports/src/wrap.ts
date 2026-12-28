/**
 * Umbruch in Berichtszellen (ADR 0077): Bis zum Stauchfaktor 3/4 bleibt ein Text in einer Zeile, erst darunter
 * wird umgebrochen: nach `, ` und `; `, sonst am Leerzeichen, notfalls hart.
 */
import type { TextMetricsProvider } from '@ecad/core';
import { bindsValue } from './columnFit';

/** Größte gemessene Breite, die mit der Stauchreserve `budget` nicht unter den Faktor 3/4 fällt. */
const fitsBudget = (width: number, budget: number): boolean => width * 3 <= budget * 4;

/** Höchste Zahl an Zeichen (Codepunkte) ab `start`, die noch in die Zeile passt, mindestens 1. */
function fittingLength(
  chars: readonly string[],
  start: number,
  fits: (text: string) => boolean,
): number {
  const length = chars.length - start;
  const prefix = (n: number): string => chars.slice(start, start + n).join('');
  let low = 1;
  let high = 2;
  while (high < length && fits(prefix(high))) {
    low = high;
    high *= 2;
  }
  high = Math.min(high, length);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(prefix(mid))) low = mid;
    else high = mid - 1;
  }
  return low;
}

/**
 * Text in Zeilen teilen; `budget` ist die Stauchreserve der Zelle (`maxWidth`), `height` die Versalhöhe. Passt
 * der Text ungeteilt, ist das Ergebnis genau `[text]`. Die Leerstelle an einer Trennstelle entfällt.
 */
export function wrapText(
  metrics: TextMetricsProvider,
  text: string,
  budget: number,
  height: number,
): string[] {
  const fits = (s: string): boolean =>
    fitsBudget(metrics.measureLine(s, height, 'standard'), budget);
  if (fits(text)) return [text];
  const lines: string[] = [];
  // Nur mit Positionen arbeiten: der Aufwand wächst mit der Länge, nicht mit ihrem Quadrat.
  const chars = Array.from(text);
  let start = 0;
  while (start < chars.length) {
    const left = chars.length - start;
    const max = fittingLength(chars, start, fits);
    if (max >= left && fits(chars.slice(start).join(''))) break;
    // Die Leerstelle direkt hinter der letzten passenden Stelle zählt mit, sie entfällt ja.
    let list = -1;
    let space = -1;
    // Leerstelle zwischen Zahl und Einheit: nur, wenn es keine andere gibt.
    let bound = -1;
    for (let i = Math.min(max, left - 1); i > 0; i--) {
      if (chars[start + i] !== ' ') continue;
      const around = (from: number, to: number): string =>
        chars.slice(Math.max(0, from), to).join('');
      if (bindsValue(around(start + i - 8, start + i), around(start + i + 1, start + i + 9))) {
        if (bound < 0) bound = i;
        continue;
      }
      if (space < 0) space = i;
      const before = chars[start + i - 1];
      if (before === ',' || before === ';') {
        list = i;
        break;
      }
    }
    const at = list >= 0 ? list : space >= 0 ? space : bound;
    lines.push(chars.slice(start, start + (at >= 0 ? at : max)).join(''));
    start += at >= 0 ? at + 1 : max;
  }
  if (start < chars.length) lines.push(chars.slice(start).join(''));
  return lines;
}
