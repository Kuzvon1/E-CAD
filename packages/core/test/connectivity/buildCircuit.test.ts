import { describe, expect, it } from 'vitest';
import type { CircuitSchematicFixture } from '../../src/index';
import { canonicalJson, toDocumentSnapshot } from '../../src/index';
import { buildCircuitDocument } from '../../src/test-support/index';
import { builtinLibrary } from '../../../symbols/src/index';
import { CIRCUITS, circuitState, symbolByKey, type CircuitCase } from './circuitHelpers';

function motorStarter(): CircuitCase {
  const c = CIRCUITS.find((x) => x.name === 'motor-starter');
  if (c === undefined) throw new Error('keine Testschaltung');
  return c;
}
const motor = motorStarter();

function attempt(schematic: CircuitSchematicFixture, devices: unknown = motor.devices) {
  return buildCircuitDocument({
    devices,
    schematic,
    symbolByKey,
    libraryId: builtinLibrary.libraryId,
    libraryVersion: builtinLibrary.version,
    connectionGrid: builtinLibrary.connectionGrid,
  });
}

describe('buildCircuitDocument (test-support)', () => {
  it('ist deterministisch (gleiche IDs, gleicher Zustand bei jedem Aufruf)', () => {
    const a = canonicalJson(toDocumentSnapshot(circuitState(motor), 'x', 0));
    const b = canonicalJson(toDocumentSnapshot(circuitState(motor), 'x', 0));
    expect(a).toBe(b);
    const state = circuitState(motor);
    expect(state.pages.size).toBe(2);
    expect([...state.pageObjects.values()].filter((o) => o.kind === 'wire')).toHaveLength(
      motor.schematic.wires.length,
    );
    const labels = [...state.pageObjects.values()].flatMap((o) =>
      o.kind === 'potentialConnector' || o.kind === 'continuation' ? [o.label] : [],
    );
    expect(labels.every((l) => l === null)).toBe(true);
  });

  const s = motor.schematic;
  const firstWire = s.wires[0];
  it.each([
    ['unbekannte ref', { ...s, placements: [...s.placements, { ...s.placements[0], ref: 'Z9' }] }],
    ['unbekannte Seite', { ...s, junctions: [{ ...s.junctions[0], page: 'P9' }] }],
    [
      'unbekannter Anschluss',
      { ...s, wires: [{ ...firstWire, to: 'Q1:99' }, ...s.wires.slice(1)] },
    ],
    ['unbekannter Anker', { ...s, wires: [{ ...firstWire, from: 'J99' }, ...s.wires.slice(1)] }],
    ['nicht platziert', { ...s, placements: s.placements.slice(1) }],
    [
      'ungültige Lage (Leitung vom Anschluss auf sich selbst)',
      { ...s, wires: [{ ...firstWire, from: 'Q1:1', to: 'Q1:1' }, ...s.wires.slice(1)] },
    ],
  ])('Fehler: %s → VALIDATION_FAILED', (_label, schematic) => {
    const r = attempt(schematic as unknown as CircuitSchematicFixture);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('VALIDATION_FAILED');
      expect(r.error.detail).toBeTruthy();
    }
  });

  it('Fehler: Gerätebeschreibung ohne devices bzw. mit unbekanntem Symbol', () => {
    expect(attempt(s, {}).ok).toBe(false);
    const bad = {
      devices: [
        { productCode: 'K1', symbols: [{ ref: 'K1', key: 'gibt.es.nicht', role: 'main' }] },
      ],
    };
    const r = attempt(s, bad);
    expect(r.ok ? undefined : r.error.code).toBe('VALIDATION_FAILED');
  });
});
