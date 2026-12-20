import { describe, expect, it } from 'vitest';
import type { CableType, DocumentState, EntityId, WireObject } from '../src/index';
import {
  cableCommandFactories as C,
  assignedWireIds,
  findWiresCrossingSegment,
} from '../src/index';
import { def, must } from './helpers';
import {
  UNKNOWN,
  cableId,
  createdIds,
  expectReject,
  golden,
  roundtrip,
  tcEditor,
  wireNo,
} from './terminalsHelpers';

const W1 = cableId('W1');
const W2 = cableId('W2');
const PAGE1 = golden.ids.pages[0];
const PAGE2 = golden.ids.pages[1];

function cores(state: DocumentState, cable: EntityId) {
  return state
    .getCableCoreIds(cable)
    .map((id) => def(state.cableCores.get(id)))
    .sort((a, b) => a.sortIndex - b.sortIndex);
}

function designations(state: DocumentState, cable: EntityId): string[] {
  return cores(state, cable).map((c) => c.designation);
}

function wire(state: DocumentState, id: EntityId): WireObject {
  const w = state.pageObjects.get(id);
  if (w?.kind !== 'wire') throw new Error('not a wire');
  return w;
}

function coreDesignation(state: DocumentState, wireId: EntityId): string | null {
  const id = wire(state, wireId).cableCoreId;
  return id === undefined ? null : def(state.cableCores.get(id)).designation;
}

function typeByName(state: DocumentState, prefix: string): CableType {
  return def([...state.cableTypes.values()].find((t) => t.name.startsWith(prefix)));
}

function owner(state: DocumentState) {
  const d = def(state.devices.get(def(state.cables.get(W1)).deviceId));
  return { functionNodeId: d.functionNodeId, locationNodeId: d.locationNodeId };
}

/** Linie von -W1 auf Seite 1 (kreuzt die Leitungen 22–25). */
const W1_LINE = { start: { x: 2_400, y: 16_800 }, end: { x: 9_600, y: 16_800 } };

describe('Kabel', () => {
  it('createCable mit Typ übernimmt die Adern; Auto-BMK -W4', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const type = typeByName(s, 'Motorleitung');
    const cs = roundtrip(
      ed,
      C.createCable({ device: owner(s), cableTypeId: type.id, length: 5_000 }),
    );
    const cable = def(ed.getState().cables.get(def(createdIds(cs, 'cable')[0])));
    expect(def(ed.getState().devices.get(cable.deviceId)).productCode).toBe('W4');
    expect(cable.length).toBe(5_000);
    expect(designations(ed.getState(), cable.id)).toEqual(['1', '2', '3', 'GNYE']);
    expect(cores(ed.getState(), cable.id).map((c) => c.sortIndex)).toEqual([10, 20, 30, 40]);
    const cs2 = roundtrip(ed, C.createCable({ device: owner(s), cableTypeId: null }));
    expect(designations(ed.getState(), def(createdIds(cs2, 'cable')[0]))).toEqual([]);
  });

  it('createCable: Fehlerfälle', () => {
    const ed = tcEditor();
    const s = ed.getState();
    expectReject(
      ed,
      C.createCable({ device: owner(s), cableTypeId: UNKNOWN }),
      'cables.unknownCableType',
    );
    expectReject(
      ed,
      C.createCable({ device: owner(s), cableTypeId: null, length: -1 }),
      'cables.invalidLength',
    );
    const dW1 = def(s.cables.get(W1)).deviceId;
    expectReject(
      ed,
      C.createCable({ device: { existingDeviceId: dW1 }, cableTypeId: null }),
      'cables.deviceHasOwner',
    );
    expectReject(
      ed,
      C.createCable({ device: { ...owner(s), productCode: 'W1' }, cableTypeId: null }),
      'duplicateDesignation',
    );
  });

  it('deleteCable: Adern, Zuordnungen und Kabeldefinitionslinien entfallen', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const dW1 = def(s.cables.get(W1)).deviceId;
    roundtrip(ed, C.deleteCable(W1, { keepDevice: true }));
    let after = ed.getState();
    expect(after.cables.has(W1)).toBe(false);
    expect(after.devices.has(dW1)).toBe(true);
    expect(after.getCableDefinitionIds(dW1)).toEqual([]);
    for (const n of [22, 23, 24, 25]) expect(wire(after, wireNo(n)).cableCoreId).toBeUndefined();
    must(ed.undo());
    roundtrip(ed, C.deleteCable(W1, { keepDevice: false }));
    after = ed.getState();
    expect(after.devices.has(dW1)).toBe(false);
    expectReject(ed, C.deleteCable(W1, { keepDevice: false }), 'cables.unknownCable');
  });

  it('updateCable und applyCableType', () => {
    const ed = tcEditor();
    const s = ed.getState();
    roundtrip(ed, C.updateCable(W1, { length: 12_000 }));
    expect(ed.getState().cables.get(W1)?.length).toBe(12_000);
    expectReject(ed, C.updateCable(W1, { length: 0 }), 'cables.invalidLength');
    // -W2 (5 Adern, 3 belegt) → Sensorleitung (3 Adern): Adern 1–3 übernehmen Bezeichnungen
    roundtrip(ed, C.applyCableType(W2, typeByName(s, 'Sensorleitung').id));
    expect(designations(ed.getState(), W2)).toEqual(['BN', 'BU', 'BK']);
    must(ed.undo());
    // -W1 (4 belegt) → Sensorleitung (3): belegte Ader fiele weg
    expectReject(ed, C.applyCableType(W1, typeByName(s, 'Sensorleitung').id), 'cables.coresInUse');
    roundtrip(
      ed,
      C.applyCableType(def(golden.ids.cables['W3']), typeByName(s, 'Steuerleitung').id),
    );
    expect(designations(ed.getState(), def(golden.ids.cables['W3']))).toEqual([
      '1',
      '2',
      '3',
      '4',
      'SH',
    ]);
    expectReject(ed, C.applyCableType(W1, UNKNOWN), 'cables.unknownCableType');
    expectReject(ed, C.updateCable(UNKNOWN, { length: 1 }), 'cables.unknownCable');
  });
});

