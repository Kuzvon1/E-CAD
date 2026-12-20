import { describe, expect, it } from 'vitest';
import type { DocumentState, EntityId, SymbolInstanceObject, TerminalType } from '../src/index';
import { terminalCommandFactories as T, checkStripAssignments } from '../src/index';
import { def, must } from './helpers';
import {
  UNKNOWN,
  createdIds,
  entriesOf,
  entryByName,
  expectLoadable,
  expectReject,
  golden,
  namesOf,
  projectSymbolId,
  roundtrip,
  stripId,
  symbolInstances,
  tcEditor,
} from './terminalsHelpers';

const X1 = stripId('X1');
const X2 = stripId('X2');
const X3 = stripId('X3');
const X10 = stripId('X10');
const [PAGE1, PAGE2] = golden.ids.pages;

function deviceOf(state: DocumentState, strip: EntityId) {
  return def(state.devices.get(def(state.terminalStrips.get(strip)).deviceId));
}

/** Darstellung der Klemme `name` der Leiste (erste nach ID). */
function instanceOf(state: DocumentState, strip: EntityId, name: string): SymbolInstanceObject {
  const entry = entryByName(state, strip, name);
  return def(
    symbolInstances(state)
      .filter((o) => Object.values(o.stripAssignments ?? {}).some((r) => r.entryId === entry.id))
      .sort((a, b) => (a.id < b.id ? -1 : 1))[0],
  );
}

function owner(state: DocumentState) {
  const d = deviceOf(state, X1);
  return { functionNodeId: d.functionNodeId, locationNodeId: d.locationNodeId };
}

function expectStripsValid(state: DocumentState) {
  for (const o of symbolInstances(state)) {
    if (o.stripAssignments !== undefined) {
      expect(checkStripAssignments(state, o, o.stripAssignments).ok).toBe(true);
    }
  }
  expectLoadable(state);
}

describe('Leisten anlegen und löschen', () => {
  it('createStrip: Auto-BMK mit Kennbuchstaben, Abschlusswinkel nur bei Klemmenleisten', () => {
    const ed = tcEditor();
    const cs = roundtrip(
      ed,
      T.createStrip({ kind: 'terminalStrip', device: owner(ed.getState()) }),
    );
    const s = ed.getState();
    const strip = def(s.terminalStrips.get(def(createdIds(cs, 'terminalStrip')[0])));
    expect(deviceOf(s, strip.id).productCode).toBe('X4');
    expect(namesOf(s, strip.id)).toEqual(['[endBracket]', '[endBracket]']);
    expect(entriesOf(s, strip.id).map((e) => e.sortIndex)).toEqual([10, 20]);

    const cs2 = roundtrip(
      ed,
      T.createStrip({ kind: 'connector', device: { ...owner(s), productCode: 'X20' } }),
    );
    const plug = def(createdIds(cs2, 'terminalStrip')[0]);
    expect(namesOf(ed.getState(), plug)).toEqual([]);
    expect(deviceOf(ed.getState(), plug).productCode).toBe('X20');
  });

  it('createStrip: vorhandenes Betriebsmittel, Fehlerfälle', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const k1 = def([...s.devices.values()].find((d) => d.productCode === 'K1'));
    roundtrip(ed, T.createStrip({ kind: 'connector', device: { existingDeviceId: k1.id } }));
    expect(ed.getState().getStripByDevice(k1.id)?.kind).toBe('connector');
    expectReject(
      ed,
      T.createStrip({ kind: 'terminalStrip', device: { existingDeviceId: k1.id } }),
      'terminals.deviceHasOwner',
    );
    expectReject(
      ed,
      T.createStrip({ kind: 'terminalStrip', device: { existingDeviceId: UNKNOWN } }),
      'unknownDevice',
    );
    expectReject(
      ed,
      T.createStrip({ kind: 'terminalStrip', device: { ...owner(s), productCode: 'X1' } }),
      'duplicateDesignation',
    );
  });

  it('deleteStrip mit und ohne Betriebsmittel', () => {
    const ed = tcEditor();
    const dX1 = deviceOf(ed.getState(), X1).id;
    roundtrip(ed, T.deleteStrip(X1, { keepDevice: true }));
    let s = ed.getState();
    expect(s.terminalStrips.has(X1)).toBe(false);
    expect(s.devices.has(dX1)).toBe(true);
    expect([...s.stripEntries.values()].some((e) => e.stripId === X1)).toBe(false);
    const reps = symbolInstances(s).filter((o) => o.deviceId === dX1);
    expect(reps).toHaveLength(5);
    expect(reps.every((o) => o.stripAssignments === undefined)).toBe(true);
    must(ed.undo());

    roundtrip(ed, T.deleteStrip(X1, { keepDevice: false }));
    s = ed.getState();
    expect(s.devices.has(dX1)).toBe(false);
    expect(symbolInstances(s).some((o) => o.deviceId === dX1)).toBe(false);
    expectStripsValid(s);
    expectReject(ed, T.deleteStrip(X1, { keepDevice: false }), 'terminals.unknownStrip');
  });
});

