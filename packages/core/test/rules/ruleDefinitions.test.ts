import { describe, expect, it } from 'vitest';
import { RuleCategories, RuleCodes, RuleSeverities } from '../../src/contracts/ruleCheck';
import { RuleDefinitions } from '../../src/index';

describe('RuleDefinitions', () => {
  it('ist vollständig über alle RuleCodes', () => {
    expect(RuleCodes).toHaveLength(29);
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
      article: 'article',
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
      'article.cableLengthMissing',
      'article.deviceWithoutArticle',
      'article.endPlateWithoutArticle',
      'article.unusedProjectArticle',
      'cable.colorMismatch',
      'connection.offGrid',
      'device.secondaryWithoutMain',
      'net.potentialsMerged',
      'terminal.notInStrip',
      'terminal.withoutRepresentation',
      'wire.notOrthogonal',
    ]);
  });

  it('M5/M6: Kategorien terminal/cable/article am Ende von RuleCategories, Codes am Ende von RuleCodes', () => {
    expect(RuleCategories.slice(-3)).toEqual(['terminal', 'cable', 'article']);
    expect(RuleCodes.slice(-11, -5)).toEqual([
      'terminal.notInStrip',
      'terminal.withoutRepresentation',
      'cable.coreUsedTwice',
      'cable.coreConflict',
      'cable.crossSectionMismatch',
      'cable.colorMismatch',
    ]);
    expect(RuleCodes.slice(-5)).toEqual([
      'article.deviceWithoutArticle',
      'article.accessoryMissing',
      'article.cableLengthMissing',
      'article.endPlateWithoutArticle',
      'article.unusedProjectArticle',
    ]);
  });

  it('alle aktiv außer wire.notOrthogonal und connection.offGrid', () => {
    const off = RuleCodes.filter((c) => !RuleDefinitions[c].enabledByDefault);
    expect(off.sort()).toEqual(['connection.offGrid', 'wire.notOrthogonal']);
  });
});
