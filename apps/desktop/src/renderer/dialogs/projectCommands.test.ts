import type { EcadError } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import { createDocumentState, ecadError } from '@ecad/core';
import { buildGoldenCabinet } from '@ecad/core/test-support';
import { projectCommands, retrySubmit } from './projectCommands';

/** Kopie mit Feldern in alphabetischer Reihenfolge, wie nach dem Laden aus der Datei. */
const sorted = <T>(value: T): T =>
  Array.isArray(value)
    ? (value.map(sorted) as T)
    : typeof value === 'object' && value !== null
      ? (Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => [k, sorted(v)]),
        ) as T)
      : value;

describe('Projektdialog (Review M8 N3)', () => {
  const { snapshot } = buildGoldenCabinet();
  const created = createDocumentState({ ...snapshot, settings: sorted(snapshot.settings) });
  if (!created.ok) throw new Error(created.error.code);
  const state = created.value;
  // Reihenfolge wie vom Dialog geliefert
  const { cabinet, articles, ...settings } = snapshot.settings;
  const unchanged = {
    name: '',
    description: '',
    properties: Object.fromEntries([...state.properties.values()].map((p) => [p.key, p.value])),
    settings,
    articles,
    cabinet,
  };

  it('legt ohne Änderung keinen Befehl an', () => {
    expect(projectCommands(state, unchanged)).toEqual([]);
  });

  it('legt bei geändertem Schrankwert genau einen an', () => {
    const commands = projectCommands(state, {
      ...unchanged,
      cabinet: { ...cabinet, ductMaxFillPercent: 41 },
    });
    expect(commands.map((c) => c.labelKey)).toEqual(['commands.setCabinetSettings']);
  });
});

describe('Nachholen der Projekteigenschaften (Review M10 N4)', () => {
  const run = async (submit: () => Promise<EcadError | null>): Promise<EcadError[]> => {
    const shown: EcadError[] = [];
    retrySubmit(submit, (error) => shown.push(error));
    await new Promise((resolve) => setTimeout(resolve, 0));
    return shown;
  };

  it('meldet den Fehler des nachgeholten Speicherns', async () => {
    const error = ecadError('SAVE_FAILED');
    expect(await run(() => Promise.resolve(error))).toEqual([error]);
    expect(await run(() => Promise.reject(new Error('x')))).toMatchObject([{ code: 'INTERNAL' }]);
    expect(await run(() => Promise.resolve(null))).toEqual([]);
  });
});
