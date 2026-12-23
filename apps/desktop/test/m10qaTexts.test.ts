/**
 * M10 T9 (Abnahme): Texte zu Norm-Regeln behaupten keine Konformität (ADR 0058).
 */
import { RuleCodes } from '@ecad/core';
import { describe, expect, it } from 'vitest';
import de from '../src/shared/i18n/locales/de.json';
import en from '../src/shared/i18n/locales/en.json';

const Forbidden =
  /konform|normgerecht|normgemäß|erfüllt die norm|zertifi|rechtssicher|garantiert|compliant|conforms|certif|guarantee/i;

function texts(value: unknown, path: string, out: [string, string][]): [string, string][] {
  if (typeof value === 'string') out.push([path, value]);
  else if (typeof value === 'object' && value !== null) {
    for (const [key, next] of Object.entries(value)) texts(next, `${path}.${key}`, out);
  }
  return out;
}

describe('Norm-Texte', () => {
  it.each([
    ['de', de],
    ['en', en],
  ])('%s: keine Zusage der Normerfüllung in Regeltexten', (_language, locale) => {
    const all = texts(locale, '', []).filter(([path]) => /rule|norm|quality/i.test(path));
    // Gegenprobe: Die Texte der Norm-Regeln sind erfasst.
    const norm = RuleCodes.filter((c) => c.startsWith('norm.'));
    expect(norm.length).toBeGreaterThan(0);
    expect(all.length).toBeGreaterThan(norm.length);
    expect(all.filter(([, text]) => Forbidden.test(text))).toEqual([]);
  });
});