describe('Adern', () => {
  it('addCores, updateCore, moveCores, deleteCores', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const [c1, , c3] = cores(s, W1);
    roundtrip(
      ed,
      C.addCores(
        W1,
        [{ designation: '4', color: 'BK', crossSection: 1_500, role: 'conductor' }],
        null,
      ),
    );
    expect(designations(ed.getState(), W1)).toEqual(['1', '2', '3', 'GNYE', '4']);
    roundtrip(
      ed,
      C.addCores(
        W1,
        [{ designation: 'SH', color: null, crossSection: null, role: 'shield' }],
        def(c1).id,
      ),
    );
    expect(designations(ed.getState(), W1)[0]).toBe('SH');
    roundtrip(ed, C.updateCore(def(c3).id, { designation: '3a', color: 'BN' }));
    expect(ed.getState().cableCores.get(def(c3).id)?.designation).toBe('3a');
    expectReject(
      ed,
      C.updateCore(def(c3).id, { designation: '1' }),
      'cables.duplicateCoreDesignation',
    );
    expectReject(ed, C.updateCore(def(c3).id, { designation: '' }), 'cables.invalidCore');
    expectReject(
      ed,
      C.addCores(
        W1,
        [{ designation: '1', color: null, crossSection: null, role: 'conductor' }],
        null,
      ),
      'cables.duplicateCoreDesignation',
    );
    roundtrip(ed, C.moveCores(W1, [def(c3).id], def(c1).id));
    expect(designations(ed.getState(), W1).slice(0, 3)).toEqual(['SH', '3a', '1']);
    expectReject(ed, C.moveCores(W1, [def(c3).id], def(c3).id), 'cables.invalidMoveTarget');
    expectReject(ed, C.moveCores(W2, [def(c3).id], null), 'cables.unknownCore');
    // Löschen einer belegten Ader: Leitung verliert die Zuordnung
    roundtrip(ed, C.deleteCores([def(c1).id]));
    expect(wire(ed.getState(), wireNo(22)).cableCoreId).toBeUndefined();
    expectReject(ed, C.deleteCores([def(c1).id]), 'cables.unknownCore');
    expectReject(ed, C.updateCore(UNKNOWN, {}), 'cables.unknownCore');
  });
});

