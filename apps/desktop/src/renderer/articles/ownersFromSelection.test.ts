import { createDocumentState } from '@ecad/core';
import { buildGoldenArticle } from '@ecad/core/test-support';
import { describe, expect, it } from 'vitest';
import { ownersFromSelection, ownersFromTarget } from './ownersFromSelection';

const golden = buildGoldenArticle();
const state = (() => {
  const r = createDocumentState(golden.snapshot);
  if (!r.ok) throw new Error('state');
  return r.value;
})();

describe('ownersFromSelection', () => {
  it('Betriebsmittel der Symbole, je Betriebsmittel einmal; Rest wird ignoriert', () => {
    const withDevice = golden.snapshot.pageObjects.flatMap((o) =>
      o.kind === 'symbol' && o.deviceId !== null && o.stripAssignments === undefined
        ? [{ id: o.id, deviceId: o.deviceId }]
        : [],
    );
    expect(withDevice.length).toBeGreaterThan(1);
    const ids = withDevice.map((o) => o.id);
    const owners = ownersFromSelection(state, [...ids, ...ids, 'unbekannt']);
    const devices = new Set(withDevice.map((o) => o.deviceId));
    expect(owners).toHaveLength(devices.size);
    expect(owners.every((o) => o.kind === 'device')).toBe(true);
  });
  it('Klemme/Pin mit genau einem Eintrag: der Eintrag ist Besitzer', () => {
    const terminals = golden.snapshot.pageObjects.flatMap((o) => {
      if (o.kind !== 'symbol' || o.stripAssignments === undefined) return [];
      const entryIds = new Set(Object.values(o.stripAssignments).map((r) => r.entryId));
      const [entryId] = entryIds;
      return entryIds.size === 1 && entryId !== undefined ? [{ id: o.id, entryId }] : [];
    });
    const [first] = terminals;
    expect(first).toBeDefined();
    expect(ownersFromSelection(state, [first?.id ?? ''])).toEqual([
      { kind: 'stripEntry', id: first?.entryId },
    ]);
  });
  it('Ziel des Eigenschaftenfensters: Betriebsmittel, Objekte, Seite', () => {
    const deviceId = golden.snapshot.devices[0]?.id ?? '';
    expect(ownersFromTarget(state, { type: 'device', id: deviceId })).toEqual([
      { kind: 'device', id: deviceId },
    ]);
    expect(ownersFromTarget(state, { type: 'device', id: 'unbekannt' })).toEqual([]);
    expect(ownersFromTarget(state, { type: 'page', id: 'p' })).toEqual([]);
    expect(ownersFromTarget(state, null)).toEqual([]);
  });
  it('leer ohne Zustand oder Auswahl', () => {
    expect(ownersFromSelection(null, ['x'])).toEqual([]);
    expect(ownersFromSelection(state, [])).toEqual([]);
  });
});