describe('Einträge', () => {
  it('addEntries: Vorschlagsname, Position hinter der letzten Klemme', () => {
    const ed = tcEditor();
    roundtrip(ed, T.addEntries(X1, [{ kind: 'terminal' }, { kind: 'terminal', name: 'L+' }], null));
    expect(namesOf(ed.getState(), X1)).toEqual([
      '[endBracket]',
      '1',
      '2',
      '3',
      'N',
      'PE',
      '[endPlate]',
      '[endBracket]',
      '4',
      'L+',
    ]);
    const first = entryByName(ed.getState(), X1, '1').id;
    roundtrip(ed, T.addEntries(X1, [{ kind: 'accessory', accessory: 'partitionPlate' }], first));
    expect(namesOf(ed.getState(), X1).slice(0, 3)).toEqual([
      '[endBracket]',
      '[partitionPlate]',
      '1',
    ]);
    // Pins in Steckverbindern
    roundtrip(ed, T.addEntries(X10, [{ kind: 'pin' }], null));
    expect(namesOf(ed.getState(), X10)).toEqual(['1', '2', '3', '4', '5']);
  });

  it('addEntries: Typ legt Ebenen fest; Fehlerfälle', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const ds25 = def([...s.terminalTypes.values()].find((t) => t.levelCount === 2));
    roundtrip(ed, T.addEntries(X3, [{ kind: 'terminal', terminalTypeId: ds25.id }], null));
    const added = entryByName(ed.getState(), X3, '7');
    expect(added.kind === 'terminal' && added.levelCount).toBe(2);
    expectReject(
      ed,
      T.addEntries(X1, [{ kind: 'terminal', name: '1' }], null),
      'terminals.duplicateEntryName',
    );
    expectReject(
      ed,
      T.addEntries(
        X1,
        [
          { kind: 'terminal', name: 'A' },
          { kind: 'terminal', name: 'A' },
        ],
        null,
      ),
      'terminals.duplicateEntryName',
    );
    expectReject(ed, T.addEntries(X1, [{ kind: 'pin' }], null), 'terminals.entryKindMismatch');
    expectReject(
      ed,
      T.addEntries(X10, [{ kind: 'accessory', accessory: 'endPlate' }], null),
      'terminals.entryKindMismatch',
    );
    expectReject(
      ed,
      T.addEntries(X1, [{ kind: 'terminal', terminalTypeId: UNKNOWN }], null),
      'terminals.unknownTerminalType',
    );
    expectReject(
      ed,
      T.addEntries(X1, [{ kind: 'terminal', terminalTypeId: ds25.id, levelCount: 1 }], null),
      'terminals.levelCountMismatch',
    );
    expectReject(ed, T.addEntries(X1, [{ kind: 'terminal' }], UNKNOWN), 'terminals.unknownEntry');
    expectReject(ed, T.addEntries(UNKNOWN, [{ kind: 'terminal' }], null), 'terminals.unknownStrip');
  });

  it('updateEntry: Name, Typ, Ebenen; Fehlerfälle', () => {
    const ed = tcEditor();
    const e1 = entryByName(ed.getState(), X1, '1').id;
    roundtrip(ed, T.updateEntry(e1, { kind: 'terminal', name: '11', description: 'Einspeisung' }));
    const e = def(ed.getState().stripEntries.get(e1));
    expect(e.kind === 'terminal' && [e.name, e.description]).toEqual(['11', 'Einspeisung']);
    expectReject(
      ed,
      T.updateEntry(e1, { kind: 'terminal', name: '2' }),
      'terminals.duplicateEntryName',
    );
    expectReject(ed, T.updateEntry(e1, { kind: 'pin', name: 'x' }), 'terminals.entryKindMismatch');
    expectReject(ed, T.updateEntry(e1, { kind: 'terminal', name: '' }), 'terminals.invalidEntry');
    // Doppelstockklemme X3:5 ist auf Ebene 2 dargestellt
    const e5 = entryByName(ed.getState(), X3, '5').id;
    expectReject(
      ed,
      T.updateEntry(e5, { kind: 'terminal', terminalTypeId: null, levelCount: 1 }),
      'terminals.levelInUse',
    );
    expectReject(
      ed,
      T.updateEntry(e5, { kind: 'terminal', levelCount: 3 }),
      'terminals.levelCountMismatch',
    );
    roundtrip(ed, T.updateEntry(e5, { kind: 'terminal', terminalTypeId: null }));
    expectReject(
      ed,
      T.updateEntry(UNKNOWN, { kind: 'terminal', name: 'x' }),
      'terminals.unknownEntry',
    );
  });

  it('moveEntries und sortEntriesByName', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const e1 = entryByName(s, X1, '1').id;
    const e3 = entryByName(s, X1, '3').id;
    const pe = entryByName(s, X1, 'PE').id;
    roundtrip(ed, T.moveEntries(X1, [pe, e3], e1));
    expect(namesOf(ed.getState(), X1)).toEqual([
      '[endBracket]',
      '3',
      'PE',
      '1',
      '2',
      'N',
      '[endPlate]',
      '[endBracket]',
    ]);
    expectReject(ed, T.moveEntries(X1, [e1], e1), 'terminals.invalidMoveTarget');
    expectReject(ed, T.moveEntries(X1, [UNKNOWN], null), 'terminals.unknownEntry');
    expectReject(ed, T.moveEntries(X2, [e1], null), 'terminals.unknownEntry');
    roundtrip(ed, T.sortEntriesByName(X1));
    expect(namesOf(ed.getState(), X1)).toEqual(namesOf(s, X1));
    expect(entriesOf(ed.getState(), X1).map((e) => e.sortIndex)).toEqual([
      10, 20, 30, 40, 50, 60, 70, 80,
    ]);
    // Schon sortiert: keine Änderung
    expect(must(ed.execute(T.sortEntriesByName(X1))).changes).toEqual([]);
    expectReject(ed, T.sortEntriesByName(UNKNOWN), 'terminals.unknownStrip');
  });

  it('sortEntriesByName: Zubehör folgt seiner Klemme', () => {
    const ed = tcEditor();
    must(ed.execute(T.addEntries(X3, [{ kind: 'terminal', name: '0' }], null)));
    roundtrip(ed, T.sortEntriesByName(X3));
    expect(namesOf(ed.getState(), X3)).toEqual([
      '[endBracket]',
      '0',
      '1',
      '2',
      '3',
      '4',
      '[partitionPlate]',
      '5',
      '6',
      '[endPlate]',
      '[endBracket]',
    ]);
  });

  it('deleteEntries: Brücke schrumpft bzw. entfällt, Zuordnung entfällt', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const e1 = entryByName(s, X3, '1').id;
    const rep = instanceOf(s, X3, '1').id;
    roundtrip(ed, T.deleteEntries([e1]));
    const after = ed.getState();
    expect(after.terminalBridges.size).toBe(0);
    expect(def(after.pageObjects.get(rep)).kind === 'symbol').toBe(true);
    const inst = after.pageObjects.get(rep);
    expect(inst?.kind === 'symbol' && inst.stripAssignments).toBeUndefined();
    expectStripsValid(after);
    expectReject(ed, T.deleteEntries([e1]), 'terminals.unknownEntry');
  });

  it('renumberEntries: alle, Auswahl, Fehlerfälle', () => {
    const ed = tcEditor();
    roundtrip(ed, T.renumberEntries(X1, { start: 10 }));
    expect(namesOf(ed.getState(), X1).filter((n) => !n.startsWith('['))).toEqual([
      '10',
      '11',
      '12',
      '13',
      '14',
    ]);
    must(ed.undo());
    const n = entryByName(ed.getState(), X1, 'N').id;
    expectReject(
      ed,
      T.renumberEntries(X1, { start: 1, entryIds: [n] }),
      'terminals.duplicateEntryName',
    );
    roundtrip(ed, T.renumberEntries(X1, { start: 7, entryIds: [n] }));
    expect(entryByName(ed.getState(), X1, '7').id).toBe(n);
    expectReject(ed, T.renumberEntries(X1, { start: -1 }), 'terminals.invalidStart');
    expectReject(
      ed,
      T.renumberEntries(X1, { start: 1, entryIds: [UNKNOWN] }),
      'terminals.unknownEntry',
    );
    roundtrip(ed, T.renumberEntries(X10, { start: 11 }));
    expect(namesOf(ed.getState(), X10)).toEqual(['11', '12', '13', '14']);
  });
});

