import type { MatchPattern } from '../../contracts/ruleConfig';

/**
 * Platzhaltermuster eigener Regeln (ADR 0059): `*` beliebig viele Zeichen, `?` ein Zeichen, `#` eine Ziffer,
 * `@` ein Buchstabe, `\` hebt die Bedeutung auf. Geprüft wird der ganze Text. Kein regulärer Ausdruck: Das
 * Muster wird in Zeichenschritte zerlegt und mit Rücksprung nur zum letzten `*` verglichen, also in höchstens
 * Textlänge × Musterlänge Schritten.
 */

type Token =
  | { readonly type: 'many' | 'one' | 'digit' | 'letter' }
  | { readonly type: 'char'; readonly char: string };

/** Vergleich ohne Groß-/Kleinschreibung, Faltung wie beim Berichtsfilter. */
export function foldRuleText(text: string): string {
  return text.replace(/[A-ZÄÖÜ]/g, (c) => c.toLowerCase());
}

/** Zeichen als Unicode-Codepunkte. */
const codePoints = (text: string): string[] => Array.from(text);

/** Gefalteter Text als Zeichenfolge für `matchTokens`. */
export const patternChars = (text: string): readonly string[] => codePoints(foldRuleText(text));

export function compilePattern(pattern: string): readonly Token[] {
  const chars = codePoints(foldRuleText(pattern));
  const tokens: Token[] = [];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] ?? '';
    if (c === '\\' && i + 1 < chars.length) {
      tokens.push({ type: 'char', char: chars[++i] ?? '' });
    } else if (c === '*') {
      if (tokens[tokens.length - 1]?.type !== 'many') tokens.push({ type: 'many' });
    } else if (c === '?') tokens.push({ type: 'one' });
    else if (c === '#') tokens.push({ type: 'digit' });
    else if (c === '@') tokens.push({ type: 'letter' });
    else tokens.push({ type: 'char', char: c });
  }
  return tokens;
}

const letter = /^\p{L}$/u;

/** Ohne regulären Ausdruck für die häufigen Zeichen: Der Vergleich läuft bis zu millionenfach je Prüflauf. */
const isDigit = (c: string): boolean => c >= '0' && c <= '9' && c.length === 1;
const isLetter = (c: string): boolean => (c >= 'a' && c <= 'z' && c.length === 1) || letter.test(c);

function fits(token: Token, c: string): boolean {
  switch (token.type) {
    case 'char':
      return token.char === c;
    case 'digit':
      return isDigit(c);
    case 'letter':
      return isLetter(c);
    default:
      return token.type === 'one';
  }
}

/** Restliche Zeichenvergleiche eines Prüflaufs. */
export interface StepBudget {
  steps: number;
}

/** `chars` = `patternChars(text)`. `null`, wenn das Budget erschöpft ist (Ergebnis unbekannt). */
export function matchTokens(
  chars: readonly string[],
  tokens: readonly Token[],
  budget: StepBudget,
): boolean | null {
  let t = 0;
  let p = 0;
  let star = -1;
  let resume = 0;
  while (t < chars.length) {
    if (--budget.steps < 0) return null;
    const token = tokens[p];
    if (token?.type === 'many') {
      star = p++;
      resume = t;
    } else if (token !== undefined && fits(token, chars[t] ?? '')) {
      p++;
      t++;
    } else if (star >= 0) {
      p = star + 1;
      t = ++resume;
    } else return false;
  }
  while (tokens[p]?.type === 'many') p++;
  return p === tokens.length;
}

/** Contract `MatchPattern`. */
export const matchPattern: MatchPattern = (text, pattern) =>
  matchTokens(patternChars(text), compilePattern(pattern), { steps: Infinity }) === true;
