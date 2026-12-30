import { describe, expect, it } from 'vitest';
import {
  MacroFormat,
  canonicalJson,
  createDocumentState,
  toDocumentSnapshot,
  validateMacroFile,
  type Macro,
} from '../../src/index';
import { buildMacroPreview } from '../../src/macro/preview';
import { sampleFunctions } from '../../src/test-support/index';
import { def, must } from '../helpers';
import { builtinLibrary } from '../../../symbols/src/index';
import { feederMacro } from './motorFeeder';
import fixtureText from '../fixtures/m11/macros/motorabgang.ecadmacro.json?raw';

/** Dateitext wie von `serializeMacro` (desktop), Stand frei wählbar. */
const text = (macro: Macro, formatVersion: number): string => {
  const file = { format: MacroFormat.id, formatVersion, macro };
  return `${JSON.stringify(JSON.parse(canonicalJson(file)), null, 2)}\n`;
};
const read = (value: string) =>
  must(validateMacroFile(JSON.parse(value), { unknownFields: 'reject' })).file;

/** Eingefroren in Version 1 (M11); wird nie neu geschrieben. */
describe('Fixture motorabgang', () => {
  it('ist eine gültige Makrodatei', () => {
    expect(read(fixtureText).macro.valueSets).toHaveLength(3);
  });

  it('entspricht dem, was createMacro aus der Ausgangsschaltung erzeugt', () => {
    // Die Fixture nennt den Stand der Bibliothek von damals (1.2.0); alles andere muss gleich sein. M14 hat nur ein
    // Schaltzeichen ergänzt (1.3.0), kein vorhandenes geändert.
    const built = text(feederMacro().macro, 1);
    const current = `"libraryVersion": "${builtinLibrary.version}"`;
    expect(built).toContain(current);
    expect(built.replaceAll(current, '"libraryVersion": "1.2.0"')).toBe(fixtureText);
  });

  it('meldet beim Erstellen keine Hinweise', () => {
    expect(feederMacro().notices).toEqual([]);
  });
});

describe('Makro Version 2 (M14, ADR 0090)', () => {
  it('Version 1 lesen, als 2 schreiben, gleicher Inhalt; die Eingabe bleibt unverändert', () => {
    const raw = JSON.parse(fixtureText) as { formatVersion: number; macro: unknown };
    const { file } = must(validateMacroFile(raw, { unknownFields: 'reject' }));
    expect(raw).toEqual(JSON.parse(fixtureText));
    expect(file.formatVersion).toBe(MacroFormat.versionWithoutImages);
    expect(file.macro).toEqual(raw.macro);
    const written = text(file.macro, MacroFormat.versionWithoutImages);
    expect(written).toBe(
      fixtureText.replace('"formatVersion": 1,\n  "macro"', '"formatVersion": 2,\n  "macro"'),
    );
    expect(read(written)).toEqual(file);
  });

  it.each([
    [0, 'macroInvalid'],
    [1.5, 'macroInvalid'],
    ['1', 'macroInvalid'],
    [undefined, 'macroInvalid'],
    [4, 'macroTooNew'],
  ])('Version %s → %s', (formatVersion, reason) => {
    for (const unknownFields of ['reject', 'strip'] as const) {
      const r = validateMacroFile(
        { ...(JSON.parse(fixtureText) as object), formatVersion },
        { unknownFields },
      );
      expect(r.ok ? 'ok' : r.error.params?.['reason']).toBe(reason);
    }
  });

  it.each(['reject', 'strip'] as const)('Funktionen bleiben erhalten (%s)', (unknownFields) => {
    const { macro } = read(fixtureText);
    const articles = def(macro.content.articles);
    expect(articles.length).toBeGreaterThan(2);
    const forms = [sampleFunctions, [], undefined];
    const changed: Macro = {
      ...macro,
      content: {
        ...macro.content,
        articles: articles.map((a, i) => {
          const functions = forms[i % 3];
          return functions === undefined ? a : { ...a, functions };
        }),
      },
    };
    const r = must(validateMacroFile(JSON.parse(text(changed, 2)), { unknownFields }));
    expect(r.strippedFields).toEqual([]);
    const back = def(r.file.macro.content.articles);
    back.forEach((a, i) => {
      expect(a.functions).toEqual(forms[i % 3]);
      expect('functions' in a).toBe(forms[i % 3] !== undefined);
    });
    const preview = must(buildMacroPreview(r.file.macro, {}));
    const state = must(createDocumentState(preview.snapshot));
    expect(toDocumentSnapshot(state, '', 0).articles.filter((a) => 'functions' in a).length).toBe(
      back.filter((a) => 'functions' in a).length,
    );
  });
});
