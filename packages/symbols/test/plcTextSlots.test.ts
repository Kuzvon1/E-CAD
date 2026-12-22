import { resolvePlcSlots, type SymbolDefinition } from '@ecad/core';
import { describe, expect, it } from 'vitest';
import { symbols } from '../library/plc/index';

/** M7 T9 (Abnahme „Adressierung und Symbolik“): Jedes Kanalsymbol zeigt Adresse, Einkanalsymbole auch Text. */
const definitions: readonly SymbolDefinition[] = symbols;

describe('SPS-Symbole: Textplatzhalter', () => {
  it('14 Kanalsymbole: je Kanal eine Adresse, Einkanalsymbole zusätzlich Symbolname und Kommentar', () => {
    const channelSymbols = definitions.filter((d) => resolvePlcSlots(d).length > 0);
    expect(channelSymbols).toHaveLength(14);
    for (const d of channelSymbols) {
      const slots = resolvePlcSlots(d);
      const sources = d.textSlots.map((s): string => s.source).filter((s) => s.startsWith('plc.'));
      const expected = slots.map((_, i) => `plc.address.${String(i + 1)}`);
      if (slots.length === 1) expected.push('plc.tagName.1', 'plc.comment.1');
      expect(sources.sort(), d.key).toEqual(expected.sort());
    }
  });
});
