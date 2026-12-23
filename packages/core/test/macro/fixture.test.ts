import { describe, expect, it } from 'vitest';
import { MacroFormat, canonicalJson, validateMacroFile } from '../../src/index';
import { must } from '../helpers';
import { feederMacro } from './motorFeeder';
import fixtureText from '../fixtures/m11/macros/motorabgang.ecadmacro.json?raw';

const text = (): string => {
  const { macro } = feederMacro();
  const file = { format: MacroFormat.id, formatVersion: MacroFormat.version, macro };
  return `${JSON.stringify(JSON.parse(canonicalJson(file)), null, 2)}\n`;
};

describe('Fixture motorabgang', () => {
  it('ist eine gültige Makrodatei', () => {
    const r = must(validateMacroFile(JSON.parse(fixtureText), { unknownFields: 'reject' }));
    expect(r.file.macro.valueSets).toHaveLength(3);
  });

  it('entspricht dem, was createMacro aus der Ausgangsschaltung erzeugt', async () => {
    await expect(text()).toMatchFileSnapshot('../fixtures/m11/macros/motorabgang.ecadmacro.json');
  });

  it('meldet beim Erstellen keine Hinweise', () => {
    expect(feederMacro().notices).toEqual([]);
  });
});