describe('Brücken und Zubehör', () => {
  it('createBridge, updateBridge, deleteBridge', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const [e1, e2, e3, e4, e5] = ['1', '2', '3', '4', '5'].map((x) => entryByName(s, X3, x).id);
    const cs = roundtrip(
      ed,
      T.createBridge({ stripId: X3, level: 1, kind: 'screw', entryIds: [def(e3), def(e2)] }),
    );
    const id = def(createdIds(cs, 'terminalBridge')[0]);
    expect(ed.getState().terminalBridges.get(id)?.entryIds).toEqual([def(e2), def(e3)].sort());
    expectReject(
      ed,
      T.createBridge({ stripId: X3, level: 1, kind: 'screw', entryIds: [def(e1), def(e4)] }),
      'terminals.alreadyBridged',
    );
    expectReject(
      ed,
      T.createBridge({ stripId: X3, level: 1, kind: 'screw', entryIds: [def(e4)] }),
      'terminals.bridgeTooFewEntries',
    );
    expectReject(
      ed,
      T.createBridge({ stripId: X3, level: 2, kind: 'screw', entryIds: [def(e4), def(e5)] }),
      'terminals.tooFewLevels',
    );
    expectReject(
      ed,
      T.createBridge({ stripId: X3, level: 0, kind: 'screw', entryIds: [def(e4), def(e5)] }),
      'terminals.invalidBridge',
    );
    const pins = entriesOf(s, X10).map((e) => e.id);
    expectReject(
      ed,
      T.createBridge({ stripId: X10, level: 1, kind: 'screw', entryIds: pins }),
      'terminals.stripKindMismatch',
    );
    const plate = def(
      entriesOf(s, X3).find((e) => e.kind === 'accessory' && e.accessory === 'partitionPlate'),
    );
    expectReject(
      ed,
      T.createBridge({ stripId: X3, level: 1, kind: 'screw', entryIds: [def(e4), plate.id] }),
      'terminals.entryKindMismatch',
    );
    roundtrip(ed, T.updateBridge(id, { kind: 'plugIn', entryIds: [def(e2), def(e3), def(e4)] }));
    expect(ed.getState().terminalBridges.get(id)?.kind).toBe('plugIn');
    roundtrip(ed, T.deleteBridge(id));
    expectReject(ed, T.deleteBridge(id), 'terminals.unknownBridge');
    expectReject(ed, T.updateBridge(id, { kind: 'screw' }), 'terminals.unknownBridge');
  });

  it('insertMissingAccessories ergänzt Abschlussplatte; Steckverbinder abgelehnt', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const dk4 = def([...s.terminalTypes.values()].find((t) => t.name === 'Durchgangsklemme 4 mm²'));
    const cs = must(ed.execute(T.createStrip({ kind: 'terminalStrip', device: owner(s) })));
    const strip = def(createdIds(cs, 'terminalStrip')[0]);
    must(
      ed.execute(
        T.addEntries(
          strip,
          [
            { kind: 'terminal', terminalTypeId: dk4.id },
            { kind: 'terminal', terminalTypeId: dk4.id },
          ],
          null,
        ),
      ),
    );
    roundtrip(ed, T.insertMissingAccessories(strip));
    expect(namesOf(ed.getState(), strip)).toContain('[endPlate]');
    expect(must(ed.execute(T.insertMissingAccessories(strip))).changes).toEqual([]);
    expectReject(ed, T.insertMissingAccessories(X10), 'terminals.stripKindMismatch');
  });
});

