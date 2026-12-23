import { compareStates, setTranslations, updatePage, updateSettings } from '@ecad/core';
import { describe, expect, it } from 'vitest';
import { outputDocument } from '../translations/outputDocument';
import { info, run, standardCommands, testEditor } from '../translations/testProject.testkit';
import { inOutputLanguage, type ComparisonExport } from './comparisonExport';

describe('Revisionsvergleich in der Ausgabesprache', () => {
  it('übersetzt Werte, behält aber jede Änderung der Originaltexte', () => {
    const editor = testEditor([
      ...standardCommands,
      updateSettings({ languages: { source: 'de', targets: ['en'] } }),
    ]);
    const before = editor.getState();
    const [first, second] = [...before.pages.keys()];
    run(editor, updatePage(first ?? '', { title: 'Zuleitung' }));
    run(editor, updatePage(second ?? '', { title: 'Motorabgang' }));
    run(
      editor,
      setTranslations([
        { scope: 'all', source: 'Einspeisung', language: 'en', text: 'Supply' },
        // Gleiche Übersetzung wie vorher: Die Änderung darf trotzdem nicht verschwinden.
        { scope: 'all', source: 'Zuleitung', language: 'en', text: 'Supply' },
        { scope: 'all', source: 'Motorabgang', language: 'en', text: 'Motor feeder' },
      ]),
    );
    const after = editor.getState();
    const comparison = compareStates(before, after);
    const source = {
      before,
      after,
      comparison,
      projectInfo: info,
      output: outputDocument(after, info, 'en', 'de'),
    } as unknown as ComparisonExport;
    const translated = inOutputLanguage(source).comparison;
    expect(translated.changes).toHaveLength(comparison.changes.length);
    const values = JSON.stringify(translated.changes.map((c) => c.fields));
    expect(values).toContain('Motor feeder');
    expect(values).toContain('Zuleitung');
  });
});
