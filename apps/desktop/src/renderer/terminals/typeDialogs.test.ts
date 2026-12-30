import { describe, expect, it } from 'vitest';
import type { TerminalType } from '@ecad/core/contracts';
import { functionPatch, levelCountPatch } from './TypeDialogs';

const type = (over: Partial<TerminalType> = {}): TerminalType => ({
  id: 't',
  name: 'Etagenklemme',
  description: '',
  functionKind: 'terminalN',
  levelCount: 2,
  ratedCrossSection: null,
  width: null,
  color: null,
  requiresEndPlate: false,
  ...over,
});
const levels = type({ levelFunctions: ['terminalPE', 'terminal'] });

describe('Funktion je Ebene im Klemmentypfenster', () => {
  it('Einschalten beginnt mit der Funktion des Typs', () => {
    expect(functionPatch(type(), 'perLevel')).toEqual({
      levelFunctions: ['terminalN', 'terminalN'],
    });
    expect(functionPatch(levels, 'perLevel')).toEqual({});
  });

  it('eine Funktion für alle Ebenen nimmt die Angabe je Ebene zurück', () => {
    const patch = functionPatch(levels, 'terminal');
    expect(patch.functionKind).toBe('terminal');
    expect('levelFunctions' in patch && patch.levelFunctions === undefined).toBe(true);
  });

  it('bei einer Ebene bleibt deren Funktion als Funktion des Typs', () => {
    expect(levelCountPatch(levels, 1)).toMatchObject({ levelCount: 1, functionKind: 'terminalPE' });
    expect(levelCountPatch(levels, 3)).toEqual({ levelCount: 3 });
    expect(levelCountPatch(type(), 1)).toEqual({ levelCount: 1 });
  });
});