describe('Darstellungen', () => {
  it('placeStripSymbol: neue Klemme, vorhandene Klemme, neue Leiste', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const terminal = projectSymbolId(s, 'terminal');
    const base = {
      pageId: def(PAGE2),
      projectSymbolId: terminal,
      rotation: 0 as const,
      mirrored: false,
    };
    const cs = roundtrip(
      ed,
      T.placeStripSymbol({
        ...base,
        position: { x: 30_000, y: 4_000 },
        strip: { type: 'existing', stripId: X1 },
      }),
    );
    const placed = def(ed.getState().pageObjects.get(def(createdIds(cs, 'pageObject')[0])));
    const added = entryByName(ed.getState(), X1, '4');
    expect(placed.kind === 'symbol' && placed.stripAssignments).toEqual({
      c1: { entryId: added.id, level: 1 },
      c2: { entryId: added.id, level: 1 },
    });
    expect(placed.kind === 'symbol' && placed.deviceId).toBe(deviceOf(s, X1).id);

    const e2 = entryByName(s, X1, '2').id;
    roundtrip(
      ed,
      T.placeStripSymbol({
        ...base,
        position: { x: 32_000, y: 4_000 },
        strip: { type: 'existing', stripId: X1 },
        entries: [{ type: 'existing', entryId: e2 }],
      }),
    );
    expect(ed.getState().getStripEntryUsage(e2).length).toBeGreaterThan(2);

    const cs3 = roundtrip(
      ed,
      T.placeStripSymbol({
        ...base,
        position: { x: 34_000, y: 4_000 },
        strip: { type: 'new', kind: 'terminalStrip', device: owner(s) },
      }),
    );
    const fresh = def(createdIds(cs3, 'terminalStrip')[0]);
    expect(namesOf(ed.getState(), fresh)).toEqual(['[endBracket]', '1', '[endBracket]']);
    expectStripsValid(ed.getState());
  });

  it('placeStripSymbol: Fehlerfälle', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const base = {
      pageId: def(PAGE2),
      position: { x: 30_000, y: 4_000 },
      rotation: 0 as const,
      mirrored: false,
    };
    expectReject(
      ed,
      T.placeStripSymbol({
        ...base,
        projectSymbolId: projectSymbolId(s, 'coil.contactor'),
        strip: { type: 'existing', stripId: X1 },
      }),
      'terminals.notStripSymbol',
    );
    expectReject(
      ed,
      T.placeStripSymbol({
        ...base,
        projectSymbolId: projectSymbolId(s, 'socket.pin'),
        strip: { type: 'existing', stripId: X1 },
      }),
      'terminals.stripKindMismatch',
    );
    expectReject(
      ed,
      T.placeStripSymbol({
        ...base,
        projectSymbolId: projectSymbolId(s, 'terminal'),
        strip: { type: 'existing', stripId: X1 },
        entries: ['new', 'new'],
      }),
      'terminals.targetCountMismatch',
    );
    expectReject(
      ed,
      T.placeStripSymbol({
        ...base,
        projectSymbolId: projectSymbolId(s, 'terminal.double'),
        strip: { type: 'existing', stripId: X1 },
        entries: [{ type: 'existing', entryId: entryByName(s, X1, '1').id }],
      }),
      'terminals.tooFewLevels',
    );
    expectReject(
      ed,
      T.placeStripSymbol({
        ...base,
        projectSymbolId: projectSymbolId(s, 'terminal'),
        strip: { type: 'existing', stripId: X1 },
        entries: [{ type: 'existing', entryId: entryByName(s, X2, '1').id }],
      }),
      'terminals.unknownEntry',
    );
    expectReject(
      ed,
      T.placeStripSymbol({
        ...base,
        projectSymbolId: UNKNOWN,
        strip: { type: 'existing', stripId: X1 },
      }),
      'unknownSymbol',
    );
    expectReject(
      ed,
      T.placeStripSymbol({
        ...base,
        pageId: UNKNOWN,
        projectSymbolId: projectSymbolId(s, 'terminal'),
        strip: { type: 'existing', stripId: X1 },
      }),
      'unknownPage',
    );
  });

  it('assignStripSymbol lösen und neu zuordnen; adoptLooseTerminals', () => {
    const ed = tcEditor();
    const s = ed.getState();
    const rep = instanceOf(s, X1, '1').id;
    roundtrip(ed, T.assignStripSymbol(rep, null));
    const loose = ed.getState().pageObjects.get(rep);
    expect(loose?.kind === 'symbol' && loose.stripAssignments).toBeUndefined();
    expectReject(
      ed,
      T.assignStripSymbol(rep, { stripId: X10, entries: ['new'] }),
      'terminals.stripKindMismatch',
    );
    roundtrip(ed, T.assignStripSymbol(rep, { stripId: X2, entries: ['new'] }));
    const moved = ed.getState().pageObjects.get(rep);
    expect(moved?.kind === 'symbol' && moved.deviceId).toBe(deviceOf(s, X2).id);
    expect(namesOf(ed.getState(), X2)).toContain('5');
    must(ed.undo());

    // In Klemmenleiste übernehmen: Name aus den Ziffern des alten Kennzeichens (X1 → 1, in X2 belegt)
    roundtrip(ed, T.adoptLooseTerminals([rep], X2));
    const adopted = ed.getState().pageObjects.get(rep);
    expect(adopted?.kind === 'symbol' && adopted.deviceId).toBe(deviceOf(s, X2).id);
    expect(namesOf(ed.getState(), X2).filter((n) => !n.startsWith('['))).toEqual([
      '1',
      '2',
      '3',
      '4',
      'PE',
      '5',
    ]);
    expectReject(ed, T.adoptLooseTerminals([rep], X2), 'terminals.alreadyAssigned');
    const coil = def(
      symbolInstances(s).find((o) => o.symbolId === projectSymbolId(s, 'coil.contactor')),
    );
    expectReject(ed, T.adoptLooseTerminals([coil.id], X2), 'terminals.notStripSymbol');
    expectReject(ed, T.assignStripSymbol(UNKNOWN, null), 'unknownObject');
    expectStripsValid(ed.getState());
    expect(PAGE1).toBeDefined();
  });
});

