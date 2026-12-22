import { describe, expect, it } from 'vitest';
import { createDocumentState } from '@ecad/core';
import { buildGoldenCabinet } from '@ecad/core/test-support';
import { projectCommands } from './projectCommands';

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