describe('Aderzuordnung', () => {
  it('setWireCore und assignCores', () => {
    const ed = tcEditor();
    const s = ed.getState();
    roundtrip(ed, C.setWireCore(wireNo(22), null));
    expect(wire(ed.getState(), wireNo(22)).cableCoreId).toBeUndefined();
    const free = def(cores(s, W2)[3]);
    roundtrip(ed, C.setWireCore(wireNo(22), free.id));
    expect(coreDesignation(ed.getState(), wireNo(22))).toBe('4');
    expectReject(ed, C.setWireCore(wireNo(22), UNKNOWN), 'cables.unknownCore');
    expectReject(ed, C.setWireCore(UNKNOWN, null), 'unknownObject');
    const cl = def([...s.pageObjects.values()].find((o) => o.kind === 'cableDefinition'));
    expectReject(ed, C.setWireCore(cl.id, null), 'cables.notAWire');
    must(ed.undo());
    // Leitungen 6–8 (BK, ohne Ader) nach Reihenfolge auf -W2: freie Ader 4 (Schirm wird nie automatisch belegt)
    roundtrip(ed, C.assignCores([wireNo(6), wireNo(7), wireNo(8)], W2, 'byOrder'));
    expect([6, 7, 8].map((n) => coreDesignation(ed.getState(), wireNo(n)))).toEqual([
      '4',
      null,
      null,
    ]);
    // Bereits zugeordnete Leitungen bleiben unverändert
    expect(must(ed.execute(C.assignCores([wireNo(6)], W1, 'byOrder'))).changes).toEqual([]);
    expectReject(ed, C.assignCores([wireNo(6)], W1, 'zufall' as never), 'cables.invalidStrategy');
    expectReject(ed, C.assignCores([wireNo(6)], UNKNOWN, 'byOrder'), 'cables.unknownCable');
  });

  it('Kabeldefinitionslinie über 4 Leitungen: Adern 1, 2, 3, GNYE; zweite Linie ändert nichts', () => {
    const ed = tcEditor();
    for (const n of [22, 23, 24, 25]) must(ed.execute(C.setWireCore(wireNo(n), null)));
    const s = ed.getState();
    const hits = findWiresCrossingSegment(s, PAGE1, W1_LINE.start, W1_LINE.end).map(
      (h) => h.wireId,
    );
    expect(hits).toEqual(expect.arrayContaining([22, 23, 24, 25].map(wireNo)));
    const cs = roundtrip(
      ed,
      C.placeCableDefinition({
        pageId: PAGE1,
        ...W1_LINE,
        cable: { type: 'new', device: owner(s), cableTypeId: typeByName(s, 'Motorleitung').id },
        assignCrossedWires: true,
        strategy: 'byOrder',
      }),
    );
    expect(assignedWireIds(cs).sort()).toEqual([22, 23, 24, 25].map(wireNo).sort());
    const after = ed.getState();
    expect([22, 23, 24, 25].map((n) => coreDesignation(after, wireNo(n)))).toEqual([
      '1',
      '2',
      '3',
      'GNYE',
    ]);
    const cable = def(createdIds(cs, 'cable')[0]);
    const cs2 = roundtrip(
      ed,
      C.placeCableDefinition({
        pageId: PAGE1,
        start: { x: 2_400, y: 17_600 },
        end: { x: 9_600, y: 17_600 },
        cable: { type: 'existing', cableId: cable },
        assignCrossedWires: true,
        strategy: 'byColor',
      }),
    );
    expect(assignedWireIds(cs2)).toEqual([]);
    expect(
      cs2.changes.every((c) => c.kind === 'pageObject' && c.after?.kind === 'cableDefinition'),
    ).toBe(true);
  });

  it('placeCableDefinition: Fehlerfälle', () => {
    const ed = tcEditor();
    const base = {
      pageId: PAGE2,
      ...W1_LINE,
      cable: { type: 'existing' as const, cableId: W1 },
      assignCrossedWires: false,
      strategy: 'byOrder' as const,
    };
    expectReject(ed, C.placeCableDefinition({ ...base, end: base.start }), 'cables.degenerateLine');
    expectReject(ed, C.placeCableDefinition({ ...base, pageId: UNKNOWN }), 'unknownPage');
    expectReject(
      ed,
      C.placeCableDefinition({ ...base, cable: { type: 'existing', cableId: UNKNOWN } }),
      'cables.unknownCable',
    );
    expectReject(ed, C.placeCableDefinition({ ...base, layerId: UNKNOWN }), 'unknownLayer');
    roundtrip(ed, C.placeCableDefinition(base));
  });
});

describe('Kabeltypen', () => {
  const input: Omit<CableType, 'id'> = {
    name: 'Steuerleitung 7G1',
    description: '',
    cores: [
      { designation: '1', color: 'BK', crossSection: 1_000, role: 'conductor' },
      { designation: 'GNYE', color: 'GNYE', crossSection: 1_000, role: 'protectiveEarth' },
    ],
    outerDiameter: null,
    voltageRating: '300/500 V',
  };

  it('anlegen, ändern, löschen; Fehlerfälle', () => {
    const ed = tcEditor();
    const cs = roundtrip(ed, C.createCableType(input));
    const id = def(createdIds(cs, 'cableType')[0]);
    expectReject(ed, C.createCableType(input), 'cables.duplicateTypeName');
    expectReject(
      ed,
      C.createCableType({
        ...input,
        name: 'Doppelt',
        cores: [def(input.cores[0]), def(input.cores[0])],
      }),
      'cables.invalidCableType',
    );
    roundtrip(ed, C.updateCableType(id, { description: 'flexibel' }));
    const used = typeByName(ed.getState(), 'Motorleitung');
    expectReject(ed, C.updateCableType(id, { name: used.name }), 'cables.duplicateTypeName');
    expectReject(ed, C.deleteCableType(used.id), 'cables.typeInUse');
    roundtrip(ed, C.deleteCableType(id));
    expectReject(ed, C.deleteCableType(id), 'cables.unknownCableType');
    expectReject(ed, C.updateCableType(UNKNOWN, {}), 'cables.unknownCableType');
  });
});
