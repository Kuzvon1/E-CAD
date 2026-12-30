import { updateMacroDetails, validateMacroFile } from '@ecad/core';
import type { Macro } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import fixture from '../../../../../packages/core/test/fixtures/m11/macros/motorabgang.ecadmacro.json';
import { detailsForm, detailsPatch, type DetailsForm } from './detailsModel';

function motorFeeder(): Macro {
  const checked = validateMacroFile(fixture, { unknownFields: 'reject' });
  if (!checked.ok) throw new Error('fixture');
  return checked.value.file.macro;
}

describe('Angaben ändern', () => {
  const macro = motorFeeder();
  const form = detailsForm(macro, 'de');
  const patchOf = (next: DetailsForm) => {
    const built = detailsPatch(macro, next);
    if ('problem' in built) throw new Error(built.problem.key);
    return built.patch;
  };

  it('ergibt ohne Änderung dasselbe Makro', () => {
    const next = updateMacroDetails(macro, patchOf(form));
    expect(next.ok && next.value).toEqual(macro);
  });

  it('übernimmt Name, Ordner, Stichwörter und Querschnitte in mm²', () => {
    const section = macro.placeholders.find((p) => p.kind === 'crossSection');
    if (section === undefined) throw new Error('crossSection');
    const patch = patchOf({
      ...form,
      name: ' Abgang ',
      category: 'A / B/',
      keywords: 'Motor, , Motor, Abgang',
      valueSets: [{ name: ' groß ', values: { [section.key]: '2,5' } }],
    });
    expect(patch).toMatchObject({
      name: 'Abgang',
      category: 'A/B',
      keywords: ['Motor', 'Abgang'],
      valueSets: [{ name: 'groß', values: { [section.key]: '2500' } }],
    });
    expect(updateMacroDetails(macro, patch).ok).toBe(true);
  });

  it('sagt, was fehlt', () => {
    const problem = (next: DetailsForm) => {
      const built = detailsPatch(macro, next);
      return 'problem' in built ? built.problem.key : null;
    };
    expect(problem({ ...form, name: ' ' })).toBe('macros.create.nameMissing');
    expect(problem({ ...form, keywords: 'x'.repeat(41) })).toBe('macros.details.keywordTooLong');
    const set = { name: 'a', values: {} };
    expect(problem({ ...form, valueSets: [set, set] })).toBe('macros.details.duplicateSet');
  });
});
