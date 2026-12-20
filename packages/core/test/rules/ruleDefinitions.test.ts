import { describe, expect, it } from 'vitest';
import { RuleCategories, RuleCodes, RuleSeverities } from '../../src/contracts/ruleCheck';
import { RuleDefinitions } from '../../src/index';

describe('RuleDefinitions', () => {
  it('ist vollständig über alle RuleCodes', () => {
    expect(RuleCodes).toHaveLength(24);
    expect(Object.keys(RuleDefinitions).sort()).toEqual([...RuleCodes].sort());
    for (const code of RuleCodes) {
      const d = RuleDefinitions[code];
      expect(d.code).toBe(code);
      expect(RuleCategories).toContain(d.category);
      expect(RuleSeverities).toContain(d.defaultSeverity);
    }
  });

  it('Kategorie passt zum Code-Präfix', () => {
    const byPrefix: Record<string, string> = {
      connection: 'connection',
      wire: 'wire',
      junction: 'wire',
      wireNumber: 'wire',
      net: 'net',
      continuation: 'net',
      potential: 'net',
      device: 'device',
      terminal: 'terminal',
      cable: 'cable',
    };
    for (const code of RuleCodes) {
      expect(RuleDefinitions[code].category, code).toBe(byPrefix[code.split('.')[0] ?? '']);
    }
  });

  it('Standard-Schwere wie im Contract-Kommentar', () => {
    const errors = RuleCodes.filter((c) => RuleDefinitions[c].defaultSeverity === 'error');
    const infos = RuleCodes.filter((c) => RuleDefinitions[c].defaultSeverity === 'info');
    expect(errors.sort()).toEqual(['net.shortCircuit', 'wire.openEnd']);
    expect(infos.sort()).toEqual([
      'cable.colorMismatch',
      'connection.offGrid',
      'device.secondaryWithoutMain',
      'net.potentialsMerged',
      'terminal.notInStrip',
      'terminal.withoutRepresentation',
      'wire.notOrthogonal',
    ]);
  });

  it('M5: Kategorien terminal/cable am Ende von RuleCategories, sechs Codes am Ende von RuleCodes', () => {
    expect(RuleCategories.slice(-2)).toEqual(['terminal', 'cable']);
    expect(RuleCodes.slice(-6)).toEqual([
      'terminal.notInStrip',
      'terminal.withoutRepresentation',
      'cable.coreUsedTwice',
      'cable.coreConflict',
      'cable.crossSectionMismatch',
      'cable.colorMismatch',
    ]);
  });

  it('alle aktiv außer wire.notOrthogonal und connection.offGrid', () => {
    const off = RuleCodes.filter((c) => !RuleDefinitions[c].enabledByDefault);
    expect(off.sort()).toEqual(['connection.offGrid', 'wire.notOrthogonal']);
  });
});
