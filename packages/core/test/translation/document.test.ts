import { describe, expect, it } from 'vitest';
import {
  TranslationLimits,
  canonicalJson,
  collectTranslationRows,
  createDocumentEditor,
  createTranslationImportCommand,
  listTextUsages,
  localizeDocument,
  planTranslationImport,
  toDocumentSnapshot,
  type DocumentState,
  type TemplateGraphic,
  type TranslationTable,
  type TranslationTableRow,
} from '../../src/index';
import {
  buildGoldenCabinetDocument,
  createSequentialIdGenerator,
} from '../../src/test-support/index';
import { must } from '../helpers';
import { entry, projectInfo, snapshotWithTexts, stateOf } from './fixture';

/** M10 T3 Schritt b: Wörterbuch am Dokumentmodell. */

const normalized = (s: DocumentState): string => canonicalJson(toDocumentSnapshot(s, '', 0));
const editorOf = (state: DocumentState) =>
  createDocumentEditor(state, { generateId: createSequentialIdGenerator('translation') });

const row = (
  source: string,
  texts: Record<string, string>,
  exported: Record<string, string> | null = null,
): TranslationTableRow => ({
  scope: 'all',
  source,
  texts,
  exported,
  usageCount: 1,
  row: 2,
});
const tableOf = (targets: string[], rows: TranslationTableRow[]): TranslationTable => ({
  source: 'de',
  targets,
  rows,
});

/** Texte aller Vorlagengrafiken eines Zustands. */
const templateGraphics = (state: DocumentState) =>
  [...state.titleBlockTemplates.values()]
    .flatMap((t) => t.definition.titleBlock.graphics)
    .filter((g): g is Extract<TemplateGraphic, { kind: 'text' }> => g.kind === 'text');

describe('mitgelieferte Vorlagentexte', () => {
  const base = buildGoldenCabinetDocument();
  const stateWith = (targets: string[]) =>
    stateOf({ ...base, settings: { ...base.settings, languages: { source: 'de', targets } } });
  const builtin = (s: DocumentState) =>
    listTextUsages(s).filter((u) => u.kind === 'templateText' && u.translatedIn !== undefined);

  it('erscheinen nur, wenn eine Zielsprache sie nicht kennt', () => {
    expect(builtin(stateWith(['en']))).toEqual([]);
    const found = builtin(stateWith(['en', 'fr']));
    expect(found.map((u) => u.source)).toContain('Datum');
    expect(found.map((u) => u.source)).not.toContain('/');
  });

  it('behalten ohne Eintrag ihren Schlüssel und verlieren ihn mit Eintrag', () => {
    const state = stateWith(['fr']);
    const before = normalized(state);
    const table = tableOf(['fr'], [row('Datum', { fr: 'Date' }), row('Firma', { fr: 'Firma' })]);
    const editor = editorOf(state);
    must(editor.execute(createTranslationImportCommand(table, { acceptKeys: [] })));
    const view = localizeDocument(editor.getState(), projectInfo, 'fr').state;
    const graphics = templateGraphics(view);
    expect(graphics.find((g) => g.content === 'Date')?.labelKey).toBeNull();
    // Auch eine gleichlautende Übersetzung wird nicht vom Schlüssel überschrieben.
    expect(graphics.find((g) => g.content === 'Firma')?.labelKey).toBeNull();
    expect(graphics.find((g) => g.content === 'Kunde')?.labelKey).not.toBeNull();
    // Die gespeicherte Vorlage und die Platzhalterfelder ändern sich nie.
    expect(editor.getState().titleBlockTemplates).toBe(state.titleBlockTemplates);
    for (const [id, template] of view.titleBlockTemplates) {
      expect(template.definition.titleBlock.fields).toEqual(
        state.titleBlockTemplates.get(id)?.definition.titleBlock.fields,
      );
    }
    expect(normalized(state)).toBe(before);
    expect(localizeDocument(state, projectInfo, 'en').missingCount).toBeLessThan(
      localizeDocument(state, projectInfo, 'fr').missingCount,
    );
  });
});

