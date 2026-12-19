import { describe, expect, it } from 'vitest';
import { FunctionDefinitions, FunctionKinds, resolveContactKind } from '../../src/index';

describe('resolveContactKind', () => {
  it('nutzt ohne Feld den Standard der Funktionstabelle', () => {
    expect(resolveContactKind({ functionKind: 'proximitySensor' })).toBe('NO');
    expect(resolveContactKind({ functionKind: 'coil' })).toBeNull();
  });
  it('Feld der Definition überschreibt die Tabelle', () => {
    expect(resolveContactKind({ functionKind: 'proximitySensor', contactKind: 'NC' })).toBe('NC');
    expect(resolveContactKind({ functionKind: 'coil', contactKind: 'CO' })).toBe('CO');
  });
});

describe('Zweibuchstabencodes', () => {
  it('BE ist nicht doppelt vergeben, Stromwandler hat T-Code', () => {
    expect(FunctionDefinitions.currentTransformer.letterCodes.twoLetter).toMatch(/^T/);
    expect(FunctionDefinitions.photoelectricSensor.letterCodes.twoLetter).toBe('BE');
  });
  it('Codes werden nur in bewusst gewählten Gruppen geteilt', () => {
    const groups = new Map<string, string[]>();
    for (const k of FunctionKinds) {
      const d = FunctionDefinitions[k];
      if (!d.requiresDevice) continue;
      const list = groups.get(d.letterCodes.twoLetter) ?? [];
      list.push(k);
      groups.set(d.letterCodes.twoLetter, list);
    }
    // Gewollt: gleiche Funktion in Varianten (Spulenarten, Kontaktarten, Tasterarten, Phasenzahl ...)
    // bzw. dokumentierte Vorschlags-Überschneidungen (siehe Kopf von functionDefinitions.ts).
    const shared = Object.fromEntries(
      [...groups].filter(([, v]) => v.length > 1).map(([c, v]) => [c, v.sort()]),
    );
    expect(Object.keys(shared).sort()).toMatchSnapshot();
    for (const code of ['BE', 'TD', 'VB']) expect(groups.get(code)?.length).toBe(1);
  });
});
