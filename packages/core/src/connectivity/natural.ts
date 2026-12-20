/**
 * Natürlicher Vergleich für Netzliste und Netznamen mit Zwischenspeicher der Zerlegung.
 *
 * Gleiche Ordnung wie rules/ `naturalCompareDesignation` (Ziffernfolgen als Zahl, Rest nach Codepoint,
 * dann Anzahl der Teile, dann ganzer Text); hier ohne regulären Ausdruck je Vergleich, weil beim
 * Sortieren tausender Netze sonst die Zerlegung die Laufzeit bestimmt. Ein Test sichert die Gleichheit
 * mit `naturalCompareDesignation` auf Zufallstexten.
 */

interface Tokens {
  readonly parts: readonly string[];
  /** Je Teil: Ziffernfolge ohne führende Nullen (letzte Null bleibt) oder `null` für Nicht-Ziffern. */
  readonly numbers: readonly (string | null)[];
}

const isDigit = (code: number): boolean => code >= 48 && code <= 57;

function tokenize(text: string): Tokens {
  const parts: string[] = [];
  const numbers: (string | null)[] = [];
  let i = 0;
  while (i < text.length) {
    const digit = isDigit(text.charCodeAt(i));
    let j = i + 1;
    while (j < text.length && isDigit(text.charCodeAt(j)) === digit) j++;
    const part = text.slice(i, j);
    parts.push(part);
    if (digit) {
      let k = 0;
      while (k < part.length - 1 && part.charCodeAt(k) === 48) k++;
      numbers.push(part.slice(k));
    } else {
      numbers.push(null);
    }
    i = j;
  }
  return { parts, numbers };
}

function compareTokens(ta: Tokens, tb: Tokens, a: string, b: string): number {
  const n = Math.min(ta.parts.length, tb.parts.length);
  for (let i = 0; i < n; i++) {
    const nx = ta.numbers[i];
    const ny = tb.numbers[i];
    if (nx !== null && nx !== undefined && ny !== null && ny !== undefined) {
      if (nx.length !== ny.length) return nx.length < ny.length ? -1 : 1;
      if (nx !== ny) return nx < ny ? -1 : 1;
    } else {
      const x = ta.parts[i] ?? '';
      const y = tb.parts[i] ?? '';
      if (x !== y) return x < y ? -1 : 1;
    }
  }
  if (ta.parts.length !== tb.parts.length) return ta.parts.length < tb.parts.length ? -1 : 1;
  return a === b ? 0 : a < b ? -1 : 1;
}

export type NaturalCompare = (a: string, b: string) => number;

/**
 * Vergleichsfunktion mit eigenem Zwischenspeicher. Wächst er über `cacheLimit` Einträge (z. B. viele
 * veraltete Namen in einer langen Sitzung), wird er geleert.
 */
export function createNaturalCompare(cacheLimit = Infinity): NaturalCompare {
  const cache = new Map<string, Tokens>();
  const get = (s: string): Tokens => {
    let t = cache.get(s);
    if (t === undefined) {
      if (cache.size >= cacheLimit) cache.clear();
      t = tokenize(s);
      cache.set(s, t);
    }
    return t;
  };
  return (a, b) => (a === b ? 0 : compareTokens(get(a), get(b), a, b));
}

/** Codepoint-Vergleich (IDs). */
export const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
