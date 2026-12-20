import { describe, expect, it } from 'vitest';
import {
  closeGlyphSet,
  glyphComponents,
  parseTrueType,
  subsetTrueType,
  FontError,
} from '../src/pdf/truetype';
import { notoSans } from './helpers';

describe('TrueType-Leser (Noto Sans Regular)', () => {
  const font = parseTrueType(notoSans());

  it('liest Kopfdaten', () => {
    expect(font.unitsPerEm).toBe(1000);
    expect(font.numGlyphs).toBe(3884);
    expect(font.postScriptName).toBe('NotoSans-Regular');
    expect(font.capHeight).toBe(714);
    expect(font.ascent).toBe(1069);
    expect(font.descent).toBe(-293);
  });

  // Referenzwerte mit fontTools (Python) aus derselben Datei ermittelt.
  it.each([
    ['A', 36, 639],
    ['Ä', 134, 639],
    ['ä', 166, 561],
    ['ö', 184, 605],
    ['ü', 190, 618],
    ['Ö', 152, 781],
    ['Ü', 158, 731],
    ['ß', 161, 631],
    ['²', 116, 350],
    ['±', 115, 572],
    ['Ω', 373, 717], // U+03A9
    ['\u2126', 543, 717], // U+2126 Ohm-Zeichen
    ['°', 114, 428],
    ['µ', 119, 623], // U+00B5
    ['\u03bc', 392, 626], // U+03BC
    [' ', 3, 260],
    ['-', 16, 322],
    ['€', 538, 572],
  ])('Zeichen %s → Glyphe %i, Breite %i (hmtx)', (ch, gid, width) => {
    const g = font.glyphForCodePoint(ch.codePointAt(0) ?? 0);
    expect(g).toBe(gid);
    expect(font.advances[g]).toBe(width);
  });

  it('fehlende Zeichen → .notdef (0)', () => {
    expect(font.glyphForCodePoint(0x1f600)).toBe(0);
    expect(font.glyphForCodePoint(0x10ffff)).toBe(0);
  });

  it('zusammengesetzte Glyphen: Ä = A + Trema', () => {
    expect(glyphComponents(font, 134)).toEqual([36, 106]);
    expect(glyphComponents(font, 36)).toEqual([]);
    expect(closeGlyphSet(font, [134])).toEqual([0, 36, 106, 134]);
  });

  it('Teilmenge: nur benutzte Glyphen (inkl. Komponenten) haben Umrisse, IDs bleiben', () => {
    const used = [36, 134, 161];
    const glyphs = closeGlyphSet(font, used);
    const sub = subsetTrueType(
      font,
      glyphs,
      new Map([
        [0x41, 36],
        [0xc4, 134],
        [0xdf, 161],
      ]),
    );
    const parsed = parseTrueType(sub);
    expect(parsed.numGlyphs).toBe(162);
    for (let g = 0; g < parsed.numGlyphs; g++) {
      const len = (parsed.glyphOffsets[g + 1] ?? 0) - (parsed.glyphOffsets[g] ?? 0);
      const origLen = (font.glyphOffsets[g + 1] ?? 0) - (font.glyphOffsets[g] ?? 0);
      if (glyphs.includes(g)) expect(len, `Glyphe ${g}`).toBe((origLen + 3) & ~3);
      else expect(len, `Glyphe ${g}`).toBe(0);
      expect(parsed.advances[g]).toBe(font.advances[g]);
    }
    expect(parsed.glyphForCodePoint(0xc4)).toBe(134);
    expect(parsed.glyphForCodePoint(0x42)).toBe(0);
    expect(sub.length).toBeLessThan(notoSans().length * 0.05);
    // Prüfsummenregel: Summe über die ganze Datei = 0xB1B0AFBA
    let sum = 0;
    for (let i = 0; i < sub.length; i += 4) {
      sum =
        (sum +
          (((sub[i] ?? 0) << 24) |
            ((sub[i + 1] ?? 0) << 16) |
            ((sub[i + 2] ?? 0) << 8) |
            (sub[i + 3] ?? 0))) >>>
        0;
    }
    expect(sum).toBe(0xb1b0afba);
  });

  it('Teilmenge ist deterministisch', () => {
    const glyphs = closeGlyphSet(font, [36, 37]);
    const m = new Map([
      [0x41, 36],
      [0x42, 37],
    ]);
    expect(subsetTrueType(font, glyphs, m)).toEqual(subsetTrueType(font, glyphs, m));
  });

  it.each([
    ['leer', new Uint8Array(0), 'truncated'],
    ['CFF', Uint8Array.from([0x4f, 0x54, 0x54, 0x4f, 0, 1, 0, 0, 0, 0, 0, 0]), 'cffNotSupported'],
    [
      'Sammlung',
      Uint8Array.from([0x74, 0x74, 0x63, 0x66, 0, 1, 0, 0, 0, 0, 0, 0]),
      'collectionNotSupported',
    ],
    ['Zufall', Uint8Array.from({ length: 64 }, (_, i) => (i * 37) & 0xff), 'notTrueType'],
    ['abgeschnitten', notoSans().slice(0, 2000), 'truncated'],
  ])('ungültige Schrift (%s) → FontError %s', (_n, bytes, reason) => {
    try {
      parseTrueType(bytes);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(FontError);
      expect((e as FontError).reason).toBe(reason);
    }
  });

  it('fehlende Tabelle wird gemeldet', () => {
    const bytes = notoSans().slice();
    // Tag der Tabelle 'cmap' im Verzeichnis unkenntlich machen
    const s = Buffer.from(bytes).toString('latin1', 0, 12 + 16 * 20);
    const at = s.indexOf('cmap');
    bytes[at] = 0x78;
    expect(() => parseTrueType(bytes)).toThrow(/cmap/);
  });
});
