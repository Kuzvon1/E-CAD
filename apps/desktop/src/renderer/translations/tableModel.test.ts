import { createPage, setTranslations, updateSettings } from '@ecad/core';
import { describe, expect, it } from 'vitest';
import {
  addTarget,
  languageLabel,
  normalizeLanguageCode,
  removeTarget,
  setSource,
} from './languages';
import { resolveTranslationJump } from './navigation';
import {
  buildTableModel,
  exportTable,
  filterRows,
  oldTranslationFor,
  rowKey,
  visibleRange,
} from './tableModel';
import { info, manyTitles, run, standardCommands, testEditor } from './testProject.testkit';

const languages = updateSettings({ languages: { source: 'de', targets: ['en', 'fr'] } });

describe('Zeilen der Übersetzungstabelle', () => {
  it('jeder Text einmal, fehlende und unbenutzte', () => {
    const editor = testEditor([...standardCommands, languages]);
    run(
      editor,
      setTranslations([
        { scope: 'all', source: 'Motorschutz', language: 'en', text: 'Motor protection' },
        { scope: 'all', source: 'Alt', language: 'en', text: 'Old' },
      ]),
    );
    const model = buildTableModel(editor.getState(), info);
    const row = model.byKey.get(rowKey('all', 'Motorschutz'));
    expect(row?.row.usageCount).toBe(2);
    expect([...(row?.missing ?? [])]).toEqual(['fr']);
    expect(model.unusedCount).toBe(1);
    expect(model.missingCounts.get('en')).toBe(2);
    // Französisch kennt auch die mitgelieferten Schriftfeldtexte nicht.
    expect(model.missingCounts.get('fr')).toBe(11);

    expect(filterRows(model, 'unused', '', null)).toEqual([rowKey('all', 'Alt')]);
    expect(filterRows(model, 'missing', '', 'en')).not.toContain(rowKey('all', 'Motorschutz'));
    expect(filterRows(model, 'missing', '', null)).toContain(rowKey('all', 'Motorschutz'));
    // Auch in der Übersetzung wird gesucht.
    expect(filterRows(model, 'all', 'PROTECT', null)).toEqual([rowKey('all', 'Motorschutz')]);
  });

  it('eine Ausnahme je Textart erbt die übrigen Sprachen von „Alle“', () => {
    const editor = testEditor([...standardCommands, languages]);
    run(
      editor,
      setTranslations([
        { scope: 'all', source: 'Motorschutz', language: 'en', text: 'Motor protection' },
        { scope: 'page', source: 'Motorschutz', language: 'fr', text: 'Protection' },
      ]),
    );
    const model = buildTableModel(editor.getState(), info);
    const own = model.byKey.get(rowKey('page', 'Motorschutz'));
    expect(own?.inherited).toEqual({ en: 'Motor protection' });
    expect(own?.missing.size).toBe(0);
    expect(own?.row.usageCount).toBe(1);
    expect([...(model.byKey.get(rowKey('all', 'Motorschutz'))?.missing ?? [])]).toEqual(['fr']);
  });

  it('bietet nach geändertem Quelltext die alte Übersetzung an', () => {
    const editor = testEditor([createPage({ title: 'Motorschutz Pumpe 2' }), languages]);
    run(
      editor,
      setTranslations([
        { scope: 'all', source: 'Motorschutz Pumpe 1', language: 'en', text: 'Pump 1' },
        { scope: 'all', source: 'Beleuchtung', language: 'en', text: 'Light' },
      ]),
    );
    const model = buildTableModel(editor.getState(), undefined);
    const entry = model.byKey.get(rowKey('all', 'Motorschutz Pumpe 2'));
    if (entry === undefined) throw new Error('row missing');
    expect(oldTranslationFor(model, entry)?.row.source).toBe('Motorschutz Pumpe 1');
  });

  it('Austauschtabelle: nur Zielsprachen, unbenutzte nur auf Wunsch', () => {
    const editor = testEditor([...standardCommands, languages]);
    run(
      editor,
      setTranslations([
        { scope: 'all', source: 'Alt', language: 'en', text: 'Old' },
        { scope: 'all', source: 'Einspeisung', language: 'es', text: 'x' },
      ]),
    );
    const model = buildTableModel(editor.getState(), undefined);
    const table = exportTable(model, 'de', false);
    expect(table.targets).toEqual(['en', 'fr']);
    const sources = table.rows.map((r) => r.source);
    expect(sources).toEqual(expect.arrayContaining(['Datum', 'Einspeisung', 'Motorschutz']));
    expect(sources).not.toContain('Alt');
    // Spanisch ist keine Zielsprache.
    expect(table.rows.find((r) => r.source === 'Einspeisung')?.texts).toEqual({});
    expect(exportTable(model, 'de', true).rows.map((r) => r.source)).toContain('Alt');
  });

  it('zeichnet nur den sichtbaren Ausschnitt', () => {
    expect(visibleRange(0, 520, 52, 10_000)).toEqual({ start: 0, end: 16 });
    expect(visibleRange(52_000, 520, 52, 10_000)).toEqual({ start: 994, end: 1016 });
    expect(visibleRange(999_999, 520, 52, 20).end).toBe(20);
    expect(visibleRange(0, 520, 52, 0)).toEqual({ start: 0, end: 0 });
  });

  it('bleibt bei 20 000 Texten schnell genug zum Suchen', () => {
    const state = manyTitles(20_000);
    const model = buildTableModel(state, undefined);
    expect(model.rows).toHaveLength(20_000);
    const started = performance.now();
    expect(filterRows(model, 'all', 'titel 019999', null)).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(100);
  });
});

describe('Sprung zur Fundstelle', () => {
  it('Seite direkt, Betriebsmittel ohne Darstellung nirgends', () => {
    const state = testEditor(standardCommands).getState();
    const model = buildTableModel(state, undefined);
    const uses = model.byKey.get(rowKey('all', 'Motorschutz'))?.usages ?? [];
    expect(uses.map((u) => resolveTranslationJump(state, u.kind, u.id)?.type ?? null)).toEqual([
      null,
      'page',
    ]);
  });
});

describe('Sprachen des Projekts', () => {
  const settings = { source: 'de', targets: ['en'] } as const;

  it('hinzufügen, entfernen, Quellsprache wechseln', () => {
    expect(addTarget(settings, 'fr')?.targets).toEqual(['en', 'fr']);
    expect(addTarget(settings, 'de')).toBeNull();
    expect(addTarget(settings, 'en')).toBeNull();
    expect(removeTarget(settings, 'en').targets).toEqual([]);
    expect(setSource(settings, 'en')).toEqual({ source: 'en', targets: [] });
  });

  it('Kürzel und Namen', () => {
    expect(normalizeLanguageCode(' PT_br ')).toBe('pt-BR');
    expect(normalizeLanguageCode('VI')).toBe('vi');
    expect(normalizeLanguageCode('english')).toBeNull();
    expect(normalizeLanguageCode('de-')).toBeNull();
    expect(languageLabel('en', 'de')).toBe('Englisch (en)');
  });
});
