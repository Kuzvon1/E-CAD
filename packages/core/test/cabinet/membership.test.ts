import { describe, expect, it } from 'vitest';
import type { DocumentSnapshot, StructureNode } from '../../src/index';
import { computeCabinetLayout, findCabinetOfDevice } from '../../src/index';
import { byId, deviceId, golden, ids, stateWith } from './fixture';

const missingCabinet = (): never => {
  throw new Error('cabinet');
};
const s1 = golden.snapshot.cabinets[0]?.locationNodeId ?? '';
const SUB = '00000000-0000-4000-8000-00000000f100';
const OTHER = '00000000-0000-4000-8000-00000000f101';

/** +S1.U as a child of +S1 with -M1 and -K1 in it; optionally with its own cabinet. */
const subLocation = (s: DocumentSnapshot, ownCabinet: boolean): Partial<DocumentSnapshot> => {
  const parent = s.structureNodes.find((n) => n.id === s1);
  if (parent === undefined) throw new Error('S1');
  const node: StructureNode = { ...parent, id: SUB, parentId: s1, code: 'U', sortOrder: 999 };
  const cabinet = s.cabinets[0] ?? missingCabinet();
  return {
    structureNodes: byId([...s.structureNodes, node]),
    devices: s.devices.map((d) =>
      d.id === deviceId('M1') || d.id === deviceId('K1') ? { ...d, locationNodeId: SUB } : d,
    ),
    cabinets: ownCabinet
      ? byId([cabinet, { ...cabinet, id: OTHER, name: 'S2', locationNodeId: SUB }])
      : s.cabinets,
  };
};

describe('cabinet membership', () => {
  it('takes the devices of the location and leaves the field outside', () => {
    const state = stateWith();
    expect(findCabinetOfDevice(state, deviceId('K1'))).toBe(ids.cabinet);
    expect(findCabinetOfDevice(state, deviceId('M1'))).toBeNull();
    expect(computeCabinetLayout(state).unplaced.get(ids.cabinet)).toEqual([]);
  });

  it('includes sub locations', () => {
    const state = stateWith((s) => subLocation(s, false));
    expect(findCabinetOfDevice(state, deviceId('M1'))).toBe(ids.cabinet);
    expect(computeCabinetLayout(state).unplaced.get(ids.cabinet)).toEqual([deviceId('M1')]);
  });

  it('prefers the cabinet of the sub location', () => {
    const state = stateWith((s) => subLocation(s, true));
    expect(findCabinetOfDevice(state, deviceId('M1'))).toBe(OTHER);
    const layout = computeCabinetLayout(state);
    expect(layout.unplaced.get(ids.cabinet)).toEqual([]);
    expect(layout.unplaced.get(OTHER)).toEqual([deviceId('M1')]);
    // -K1 stays mounted in S1 and now belongs elsewhere
    expect(layout.issues.map((i) => i.code).sort()).toEqual(['locationMismatch', 'notPlaced']);
  });

  it('assigns devices without a location only to a cabinet without a location', () => {
    const noLocation = (s: DocumentSnapshot): DocumentSnapshot['devices'] =>
      s.devices.map((d) => (d.id === deviceId('M1') ? { ...d, locationNodeId: null } : d));
    expect(
      findCabinetOfDevice(
        stateWith((s) => ({ devices: noLocation(s) })),
        deviceId('M1'),
      ),
    ).toBeNull();
    const state = stateWith((s) => ({
      devices: noLocation(s),
      cabinets: byId([
        ...s.cabinets,
        { ...(s.cabinets[0] ?? missingCabinet()), id: OTHER, name: 'lose', locationNodeId: null },
      ]),
    }));
    expect(findCabinetOfDevice(state, deviceId('M1'))).toBe(OTHER);
  });

  it('never assigns a cable', () => {
    const state = stateWith((s) => ({
      devices: s.devices.map((d) => ({ ...d, locationNodeId: s1 })),
    }));
    const cable = [...state.cables.values()][0];
    expect(findCabinetOfDevice(state, cable?.deviceId ?? '')).toBeNull();
    expect(computeCabinetLayout(state).unplaced.get(ids.cabinet)).not.toContain(cable?.deviceId);
  });
});
