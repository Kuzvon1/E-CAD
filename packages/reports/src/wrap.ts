/**
 * Umbruch in Berichtszellen (ADR 0077): Bis zum Stauchfaktor 3/4 bleibt ein Text in einer Zeile, erst darunter
 * wird umgebrochen: nach `, ` und `; `, sonst am Leerzeichen, notfalls hart.
 */
import type { TextMetricsProvider } from '@ecad/core';

/** Größte gemessene Breite, die mit der Stauchreserve `budget` nicht unter den Faktor 3/4 fällt. */
const fitsBudget = (width: number, budget: number): boolean => width * 3 <= budget * 4;

/** Höchste Zahl an Zeichen (Codepunkte) ab dem Anfang, die noch in die Zeile passt, mindestens 1. */
function fittingLength(chars: readonly string[], fits: (text: string) => boolean): number {
  const prefix = (n: number): string => chars.slice(0, n).join('');
  let low = 1;
  let high = 2;
  while (high < chars.length && fits(prefix(high))) {
    low = high;
    high *= 2;
  }
  high = Math.min(high, chars.length);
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
  let rest = Array.from(text);
  while (rest.length > 0 && !fits(rest.join(''))) {
    const max = fittingLength(rest, fits);
    // Die Leerstelle direkt hinter der letzten passenden Stelle zählt mit, sie entfällt ja.
    let list = -1;
    let space = -1;
    for (let i = Math.min(max, rest.length - 1); i > 0; i--) {
      if (rest[i] !== ' ') continue;
      if (space < 0) space = i;
      if (rest[i - 1] === ',' || rest[i - 1] === ';') {
        list = i;
        break;
      }
    }
    const at = list >= 0 ? list : space;
    lines.push(rest.slice(0, at >= 0 ? at : max).join(''));
    rest = rest.slice(at >= 0 ? at + 1 : max);
  }
  if (rest.length > 0) lines.push(rest.join(''));
  return lines;
}
