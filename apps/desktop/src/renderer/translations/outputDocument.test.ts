import { setTranslations, updateSettings } from '@ecad/core';
import { describe, expect, it } from 'vitest';
import { nameWithLanguage, outputDocument } from './outputDocument';
import { info, run, standardCommands, testEditor } from './testProject.testkit';

const titles = (state: { pages: ReadonlyMap<string, { title: string }> }): string[] =>
  [...state.pages.values()].map((p) => p.title);

describe('Sicht für die Ausgabe', () => {
  it('ohne Zielsprache bleibt alles wie in der Oberfläche', () => {
    const state = testEditor(standardCommands).getState();
    const output = outputDocument(state, info, 'en', 'de');
    expect(output).toMatchObject({ code: null, language: 'de' });
    expect(output.state).toBe(state);
    expect(output.textLanguage).toBeUndefined();
  });

  it('Vorgabe ist die Quellsprache; die Fremdsprache ändert den bearbeiteten Stand nicht', () => {
    const editor = testEditor([
      ...standardCommands,
      updateSettings({ languages: { source: 'de', targets: ['fr'] } }),
    ]);
    run(
      editor,
      setTranslations([{ scope: 'all', source: 'Einspeisung', language: 'fr', text: 'Arrivée' }]),
    );
    const state = editor.getState();
    // Oberfläche englisch, Ausgabe trotzdem in der Quellsprache des Projekts.
    expect(outputDocument(state, info, null, 'en')).toMatchObject({ code: 'de', language: 'de' });
    const french = outputDocument(state, info, 'fr', 'de');
    expect(french).toMatchObject({ code: 'fr', language: 'en', textLanguage: 'en' });
    expect(titles(french.state)).toContain('Arrivée');
    expect(titles(state)).toContain('Einspeisung');
    expect(editor.getState()).toBe(state);
    // Entfernte Sprache: zurück zur Quellsprache.
    expect(outputDocument(state, info, 'it', 'de').code).toBe('de');
  });

  it('Dateiname trägt das Sprachkürzel auch bei langen Namen', () => {
    expect(nameWithLanguage('Anlage', null)).toBe('Anlage');
    expect(nameWithLanguage('Anlage', 'pt-BR')).toBe('Anlage_pt-BR');
    const long = nameWithLanguage('x'.repeat(100), 'en');
    expect(long).toHaveLength(100);
    expect(long.endsWith('_en')).toBe(true);
  });
});
