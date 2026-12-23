/**
 * M11 T6, Abnahme 2: Die Fehlerfälle F1–F32 aus M10 gelten unverändert, auch wenn das Projekt zusätzlich
 * Übersichtsplan, Fluidplan und Fließbild hat, mit Darstellungen vorhandener Betriebsmittel. Dafür bekommt
 * das Projekt aller Fälle die Zusatzseiten, dann laufen die M10-Testdateien.
 */
import { describe, expect, it, vi } from 'vitest';
import type * as CoreModule from '../../../src/index';
import type * as PlantModule from '../../fixtures/m10/rules/plant';

/**
 * Die einzige erlaubte Abweichung: Die Zusatzgeräte (`ZZ…`, nur auf den dazugestellten Seiten) haben keinen
 * Artikel, und die Artikelregeln sehen alle Fachrichtungen. Genau diese Hinweise nimmt der Vergleich heraus;
 * dass es sie gibt, prüft der erste Fall unten.
 */
const added = vi.hoisted(() => ({
  isExtraHint: (state: CoreModule.DocumentState, m: CoreModule.RuleMessage): boolean => {
    const target = m.targets[0];
    return (
      m.code === 'article.deviceWithoutArticle' &&
      target?.type === 'device' &&
      state.devices.get(target.deviceId)?.productCode.startsWith('ZZ') === true
    );
  },
}));

vi.mock('../../../src/index', async (original) => {
  const real = await original<typeof CoreModule>();
  const evaluateRules: typeof real.evaluateRules = (input, options) => {
    const result = real.evaluateRules(input, options);
    const messages = result.report.messages.filter((m) => !added.isExtraHint(input.state, m));
    return { ...result, report: { ...result.report, messages } };
  };
  return { ...real, evaluateRules };
});

vi.mock('../../fixtures/m10/rules/plant', async (original) => {
  const real = await original<typeof PlantModule>();
  const { addOtherDisciplines } = await import('./otherDisciplines');
  return {
    ...real,
    buildPlant: () => {
      const plant = real.buildPlant();
      addOtherDisciplines(plant);
      return plant;
    },
  };
});

await import('../../acceptance/m10/rulesConnections.test');
await import('../../acceptance/m10/rulesNormPage.test');
await import('../../acceptance/m10/rulesWiringPlcCabinet.test');
await import('../../acceptance/m10/rulesConfig.test');

describe('M11: Zusatzseiten im M10-Projekt', () => {
  it('einzige Zusatzbefunde: je ein Artikelhinweis für die drei Geräte der Zusatzseiten', async () => {
    const real = await vi.importActual<typeof CoreModule>('../../../src/index');
    const { buildPlant } = await import('../../fixtures/m10/rules/plant');
    const { state } = buildPlant();
    const { report } = real.evaluateRules({
      state,
      connectivity: real.computeConnectivity(state),
      formatDevice: real.createDeviceDesignationFormatter(
        state.structureNodes,
        state.settings.designationStyle,
      ),
    });
    expect(report.messages.map((m) => m.code)).toEqual(
      Array(3).fill('article.deviceWithoutArticle'),
    );
    expect(report.messages.every((m) => added.isExtraHint(state, m))).toBe(true);
  });
});
