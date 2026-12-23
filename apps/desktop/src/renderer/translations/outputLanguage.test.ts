import { setTranslations, updateSettings } from '@ecad/core';
import { describe, expect, it } from 'vitest';
import {
  charactersWithoutGlyph,
  checkOutputLanguage,
  outputLanguages,
  resolveFixedTextLanguage,
} from './outputLanguage';
import { info, run, standardCommands, testEditor } from './testProject.testkit';

describe('Ausgabesprache', () => {
  it('Quellsprache zuerst; feste Texte sonst Englisch', () => {
    expect(outputLanguages({ source: 'de', targets: ['fr', 'en'] })).toEqual(['de', 'fr', 'en']);
    expect(resolveFixedTextLanguage('de')).toBe('de');
    expect(resolveFixedTextLanguage('fr')).toBe('en');
  });

  it('nennt Zeichen ohne Glyphe einmal', () => {
    expect(charactersWithoutGlyph(['Größe µ Ω\n', '电机 电'])).toEqual(['电', '机']);
  });

  it('zählt fehlende Übersetzungen und prüft die ausgegebenen Texte', () => {
    const editor = testEditor([
      ...standardCommands,
      updateSettings({ languages: { source: 'de', targets: ['zh-CN'] } }),
    ]);
    const before = checkOutputLanguage(editor.getState(), info, 'zh-CN');
    expect(before.missingGlyphs).toEqual([]);
    run(
      editor,
      setTranslations([{ scope: 'all', source: 'Motorschutz', language: 'zh-CN', text: '电机' }]),
    );
    const after = checkOutputLanguage(editor.getState(), info, 'zh-CN');
    expect(after.missingCount).toBe(before.missingCount - 1);
    expect(after.missingGlyphs).toEqual(['电', '机']);
    expect(checkOutputLanguage(editor.getState(), info, 'de')).toEqual({
      missingCount: 0,
      missingGlyphs: [],
    });
  });
});
