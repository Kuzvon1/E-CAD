import { describe, expect, it } from 'vitest';
import { safeFileName, safeSuggestedPath } from './fileNames';

describe('safeFileName', () => {
  it.each([
    ['CON', '_CON'],
    ['nul', '_nul'],
    ['COM1', '_COM1'],
    ['lpt9.ecad', '_lpt9.ecad'],
    ['AUX .x', '_AUX .x'],
    ['Anlage.', 'Anlage'],
    ['Anlage . . ', 'Anlage'],
    ['...', 'project'],
    ['', 'project'],
    ['a<b>:c/d', 'a_b__c_d'],
    ['CONTROL', 'CONTROL'],
    ['Anlage 1', 'Anlage 1'],
  ])('%j wird %j', (raw, expected) => {
    expect(safeFileName(raw, 'project')).toBe(expected);
  });

  it('bereinigt nur den Namen eines Vorschlags, nicht das Verzeichnis', () => {
    expect(safeSuggestedPath('NUL.pdf')).toBe('_NUL.pdf');
    expect(safeSuggestedPath('C:\\con.\\a b.pdf.')).toBe('C:\\con.\\a b.pdf');
    expect(safeSuggestedPath('plan.ecadreport.json')).toBe('plan.ecadreport.json');
  });
});
