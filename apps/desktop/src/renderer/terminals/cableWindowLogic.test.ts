import { createDocumentState } from '@ecad/core';
import { buildGoldenTerminalCable } from '@ecad/core/test-support';
import type { CableCore } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import {
  cableTypeChoices,
  newCore,
  nextCoreDesignation,
  presetOf,
  stepCores,
} from './cableWindowLogic';

const core = (designation: string, role: CableCore['role'] = 'conductor'): CableCore => ({
  id: designation,
  cableId: 'c',
  sortIndex: 0,
  designation,
  color: null,
  crossSection: 1500,
  role,
});

describe('cableWindowLogic', () => {
  it('Typauswahl: Projekttypen zuerst, dann nur fehlende Vorlagen', () => {
    const created = createDocumentState(buildGoldenTerminalCable().snapshot);
    if (!created.ok) throw new Error(created.error.code);
    const choices = cableTypeChoices(created.value);
    const projectNames = [...created.value.cableTypes.values()].map((t) => t.name);
    const own = choices.filter((c) => !c.preset).map((c) => c.label);
    expect(own.sort()).toEqual([...projectNames].sort());
    const presets = choices.filter((c) => c.preset);
    expect(presets.some((p) => projectNames.includes(p.label))).toBe(false);
    expect(presetOf('preset:Anschlussleitung 3G1,5')?.cores.map((c) => c.designation)).toEqual([
      'BN',
      'BU',
      'GNYE',
    ]);
    expect(presetOf('type:x')).toBeUndefined();
  });

  it('nächste Ader: höchste Zahl + 1, sonst Anzahl + 1; Querschnitt der letzten Leiterader', () => {
    expect(nextCoreDesignation([core('1'), core('3'), core('GNYE')])).toBe('4');
    expect(nextCoreDesignation([core('BN'), core('BU')])).toBe('3');
    expect(newCore([core('1'), core('GNYE', 'protectiveEarth')])).toEqual({
      designation: '2',
      color: null,
      crossSection: 1500,
      role: 'conductor',
    });
  });

  it('Adern um eine Zeile verschieben', () => {
    const order = ['a', 'b', 'c'];
    expect(stepCores(order, ['b'], -1)).toEqual({ coreIds: ['b'], beforeCoreId: 'a' });
    expect(stepCores(order, ['a'], 1)).toEqual({ coreIds: ['a'], beforeCoreId: 'c' });
    expect(stepCores(order, ['b'], 1)).toEqual({ coreIds: ['b'], beforeCoreId: null });
    expect(stepCores(order, ['a'], -1)).toBeNull();
    expect(stepCores(order, ['c'], 1)).toBeNull();
  });
});
