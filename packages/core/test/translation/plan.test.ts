import { describe, expect, it } from 'vitest';
import type {
  Translation,
  TranslationImportAction,
  TranslationScope,
  TranslationTable,
  TranslationTableRow,
} from '../../src/index';
import { listTextUsages, planImport, translationItemKey } from '../../src/translation/index';
import { entry, projectInfo, snapshotWithTexts, stateOf } from './fixture';

/** M10 T3-5: je Aktion ein Fall. */

const usages = listTextUsages(stateOf(snapshotWithTexts()), projectInfo);

const row = (
  source: string,
  text: string,
  exported: string | null = '',
  scope: TranslationScope = 'all',
): TranslationTableRow => ({
  scope,
  source,
  texts: text === '' ? {} : { en: text },
  exported: exported === null ? null : { en: exported },
  usageCount: 1,
  row: 2,
});

const plan = (rows: TranslationTableRow[], translations: Translation[] = [], targets = ['en']) => {
  const table: TranslationTable = { source: 'de', targets, rows };
  return planImport({ translations, languages: { source: 'de', targets: ['en'] }, usages }, table);
};

const action = (
  r: TranslationTableRow,
  translations: Translation[] = [],
): TranslationImportAction | 'unchanged' => plan([r], translations).items[0]?.action ?? 'unchanged';

describe('planImport', () => {
  const has = [entry('all', 'Q-device', { en: 'old' })];

  it('add: im Projekt fehlt die Übersetzung, auch aus einem anderen Projekt', () => {
    expect(action(row('Q-device', 'new'))).toBe('add');
    expect(action(row('Q-device', 'new', null))).toBe('add');
    expect(action(row('Q-device', 'other', 'other'))).toBe('add');
  });

  it('update: nur in der Datei geändert', () => {
    expect(plan([row('Q-device', 'new', 'old')], has).items).toEqual([
      {
        key: translationItemKey('all', 'Q-device', 'en'),
        action: 'update',
        scope: 'all',
        source: 'Q-device',
        language: 'en',
        before: 'old',
        after: 'new',
        row: 2,
      },
    ]);
  });

  it('conflict: beide verschieden geändert oder ohne Stand beim Export', () => {
    expect(action(row('Q-device', 'new', 'older'), has)).toBe('conflict');
    expect(action(row('Q-device', 'new', ''), has)).toBe('conflict');
    expect(action(row('Q-device', 'new', null), has)).toBe('conflict');
  });

  it('unverändert: gleich, nicht bearbeitet oder leer', () => {
    const result = plan(
      [row('Q-device', 'old', 'x'), row('Q-page', ''), row('Q-terminal', 'x', 'x')],
      [...has, entry('all', 'Q-terminal', { en: 'newer' })],
    );
    expect(result.items).toEqual([]);
    expect(result.unchangedCount).toBe(2);
  });

  it('unusedSource: Text kommt nicht vor, auch nicht in dieser Textart', () => {
    expect(action(row('gibt es nicht', 'x'))).toBe('unusedSource');
    expect(action(row('Q-device', 'x', '', 'page'))).toBe('unusedSource');
  });

  it('invalid: zu lang, verbotene Zeichen, doppelte Zeile', () => {
    // Gruppenschild höchstens 64 Zeichen, Betriebsmittel 500.
    expect(action(row('Q-groupMarker', 'x'.repeat(65)))).toBe('invalid');
    expect(action(row('Q-groupMarker', 'x'.repeat(64)))).toBe('add');
    expect(action(row('Q-device', 'x'.repeat(65)))).toBe('add');
    expect(action(row('Q-device', 'a\nb'))).toBe('invalid');
    expect(action(row('Q-device', 'a\u0007b'))).toBe('invalid');
    expect(action(row(projectInfo.description, 'a\nb'))).toBe('add');
    expect(action(row('Q-graphicText', 'a\nb'))).toBe('add');
    expect(plan([row('Q-device', 'a'), row('Q-device', 'b')]).items[1]?.action).toBe('invalid');
  });

  it('nennt nur neue Sprachen, die etwas mitbringen, und nie die Quellsprache', () => {
    const r: TranslationTableRow = {
      ...row('Q-device', ''),
      texts: { fr: 'appareil', de: 'x' },
    };
    const result = plan([r], [], ['de', 'fr', 'it']);
    expect(result.items.map((i) => i.language)).toEqual(['fr']);
    expect(result.newLanguages).toEqual(['fr']);
  });
});
