import { createDocumentState } from '@ecad/core';
import { buildGoldenArticle } from '@ecad/core/test-support';
import { describe, expect, it } from 'vitest';
import { ownersFromSelection } from './ownersFromSelection';

const golden = buildGoldenArticle();
const state = (() => {
  const r = createDocumentState(golden.snapshot);
  if (!r.ok) throw new Error('state');
  return r.value;
})();

describe('ownersFromSelection', () => {
  it('Betriebsmittel der Symbole, je Betriebsmittel einmal; Rest wird ignoriert', () => {
    const withDevice = golden.snapshot.pageObjects.flatMap((o) =>
      o.kind === 'symbol' && o.deviceId !== null ? [{ id: o.id, deviceId: o.deviceId }] : [],
    );
    expect(withDevice.length).toBeGreaterThan(1);
    const ids = withDevice.map((o) => o.id);
    const owners = ownersFromSelection(state, [...ids, ...ids, 'unbekannt']);
    const devices = new Set(withDevice.map((o) => o.deviceId));
    expect(owners).toHaveLength(devices.size);
    expect(owners.every((o) => o.kind === 'device')).toBe(true);
  });
  it('leer ohne Zustand oder Auswahl', () => {
    expect(ownersFromSelection(null, ['x'])).toEqual([]);
    expect(ownersFromSelection(state, [])).toEqual([]);
  });
});
