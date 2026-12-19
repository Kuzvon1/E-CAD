import { describe, expect, it } from 'vitest';
import { isMixed, parseInputText, toDisplayText } from './propertyValues';

describe('propertyValues', () => {
  it('zeigt Längen in mm und Winkel in Grad (Dezimalkomma in Deutsch)', () => {
    expect(toDisplayText('length', 400, 'de')).toBe('4');
    expect(toDisplayText('length', 125, 'de')).toBe('1,25');
    expect(toDisplayText('length', 125, 'en')).toBe('1.25');
    expect(toDisplayText('angle', 90_000, 'de')).toBe('90');
    expect(toDisplayText('integer', 3, 'de')).toBe('3');
    expect(toDisplayText('text', 'abc', 'de')).toBe('abc');
    expect(toDisplayText('length', null, 'de')).toBe('');
  });

  it('liest Eingaben zurück ins Modell (mm → 1/100 mm, ° → 1/1000°)', () => {
    expect(parseInputText('length', '1,25')).toBe(125);
    expect(parseInputText('length', '4')).toBe(400);
    expect(parseInputText('angle', '90')).toBe(90_000);
    expect(parseInputText('integer', '7.4')).toBe(7);
    expect(parseInputText('length', '')).toBeNull();
    expect(parseInputText('length', 'abc')).toBeUndefined();
    expect(parseInputText('text', ' x ')).toBe(' x ');
  });

  it('erkennt gemischte Werte', () => {
    expect(isMixed({ mixed: true })).toBe(true);
    expect(isMixed('a')).toBe(false);
    expect(isMixed(null)).toBe(false);
  });
});