describe('Klemmentypen', () => {
  const input: Omit<TerminalType, 'id'> = {
    name: 'Sicherungsklemme',
    description: '',
    functionKind: 'terminal',
    levelCount: 1,
    ratedCrossSection: 4_000,
    width: 820,
    color: 'RD',
    requiresEndPlate: true,
  };

  it('anlegen, ändern, löschen; Fehlerfälle', () => {
    const ed = tcEditor();
    const cs = roundtrip(ed, T.createTerminalType(input));
    const id = def(createdIds(cs, 'terminalType')[0]);
    expectReject(ed, T.createTerminalType(input), 'terminals.duplicateTypeName');
    expectReject(
      ed,
      T.createTerminalType({ ...input, name: 'Null', levelCount: 0 }),
      'terminals.invalidTerminalType',
    );
    roundtrip(ed, T.updateTerminalType(id, { levelCount: 2, description: 'neu' }));
    const used = def(
      [...ed.getState().terminalTypes.values()].find((t) => t.name === 'Durchgangsklemme 4 mm²'),
    );
    expectReject(ed, T.updateTerminalType(used.id, { levelCount: 2 }), 'terminals.typeInUse');
    expectReject(ed, T.updateTerminalType(id, { name: used.name }), 'terminals.duplicateTypeName');
    expectReject(ed, T.deleteTerminalType(used.id), 'terminals.typeInUse');
    roundtrip(ed, T.updateTerminalType(used.id, { color: 'BU' }));
    roundtrip(ed, T.deleteTerminalType(id));
    expectReject(ed, T.deleteTerminalType(id), 'terminals.unknownTerminalType');
    expectReject(ed, T.updateTerminalType(UNKNOWN, {}), 'terminals.unknownTerminalType');
  });
});
