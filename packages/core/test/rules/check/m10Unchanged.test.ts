/**
 * M11 T6, Abnahme 2: Die Fehlerfälle F1–F32 aus M10 gelten unverändert, auch wenn das Projekt zusätzlich
 * Übersichtsplan, Fluidplan und Fließbild hat, mit Darstellungen vorhandener Betriebsmittel. Dafür bekommt
 * das Projekt aller Fälle die Zusatzseiten, dann laufen die M10-Testdateien.
 */
import { vi } from 'vitest';
import type * as PlantModule from '../../fixtures/m10/rules/plant';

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
