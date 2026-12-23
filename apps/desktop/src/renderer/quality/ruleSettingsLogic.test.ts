import { DefaultRuleCheckSettings } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { today } from '../ruleCheck/RuleCheckArea';
import {
  checkDraft,
  effectiveSetting,
  newCondition,
  newDraft,
  normalizeCondition,
  parseTextHeight,
  withRuleSetting,
} from './ruleSettingsLogic';

describe('Regelprüfung einrichten: Logik (M10 T8)', () => {
  it('speichert nur Abweichungen vom Standard und räumt leere Einträge weg', () => {
    let settings = withRuleSetting(DefaultRuleCheckSettings, 'connection.open', {
      enabled: false,
    });
    settings = withRuleSetting(settings, 'connection.open', { severity: 'error' });
    expect(settings.rules).toEqual({ 'connection.open': { enabled: false, severity: 'error' } });
    expect(effectiveSetting(settings, 'connection.open')).toEqual({
      enabled: false,
      severity: 'error',
      changed: true,
    });
    settings = withRuleSetting(settings, 'connection.open', { enabled: true });
    settings = withRuleSetting(settings, 'connection.open', { severity: 'warning' });
    expect(settings.rules).toEqual({});
    const off = withRuleSetting(settings, 'wire.openEnd', { enabled: false });
    expect(withRuleSetting(off, 'wire.openEnd', null).rules).toEqual({});
  });

  it('liest die Mindesttexthöhe mit Komma oder Punkt und hält die Grenzen ein', () => {
    expect(parseTextHeight('2,5')).toBe(250);
    expect(parseTextHeight(' 1.8 ')).toBe(180);
    expect(parseTextHeight('0,4')).toBeNull();
    expect(parseTextHeight('25')).toBeNull();
    expect(parseTextHeight('zwei')).toBeNull();
  });

  it('prüft den Entwurf einer eigenen Regel und nimmt Zahlen mit Komma', () => {
    const draft = {
      ...newDraft('wire'),
      name: 'Querschnitt',
      message: 'Zu dünn: {designation}',
      conditions: [
        { ...newCondition('wire', 'crossSection'), operator: 'lessThan' as const, value: '1,5' },
      ],
    };
    const checked = checkDraft(draft);
    expect('rule' in checked && checked.rule.conditions[0]?.value).toBe('1.5');
    expect(checkDraft({ ...draft, name: ' ' })).toEqual({ reason: 'name' });
    expect(checkDraft({ ...draft, message: '{nix}' })).toEqual({ reason: 'placeholder' });
  });

  it('passt Vergleich, Wert und Eigenschaftsname an das Feld an', () => {
    expect(
      normalizeCondition('wire', {
        field: 'hasCableCore',
        propertyKey: 'x',
        operator: 'equals',
        value: '1',
      }),
    ).toEqual({ field: 'hasCableCore', propertyKey: '', operator: 'isTrue', value: '' });
  });

  it('nennt den Kalendertag des Rechners', () => {
    expect(today(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});
