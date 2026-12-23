import { describe, expect, it } from 'vitest';
import { matchPattern } from '../../../src/index';
import { bestMedianMsSpaced } from '../../helpers';

/** M10 (T2-3): Vergleich mit einer naiven, offensichtlich richtigen Fassung. */

type Token = readonly [kind: 'many' | 'one' | 'digit' | 'letter' | 'char', char: string];

function tokens(pattern: string): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern.charAt(i);
    if (c === '\\' && i + 1 < pattern.length) out.push(['char', pattern.charAt(++i)]);
    else if (c === '*') out.push(['many', c]);
    else if (c === '?') out.push(['one', c]);
    else if (c === '#') out.push(['digit', c]);
    else if (c === '@') out.push(['letter', c]);
    else out.push(['char', c]);
  }
  return out;
}

/** Tabelle „passt Textanfang i auf Musteranfang j“. */
function naive(text: string, pattern: string): boolean {
  const t = text.toLowerCase();
  const p = tokens(pattern.toLowerCase());
  let row = [true, ...Array.from({ length: t.length }, () => false)];
  for (const [kind, char] of p) {
    const next = row.map(() => false);
    for (let i = 0; i <= t.length; i++) {
      if (kind === 'many') next[i] = (row[i] ?? false) || (i > 0 && (next[i - 1] ?? false));
      else if (i > 0 && row[i - 1] === true) {
        const c = t.charAt(i - 1);
        next[i] =
          kind === 'one' ||
          (kind === 'digit' && /[0-9]/.test(c)) ||
          (kind === 'letter' && /[a-zäöü]/.test(c)) ||
          (kind === 'char' && c === char);
      }
    }
    row = next;
  }
  return row[t.length] ?? false;
}

describe('matchPattern', () => {
  it('Platzhalter, Maskierung, Groß-/Kleinschreibung', () => {
    expect(matchPattern('-K12', '-k##')).toBe(true);
    expect(matchPattern('-K1', '-K##')).toBe(false);
    expect(matchPattern('Motor Ä', '@otor ä')).toBe(true);
    expect(matchPattern('a*b', 'a\\*b')).toBe(true);
    expect(matchPattern('axb', 'a\\*b')).toBe(false);
    expect(matchPattern('a\\', 'a\\')).toBe(true);
    expect(matchPattern('', '*')).toBe(true);
    expect(matchPattern('', '?')).toBe(false);
    expect(matchPattern('(a+)', '(a+)')).toBe(true);
    expect(matchPattern('aaaa', '(a+)+$')).toBe(false);
  });

  it('10 000 Zufallsfälle wie die naive Fassung', () => {
    let seed = 20261223;
    const random = (n: number): number => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const pick = (alphabet: string, max: number): string =>
      Array.from({ length: random(max + 1) }, () => alphabet.charAt(random(alphabet.length))).join(
        '',
      );
    let hits = 0;
    for (let i = 0; i < 10_000; i++) {
      const text = pick('abAä1*?\\-', 8);
      const pattern = pick('abÄ1*?#@\\-', 6);
      const expected = naive(text, pattern);
      if (expected) hits++;
      expect(matchPattern(text, pattern), `${text} ~ ${pattern}`).toBe(expected);
    }
    expect(hits).toBeGreaterThan(300);
  });

  it('`*a*a*a*a*b` auf 2 000 mal `a` unter 5 ms', async () => {
    const text = 'a'.repeat(2000);
    expect(matchPattern(text, '*a*a*a*a*b')).toBe(false);
    const ms = await bestMedianMsSpaced(
      7,
      () => {
        matchPattern(text, '*a*a*a*a*b');
      },
      { budget: 5, rounds: 40, pauseMs: 100 },
    );
    expect(ms).toBeLessThan(5);
  });
});
