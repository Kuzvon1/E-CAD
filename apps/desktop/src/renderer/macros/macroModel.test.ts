import {
  buildMacroPreview,
  createDocumentEditor,
  createDocumentState,
  createPage,
  findMacroPageProblem,
  planMacroInsert,
  validateMacroFile,
} from '@ecad/core';
import type { DocumentState, EntityId } from '@ecad/core/contracts';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import { describe, expect, it } from 'vitest';
import {
  buildMacro,
  buildQuestions,
  cleanCategory,
  collectCandidates,
  draftContent,
  placeholderKey,
  questionKey,
  type ChosenCandidate,
} from './macroModel';
import fixture from '../../../../../packages/core/test/fixtures/m11/macros/motorabgang.ecadmacro.json';

/** Ausgangszustand: die Fixture „motorabgang“ mit ihren Vorgabewerten als Projekt. */
function source(): { state: DocumentState; ids: EntityId[] } {
  const checked = validateMacroFile(fixture, {
    unknownFields: 'reject',
  });
  if (!checked.ok) throw new Error('fixture');
  const preview = buildMacroPreview(checked.value.file.macro, {});
  if (!preview.ok) throw new Error('preview');
  const state = createDocumentState(preview.value.snapshot);
  if (!state.ok) throw new Error('state');
  return { state: state.value, ids: [...state.value.pageObjects.keys()] };
}

describe('Makro aus der Auswahl', () => {
  const { state, ids } = source();
  const draft = draftContent(state, ids);
  if (!draft.ok) throw new Error('draft');
  const candidates = collectCandidates(draft.value.macro.content);
  const find = (test: (c: (typeof candidates)[number]) => boolean) => {
    const found = candidates.find(test);
    if (found === undefined) throw new Error('candidate');
    return found;
  };

  it('bietet Texte, Querschnitte je Wert und Artikel an', () => {
    expect(candidates.filter((c) => c.kind === 'crossSection')).toHaveLength(1);
    expect(candidates.filter((c) => c.kind === 'article')).toHaveLength(1);
    expect(candidates.some((c) => c.value === 'Motorabgang 2,2 kW')).toBe(true);
  });

  it('setzt Marken für den veränderlichen Teil und bindet Querschnitte', () => {
    const chosen: ChosenCandidate[] = [
      {
        candidate: find((c) => c.value === 'Motorabgang 2,2 kW'),
        label: 'Leistung',
        part: '2,2 kW',
      },
      { candidate: find((c) => c.kind === 'crossSection'), label: 'Querschnitt', part: '' },
    ];
    const keys = buildQuestions(chosen).map(questionKey);
    const built = buildMacro(state, ids, {
      id: '0000bbbb-0000-4000-8000-000000000009',
      name: ' Abgang ',
      category: 'Antriebe / Direkt/',
      description: '',
      chosen,
      valueSets: [{ name: '4 kW', values: { [keys[0] ?? '']: '4 kW', [keys[1] ?? '']: '2500' } }],
    });
    if (!built.ok) throw new Error(JSON.stringify(built.error));
    const { macro, notices } = built.value;
    expect(notices).toEqual([]);
    expect(macro.name).toBe('Abgang');
    expect(macro.category).toBe('Antriebe/Direkt');
    expect(macro.content.objects.flatMap((o) => (o.kind === 'text' ? [o.content] : []))).toEqual([
      'Motorabgang {{leistung}}',
    ]);
    expect(macro.placeholders.map((p) => [p.key, p.defaultValue])).toEqual([
      ['leistung', '2,2 kW'],
      ['querschnitt', '1500'],
    ]);
    expect(macro.valueSets[0]?.values).toEqual({ leistung: '4 kW', querschnitt: '2500' });
    expect(findMacroPageProblem(macro, 'electrical')).toBeNull();
    expect(findMacroPageProblem(macro, 'fluid')).not.toBeNull();
    const pageId = state.pages.keys().next().value ?? '';
    const plan = planMacroInsert(state, macro, {
      targetPageId: pageId,
      position: macro.content.anchor,
      values: macro.valueSets[0]?.values ?? {},
    });
    expect(plan.ok).toBe(true);
  });

  it('fragt gleich benannte Zeilen einmal ab', () => {
    const potentials = candidates.filter((c) => c.source.type === 'potential');
    const questions = buildQuestions(
      potentials.map((candidate) => ({ candidate, label: 'Netz', part: candidate.value })),
    );
    expect(questions).toHaveLength(1);
    expect(questions[0]?.rows).toHaveLength(potentials.length);
  });

  it('behält im Projekt ohne -A1 das Kennzeichen -A1', () => {
    const macro = draft.value.macro;
    const empty = createDocumentState(buildEmptySnapshot());
    if (!empty.ok) throw new Error('state');
    const editor = createDocumentEditor(empty.value, {
      generateId: createSequentialIdGenerator('empty'),
      now: () => 0,
    });
    expect(editor.execute(createPage({ title: 'Leer', kind: 'schematic' })).ok).toBe(true);
    const target = editor.getState();
    const plan = planMacroInsert(target, macro, {
      targetPageId: target.pages.keys().next().value ?? '',
      position: macro.content.anchor,
      values: {},
    });
    if (!plan.ok) throw new Error(JSON.stringify(plan.error));
    const designations = plan.value.devices.map((d) => d.designation);
    expect(designations).toContain('-A1');
    expect(designations).not.toContain('-A2');
  });

  it('bildet gültige, eindeutige Schlüssel', () => {
    expect(placeholderKey('Querschnitt 1,5 mm²', new Set())).toBe('querschnitt15Mm');
    expect(placeholderKey('Öl', new Set(['oel']))).toBe('oel2');
    expect(placeholderKey('123', new Set())).toBe('wert');
    expect(cleanCategory(' / ')).toBe('');
  });
});
