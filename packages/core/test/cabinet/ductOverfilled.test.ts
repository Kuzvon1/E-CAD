import { describe, expect, it } from 'vitest';
import type { DocumentSnapshot, DocumentState } from '../../src/index';
import {
  computeCabinetLayout,
  computeCabinetWiring,
  computeConnections,
  computeConnectivity,
  connectionEndpointKey,
} from '../../src/index';
import { check } from '../rules/check/helpers';
import collisions from '../fixtures/m8/beispielschrank.collisions.expected.json';
import wiringList from '../fixtures/m8/beispielschrank.wiring-list.expected.json';
import { golden, ids, stateWith } from './fixture';

/** `cabinet.ductOverfilled` and the wiring list on the real layout of `computeCabinetLayout`. */
const messages = (state: DocumentState) =>
  check(state, { enabled: { 'cabinet.ductOverfilled': true } }).messages.filter(
    (m) => m.code === 'cabinet.ductOverfilled',
  );

const limit =
  (percent: number) =>
  ({ settings }: DocumentSnapshot): Partial<DocumentSnapshot> => ({
    settings: { ...settings, cabinet: { ...settings.cabinet, ductMaxFillPercent: percent } },
  });

const ductTarget = (name: string) => ({
  type: 'cabinetPart',
  surfaceId: ids.surfaces.plate,
  part: { type: 'duct', id: ids.ducts[name] },
});

describe('cabinet.ductOverfilled', () => {
  it('the unchanged example cabinet has no overfilled duct', () => {
    expect(messages(stateWith())).toEqual([]);
  });

  it('K11: a limit of 2 % reports KK3 and KK4 only', () => {
    const found = messages(stateWith(limit(2)));
    const expected: readonly { readonly severity: string; readonly parts?: readonly string[] }[] =
      collisions.cases.find((c) => c.id === 'K11')?.issues ?? [];
    expect(found.map((m) => ({ severity: m.severity, target: m.targets[0] }))).toEqual(
      expected.map((i) => ({ severity: i.severity, target: ductTarget(i.parts?.[0] ?? '') })),
    );
    expect(found.map((m) => m.params)).toEqual([
      { name: 'Schaltschrank S1, Montageplatte', code: 'KK3', numbers: '2.0 / 2' },
      { name: 'Schaltschrank S1, Montageplatte', code: 'KK4', numbers: '2.7 / 2' },
    ]);
  });

  it('the limit of a duct goes before the project setting', () => {
    const found = messages(
      stateWith(({ cabinetDucts }) => ({
        cabinetDucts: cabinetDucts.map((d) =>
          d.id === ids.ducts['KK4'] ? { ...d, maxFillPercent: 1 } : d,
        ),
      })),
    );
    expect(found.map((m) => m.targets[0])).toEqual([ductTarget('KK4')]);
  });

  it('review M8 W4: wires without diameter give an info hint', () => {
    // No wire has a cross section: nothing counts, KK3 shows 0 % with 17 wires.
    const state = stateWith(({ pageObjects }) => ({
      pageObjects: pageObjects.map((o) =>
        o.kind === 'wire' ? { ...o, attributes: { ...o.attributes, crossSection: null } } : o,
      ),
    }));
    const found = messages(state);
    expect(
      found.map((m) => [m.severity, m.messageKey, m.params['code'], m.params['number']]),
    ).toEqual([
      ['info', 'ruleCheck.cabinet.ductUnknownDiameter', 'KK1', '5'],
      ['info', 'ruleCheck.cabinet.ductUnknownDiameter', 'KK2', '1'],
      ['info', 'ruleCheck.cabinet.ductUnknownDiameter', 'KK3', '17'],
      ['info', 'ruleCheck.cabinet.ductUnknownDiameter', 'KK4', '15'],
    ]);
  });

  it('review M8 W4: the model counts wires without a way', () => {
    const state = stateWith(({ cabinetPlacements }) => ({
      cabinetPlacements: cabinetPlacements.filter((p) => p.id !== ids.placements['K2']),
    }));
    const wiring = computeCabinetWiring(
      state,
      computeConnections(state, computeConnectivity(state)),
      computeCabinetLayout(state),
    );
    const cabinet = wiring.cabinets.get(ids.cabinet);
    // -K1:24 → -K2:A1 and the 0V link to -K2:A2.
    expect(cabinet?.unroutedWireCount).toBe(2);
  });

  it('no ducts: no finding', () => {
    expect(messages(stateWith(() => ({ ...limit(1)(golden.snapshot), cabinetDucts: [] })))).toEqual(
      [],
    );
  });
});

describe('example cabinet end to end', () => {
  const state = stateWith();
  const connections = computeConnections(state, computeConnectivity(state));
  const wiring = computeCabinetWiring(state, connections, computeCabinetLayout(state));
  const wires = wiring.cabinets.get(ids.cabinet)?.wires ?? [];

  it('gives the 39 rows of the hand-written list', () => {
    const rows = wires.map((w) => [
      ...[w.from, w.to].map((end) =>
        connectionEndpointKey(state, end).replace(/^~/, '').replace('=A1', '').replace(/^\+S1/, ''),
      ),
      w.crossSection === null ? '' : String(w.crossSection / 1000).replace('.', ','),
      w.color ?? '',
      w.estimatedLength === null ? '' : String(w.estimatedLength / 100),
      w.ductIds.map((id) => state.cabinetDucts.get(id)?.name).join(', '),
    ]);
    expect(rows).toEqual(wiringList.rows.map((r) => [r[2], r[3], r[5], r[6], r[7], r[8]]));
  });

  it('fills the ducts as expected', () => {
    const ducts = wiring.cabinets.get(ids.cabinet)?.ducts ?? [];
    expect(ducts.map((f) => f.maxArea)).toEqual([196_348, 49_087, 487_494, 649_992, 0]);
  });
});
