import { describe, expect, it } from 'vitest';
import { ArticleFunctionRuleCodes } from '../../src/contracts/articleFunctionAids';
import { CabinetMaterialRuleCodes } from '../../src/contracts/cabinetMaterial';
import { CabinetRuleCodes } from '../../src/contracts/cabinetModel';
import { PlcRuleCodes } from '../../src/contracts/plcModel';
import { QualityRuleCategories, QualityRuleCodes } from '../../src/contracts/ruleConfig';
import { RuleCategories, RuleCodes, RuleSeverities } from '../../src/contracts/ruleCheck';
import { RuleDefinitions } from '../../src/index';

describe('RuleDefinitions', () => {
  it('ist vollständig über alle RuleCodes', () => {
    expect(RuleCodes).toHaveLength(76);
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
      plc: 'plc',
      cabinet: 'cabinet',
      page: 'page',
      norm: 'norm',
      custom: 'custom',
    };
    for (const code of RuleCodes) {
      expect(RuleDefinitions[code].category, code).toBe(byPrefix[code.split('.')[0] ?? '']);
    }
  });

  it('Standard-Schwere wie im Contract-Kommentar', () => {
    const errors = RuleCodes.filter((c) => RuleDefinitions[c].defaultSeverity === 'error');
    const infos = RuleCodes.filter((c) => RuleDefinitions[c].defaultSeverity === 'info');
    expect(errors.sort()).toEqual([
      'cabinet.outsideSurface',
      'cabinet.overlap',
      'net.shortCircuit',
      'plc.duplicateAddress',
      'wire.openEnd',
    ]);
    expect(infos.sort()).toEqual(
      [
        'article.cableLengthMissing',
        'article.cabinetMaterialWithoutArticle',
        'article.deviceWithoutArticle',
        'article.endPlateWithoutArticle',
        'article.unusedProjectArticle',
        'article.withoutFunctions',
        'cabinet.notPlaced',
        'cabinet.plcSlotOrder',
        'cable.colorMismatch',
        'connection.offGrid',
        'device.secondaryWithoutMain',
        'net.potentialsMerged',
        'device.coilWithoutContacts',
        'device.motorWithoutOverload',
        'norm.letterCode',
        'norm.mixedVoltageInCable',
        'norm.neutralConductorColor',
        'norm.textHeight',
        'page.empty',
        'page.titleMissing',
        'page.translationMissing',
        'potential.voltageMissing',
        'wire.crossSectionMissing',
        'wire.numberMissing',
        'plc.channelWithoutDevice',
        'plc.symbolNotAssigned',
        'terminal.notInStrip',
        'terminal.withoutRepresentation',
        'wire.notOrthogonal',
      ].sort(),
    );
  });

  it('M5–M8: Kategorien terminal/cable/article/plc/cabinet am Ende von RuleCategories, Codes am Ende von RuleCodes', () => {
    // M10 h�ngt seine Codes hinten an.
    // M12 hängt `CabinetMaterialRuleCodes` noch dahinter.
    // M14 hängt `ArticleFunctionRuleCodes` noch dahinter.
    expect(RuleCodes.slice(-ArticleFunctionRuleCodes.length)).toEqual([
      ...ArticleFunctionRuleCodes,
    ]);
    const m12Codes = RuleCodes.slice(0, -ArticleFunctionRuleCodes.length);
    expect(m12Codes.slice(-CabinetMaterialRuleCodes.length)).toEqual([...CabinetMaterialRuleCodes]);
    const m10Codes = m12Codes.slice(0, -CabinetMaterialRuleCodes.length);
    const m9Codes = m10Codes.slice(0, -QualityRuleCodes.length);
    expect(m10Codes.slice(-QualityRuleCodes.length)).toEqual([...QualityRuleCodes]);
    expect(RuleCategories.slice(-3)).toEqual([...QualityRuleCategories]);
    expect(RuleCategories.slice(-8, -3)).toEqual([
      'terminal',
      'cable',
      'article',
      'plc',
      'cabinet',
    ]);
    expect(m9Codes.slice(-31, -25)).toEqual([
      'terminal.notInStrip',
      'terminal.withoutRepresentation',
      'cable.coreUsedTwice',
      'cable.coreConflict',
      'cable.crossSectionMismatch',
      'cable.colorMismatch',
    ]);
    expect(m9Codes.slice(-25, -20)).toEqual([
      'article.deviceWithoutArticle',
      'article.accessoryMissing',
      'article.cableLengthMissing',
      'article.endPlateWithoutArticle',
      'article.unusedProjectArticle',
    ]);
    expect(m9Codes.slice(-20, -11)).toEqual([...PlcRuleCodes]);
    expect(m9Codes.slice(-11)).toEqual([...CabinetRuleCodes]);
  });

  it('ab Werk aus: Stilregeln und Artikel ohne Angabe zu Funktionen', () => {
    const off = RuleCodes.filter((c) => !RuleDefinitions[c].enabledByDefault);
    expect(off.sort()).toEqual([
      'article.withoutFunctions',
      'connection.offGrid',
      'norm.letterCode',
      'wire.crossSectionMissing',
      'wire.notOrthogonal',
      'wire.numberMissing',
    ]);
  });
});