describe('localizeDocument und collectTranslationRows', () => {
  const base = snapshotWithTexts();
  const state = stateOf({
    ...base,
    translations: [entry('all', 'Q-plcModule', { en: 'E-plcModule' })],
    settings: { ...base.settings, languages: { source: 'de', targets: ['en'] } },
  });

  it('nutzt das Wörterbuch des Zustands und speichert je Zustand und Sprache', () => {
    const view = localizeDocument(state, projectInfo, 'en');
    expect(localizeDocument(state, projectInfo, 'en')).toBe(view);
    expect(localizeDocument(state, { ...projectInfo }, 'en')).not.toBe(view);
    expect(localizeDocument(state, projectInfo, 'de').state).toBe(state);
    const module = [...state.plcModules.values()].find((m) => m.typeLabel !== '');
    if (module === undefined) throw new Error('module');
    expect(view.state.getPlcModuleByDevice(module.deviceId)?.typeLabel).toBe('E-plcModule');
  });

  it('führt Wörterbuch und Vorkommen zusammen', () => {
    const rows = collectTranslationRows(state, projectInfo);
    expect(rows.find((r) => r.source === 'Q-plcModule')).toMatchObject({
      texts: { en: 'E-plcModule' },
      usageCount: 1,
    });
    expect(rows.find((r) => r.source === 'Q-page')?.usageCount).toBe(2);
  });
});

describe('createTranslationImportCommand', () => {
  const start = stateOf(snapshotWithTexts());
  const table = tableOf(
    ['en', 'fr'],
    [
      row('Q-device', { en: 'device', fr: 'appareil' }),
      row(projectInfo.name, { en: 'project' }),
      row('gibt es nicht', { en: 'x' }),
    ],
  );

  it('ist ein Undo-Schritt, legt Sprachen an und übernimmt Projekttexte nur mit projectInfo', () => {
    expect(planTranslationImport(start, table).items.map((i) => i.action)).toEqual([
      'add',
      'add',
      'unusedSource',
      'unusedSource',
    ]);
    expect(planTranslationImport(start, table, projectInfo).items.map((i) => i.action)).toEqual([
      'add',
      'add',
      'add',
      'unusedSource',
    ]);
    const editor = editorOf(start);
    must(editor.execute(createTranslationImportCommand(table, { acceptKeys: [], projectInfo })));
    const after = editor.getState();
    expect(after.settings.languages.targets).toEqual(['en', 'fr']);
    expect([...after.translations.values()].map((t) => [t.source, t.texts])).toEqual([
      ['Q-device', { en: 'device', fr: 'appareil' }],
      [projectInfo.name, { en: 'project' }],
    ]);
    must(editor.undo());
    expect(normalized(editor.getState())).toBe(normalized(start));
    expect(editor.canUndo()).toBe(false);
  });

  it('überschreibt Konflikte nur gewählt und ändert den vorhandenen Eintrag', () => {
    const base = snapshotWithTexts();
    const own = entry('all', 'Q-device', { en: 'old', it: 'vecchio' });
    const state = stateOf({ ...base, translations: [own] });
    const file = tableOf(['en'], [row('Q-device', { en: 'new' }, { en: 'older' })]);
    const editor = editorOf(state);
    must(editor.execute(createTranslationImportCommand(file, { acceptKeys: [] })));
    expect(editor.canUndo()).toBe(false);
    const key = planTranslationImport(state, file).items[0]?.key ?? '';
    must(editor.execute(createTranslationImportCommand(file, { acceptKeys: [key] })));
    expect(editor.getState().translations.get(own.id)?.texts).toEqual({
      en: 'new',
      it: 'vecchio',
    });
  });

  it('lehnt zu viele Zielsprachen ab', () => {
    const languages = Array.from(
      { length: TranslationLimits.maxTargets + 1 },
      (_, i) => `a${String.fromCharCode(97 + i)}`,
    );
    const file = tableOf(languages, [
      row('Q-device', Object.fromEntries(languages.map((l) => [l, 'x']))),
    ]);
    const result = editorOf(start).execute(
      createTranslationImportCommand(file, { acceptKeys: [] }),
    );
    expect(result.ok).toBe(false);
  });
});
