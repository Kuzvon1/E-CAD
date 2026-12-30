import { DefaultCrossReferenceSettings, type CrossReferenceSettings } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { draftOf, parseMaxTargets, settingsOfDraft } from './crossReferenceSettingsLogic';

describe('Einstellungsdialog Querverweise (Logik)', () => {
  it('Entwurf aus den Projekteinstellungen, fehlend → Standard', () => {
    expect(draftOf(undefined)).toEqual({
      settings: DefaultCrossReferenceSettings,
      maxTargetsText: '4',
    });
    const custom: CrossReferenceSettings = {
      ...DefaultCrossReferenceSettings,
      contactMirror: 'list',
      maxTargetsPerText: 7,
    };
    expect(draftOf(custom).maxTargetsText).toBe('7');
  });

  it('Höchstzahl: ganze Zahl 1..20', () => {
    expect(parseMaxTargets('1')).toBe(1);
    expect(parseMaxTargets(' 20 ')).toBe(20);
    for (const bad of ['0', '21', '2.5', '-1', '', 'vier', '1e1']) {
      expect(parseMaxTargets(bad), bad).toBeNull();
    }
  });

  it('Ergebnis: gültige Einstellungen bzw. null; unbekannte Modi → Standard', () => {
    const draft = draftOf({
      ...DefaultCrossReferenceSettings,
      contactMirror: 'off',
      continuations: 'off',
      potentialConnectors: 'off',
      contactMirrorConnectionNames: false,
      contactMirrorFreeContacts: true,
      showMainOnSecondary: false,
    });
    expect(settingsOfDraft({ ...draft, maxTargetsText: '3' })).toEqual({
      contactMirror: 'off',
      contactMirrorConnectionNames: false,
      contactMirrorFreeContacts: true,
      showMainOnSecondary: false,
      continuations: 'off',
      potentialConnectors: 'off',
      maxTargetsPerText: 3,
    });
    expect(settingsOfDraft({ ...draft, maxTargetsText: '30' })).toBeNull();
    const odd = {
      settings: {
        ...DefaultCrossReferenceSettings,
        contactMirror: 'grid',
        continuations: 'some',
        potentialConnectors: 'all',
      } as unknown as CrossReferenceSettings,
      maxTargetsText: '4',
    };
    expect(settingsOfDraft(odd)).toEqual(DefaultCrossReferenceSettings);
  });
});
