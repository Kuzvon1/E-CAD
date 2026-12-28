import { builtinLibraries } from '@ecad/symbols';
import { describe, expect, it } from 'vitest';
import { offeredOnPage } from './offeredOnPage';

const symbols = builtinLibraries.flatMap((l) => l.symbols);
const count = (
  ...args: Parameters<typeof offeredOnPage> extends [unknown, ...infer R] ? R : never
) => symbols.filter((s) => s.representation === 'singleLine' && offeredOnPage(s, ...args)).length;
const all = symbols.filter((s) => s.representation === 'singleLine').length;

describe('Symbole je Seite (Review M11 N5)', () => {
  it('bietet einpolige Symbole auf elektrischen Seiten nicht an, außer auf „Übersicht“', () => {
    expect(all).toBeGreaterThan(20);
    for (const kind of ['schematic', 'cover', 'cabinetLayout'] as const) {
      expect(count('electrical', kind)).toBe(0);
    }
    expect(count('electrical', 'overview')).toBe(all);
    expect(count('singleLine', 'singleLine')).toBe(all);
  });

  it('lässt allpolige Symbole und die Fachrichtungen unverändert', () => {
    const multi = symbols.find((s) => s.representation === 'multiLine');
    if (multi === undefined) throw new Error('multiLine');
    expect(offeredOnPage(multi, 'electrical', 'schematic')).toBe(true);
    expect(offeredOnPage(multi, 'fluid', 'fluid')).toBe(false);
  });
});
