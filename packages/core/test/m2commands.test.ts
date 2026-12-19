import { describe, expect, it } from 'vitest';
import type { Device, SymbolInstanceObject } from '../src/index';
import {
  BuiltinIds,
  assignDevice,
  createDevice,
  deleteDevices,
  deleteObjects,
  deleteProjectSymbols,
  deviceCommandFactories,
  placeSymbol,
  renumberDevices,
  setMainSymbol,
  updateDevice,
  updateLayer,
  updateProjectSymbolsFromLibrary,
  updateSymbolInstance,
  upsertProjectSymbol,
} from '../src/index';
import { testProjectSymbol, testSymbols } from '../src/test-support/index';
import { canon, def, must } from './helpers';
import {
  UNKNOWN_ID,
  deviceByCode,
  emptyEditor,
  expectInvalid,
  goldenEditor,
  place,
  roundtrip,
  symbolInstances,
} from './m2helpers';

describe('Platzieren (placeSymbol)', () => {
  it('3 Schließer ohne vorhandenes Betriebsmittel erhalten -K1, -K2, -K3', () => {
    const { editor, page } = emptyEditor();
    for (let i = 0; i < 3; i++) {
      roundtrip(editor, placeSymbol(place(page.id, testSymbols.contactNO, { type: 'new' })));
    }
    const codes = [...editor.getState().devices.values()].map((d) => d.productCode).sort();
    expect(codes).toEqual(['K1', 'K2', 'K3']);
    expect(editor.getState().projectSymbols.size).toBe(1);
    expect(symbolInstances(editor.getState()).every((i) => i.role === 'secondary')).toBe(true);
  });

  it('Spule an vorhandenem -K1 wird main, zweite Spule secondary', () => {
    const { editor, page } = emptyEditor();
    must(
      editor.execute(
        createDevice({
          functionNodeId: null,
          locationNodeId: null,
          productCode: 'K1',
          description: '',
          properties: {},
        }),
      ),
    );
    const k1 = deviceByCode(editor.getState(), 'K1');
    const input = place(page.id, testSymbols.coil, { type: 'existing', deviceId: k1.id });
    roundtrip(editor, placeSymbol(input));
    roundtrip(editor, placeSymbol(input));
    const roles = symbolInstances(editor.getState())
      .sort((a, b) => a.z - b.z)
      .map((i) => i.role);
    expect(roles).toEqual(['main', 'secondary']);
  });

  it('Rolle main erzwingen ersetzt das bisherige Hauptsymbol', () => {
    const { editor, page } = emptyEditor();
    must(editor.execute(placeSymbol(place(page.id, testSymbols.coil, { type: 'new' }))));
    const k1 = deviceByCode(editor.getState(), 'K1');
    roundtrip(
      editor,
      placeSymbol(
        place(page.id, testSymbols.coil, { type: 'existing', deviceId: k1.id }, { role: 'main' }),
      ),
    );
    expect(symbolInstances(editor.getState()).filter((i) => i.role === 'main')).toHaveLength(1);
  });

  it('rundet Positionen, nutzt Standardlayer symbols und z oben', () => {
    const { editor, page } = emptyEditor();
    const input = place(page.id, testSymbols.contactNO, { type: 'new' });
    const cs = roundtrip(
      editor,
      placeSymbol({
        ...input,
        placement: { position: { x: 123.6, y: 99.4 }, rotation: 90_000, mirrored: true },
      }),
    );
    const inst = def(
      cs.changes.find((c) => c.kind === 'pageObject')?.after as SymbolInstanceObject | null,
    );
    expect(inst.position).toEqual({ x: 124, y: 99 });
    expect(inst.layerId).toBe(BuiltinIds.layers.symbols);
    expect(inst.rotation).toBe(90_000);
    expect(inst.mirrored).toBe(true);
    must(editor.execute(placeSymbol(input)));
    const zs = symbolInstances(editor.getState())
      .sort((a, b) => a.z - b.z)
      .map((i) => i.z);
    expect(zs[1]).toBeGreaterThan(zs[0] ?? 0);
  });

  it('übernimmt Struktur der Seite; Auto-BMK zählt je Struktur', () => {
    const editor = goldenEditor();
    const page = def([...editor.getState().pages.values()][0]);
    const cs = roundtrip(editor, placeSymbol(place(page.id, testSymbols.coil, { type: 'new' })));
    const dev = def(cs.changes.find((c) => c.kind === 'device')?.after as Device | null);
    expect(dev.productCode).toBe('K3');
    expect(dev.functionNodeId).toBe(page.functionNodeId);
    expect(dev.locationNodeId).toBe(page.locationNodeId);
  });

  it('autoAssignOnPlace aus: Kennzeichen bleibt leer', () => {
    const { editor, page } = emptyEditor('off');
    const s = editor.getState().settings;
    must(
      editor.execute({
        labelKey: 'test.settings',
        prepare: () => ({
          ok: true,
          value: {
            changes: [
              {
                kind: 'settings',
                id: 'settings',
                before: s,
                after: { ...s, designation: { ...s.designation, autoAssignOnPlace: false } },
              },
            ],
          },
        }),
      }),
    );
    must(editor.execute(placeSymbol(place(page.id, testSymbols.coil, { type: 'new' }))));
    expect([...editor.getState().devices.values()][0]?.productCode).toBe('');
  });

  it('Fehlerfälle ändern nichts', () => {
    const { editor, page } = emptyEditor();
    expectInvalid(
      editor,
      placeSymbol(place(UNKNOWN_ID, testSymbols.coil, { type: 'new' })),
      'unknownPage',
    );
    expectInvalid(
      editor,
      placeSymbol(place(page.id, testSymbols.contactNO, { type: 'none' })),
      'deviceRequired',
    );
    expectInvalid(
      editor,
      placeSymbol(place(page.id, testSymbols.coil, { type: 'existing', deviceId: UNKNOWN_ID })),
      'unknownDevice',
    );
    expectInvalid(
      editor,
      placeSymbol({
        ...place(page.id, testSymbols.coil, { type: 'new' }),
        source: { type: 'project', projectSymbolId: UNKNOWN_ID },
      }),
      'unknownSymbol',
    );
    must(editor.execute(updateLayer(BuiltinIds.layers.symbols, { locked: true })));
    expectInvalid(
      editor,
      placeSymbol(place(page.id, testSymbols.coil, { type: 'new' })),
      'layerLocked',
    );
    must(editor.undo());
    must(
      editor.execute(
        placeSymbol(place(page.id, testSymbols.coil, { type: 'new', productCode: 'K1' })),
      ),
    );
    expectInvalid(
      editor,
      placeSymbol(place(page.id, testSymbols.coil, { type: 'new', productCode: 'K1' })),
      'duplicateDesignation',
    );
  });

  it('Erde ohne Betriebsmittel', () => {
    const { editor, page } = emptyEditor();
    roundtrip(editor, placeSymbol(place(page.id, testSymbols.earth, { type: 'none' })));
    expect(editor.getState().devices.size).toBe(0);
  });
});

describe('Betriebsmittel-Commands', () => {
  it('updateDevice: Felder ändern, Kennzeichen-Konflikt, Fehler', () => {
    const editor = goldenEditor();
    const q1 = deviceByCode(editor.getState(), 'Q1');
    roundtrip(editor, updateDevice(q1.id, { description: 'Neu', properties: { remark: 'x' } }));
    roundtrip(editor, updateDevice(q1.id, { productCode: 'Q7' }));
    expectInvalid(editor, updateDevice(q1.id, { productCode: 'K1' }), 'duplicateDesignation');
    expectInvalid(editor, updateDevice(UNKNOWN_ID, {}), 'unknownDevice');
    expectInvalid(
      editor,
      updateDevice(q1.id, { functionNodeId: UNKNOWN_ID }),
      'unknownStructureNode',
    );
  });

  it('deleteDevices entfernt alle Darstellungen; Undo stellt sie wieder her', () => {
    const editor = goldenEditor();
    const k1 = deviceByCode(editor.getState(), 'K1');
    expect(editor.getState().getDeviceObjectIds(k1.id)).toHaveLength(3);
    const before = canon(editor.getState());
    const cs = must(editor.execute(deleteDevices([k1.id])));
    expect(cs.changes).toHaveLength(4);
    expect(editor.getState().getDeviceObjectIds(k1.id)).toHaveLength(0);
    must(editor.undo());
    expect(canon(editor.getState())).toBe(before);
    roundtrip(editor, deleteDevices([k1.id]));
    expectInvalid(editor, deleteDevices([UNKNOWN_ID]), 'unknownDevice');
  });

  it('deleteObjects lässt Betriebsmittel bestehen', () => {
    const editor = goldenEditor();
    const k1 = deviceByCode(editor.getState(), 'K1');
    must(editor.execute(deleteObjects([...editor.getState().getDeviceObjectIds(k1.id)])));
    expect(editor.getState().devices.has(k1.id)).toBe(true);
    expect(editor.getState().getDeviceObjectIds(k1.id)).toHaveLength(0);
  });

  it('assignDevice: bestehendes, neues, ohne Betriebsmittel; Rollen', () => {
    const editor = goldenEditor();
    const s = editor.getState();
    const k1 = deviceByCode(s, 'K1');
    const q1 = deviceByCode(s, 'Q1');
    const coil = def(symbolInstances(s).find((i) => i.deviceId === k1.id && i.role === 'main'));
    const contact = def(
      symbolInstances(s).find((i) => i.deviceId === k1.id && i.role === 'secondary'),
    );
    roundtrip(editor, assignDevice([coil.id], { type: 'existing', deviceId: q1.id }));
    expect(editor.getState().pageObjects.get(coil.id)).toMatchObject({
      deviceId: q1.id,
      role: 'main',
    });
    const cs = roundtrip(editor, assignDevice([contact.id], { type: 'new' }));
    expect(cs.changes.some((c) => c.kind === 'device')).toBe(true);
    expectInvalid(editor, assignDevice([contact.id], { type: 'none' }), 'deviceRequired');
    const earth = def(symbolInstances(s).find((i) => i.deviceId === null));
    expectInvalid(
      editor,
      assignDevice([earth.id], { type: 'existing', deviceId: UNKNOWN_ID }),
      'unknownDevice',
    );
    roundtrip(editor, assignDevice([earth.id], { type: 'existing', deviceId: q1.id }));
    expectInvalid(editor, assignDevice([coil.id, UNKNOWN_ID], { type: 'none' }), 'unknownObject');
  });

  it('setMainSymbol tauscht die Rollen', () => {
    const editor = goldenEditor();
    const s = editor.getState();
    const k1 = deviceByCode(s, 'K1');
    const contact = def(
      symbolInstances(s).find((i) => i.deviceId === k1.id && i.role === 'secondary'),
    );
    roundtrip(editor, setMainSymbol(contact.id));
    const roles = symbolInstances(editor.getState())
      .filter((i) => i.deviceId === k1.id)
      .map((i) => i.role)
      .sort();
    expect(roles).toEqual(['main', 'secondary', 'secondary']);
    const earth = def(symbolInstances(s).find((i) => i.deviceId === null));
    expectInvalid(editor, setMainSymbol(earth.id), 'noDevice');
    expectInvalid(editor, setMainSymbol(UNKNOWN_ID), 'unknownObject');
  });

  it('updateSymbolInstance: Anschlussnamen, Textlagen, Rolle, Layer', () => {
    const editor = goldenEditor();
    const s = editor.getState();
    const k1 = deviceByCode(s, 'K1');
    const contact = def(
      symbolInstances(s).find((i) => i.deviceId === k1.id && i.role === 'secondary'),
    );
    roundtrip(
      editor,
      updateSymbolInstance(contact.id, { connectionNames: { c1: '31', c2: '32' } }),
    );
    roundtrip(
      editor,
      updateSymbolInstance(contact.id, {
        textPlacements: { designation: { offset: { x: 10.4, y: 0 }, visible: false } },
      }),
    );
    expect(editor.getState().pageObjects.get(contact.id)).toMatchObject({
      textPlacements: { designation: { offset: { x: 10, y: 0 }, visible: false } },
    });
    roundtrip(editor, updateSymbolInstance(contact.id, { role: 'main' }));
    expectInvalid(
      editor,
      updateSymbolInstance(contact.id, { connectionNames: { zz: '1' } }),
      'unknownConnection',
    );
    expectInvalid(
      editor,
      updateSymbolInstance(contact.id, {
        textPlacements: { zz: { offset: { x: 0, y: 0 }, visible: true } },
      }),
      'unknownTextSlot',
    );
    expectInvalid(
      editor,
      updateSymbolInstance(contact.id, { layerId: UNKNOWN_ID }),
      'unknownLayer',
    );
  });

  it('renumberDevices: Reihenfolge Seite, y, x; ohne Darstellung bleibt unverändert', () => {
    const { editor, page } = emptyEditor();
    const at = (x: number, y: number, code: string) => ({
      ...place(page.id, testSymbols.contactNO, { type: 'new', productCode: code }),
      placement: { position: { x, y }, rotation: 0 as const, mirrored: false },
    });
    must(editor.execute(placeSymbol(at(8000, 4000, 'K9'))));
    must(editor.execute(placeSymbol(at(4000, 4000, 'K8'))));
    must(editor.execute(placeSymbol(at(4000, 2000, 'K7'))));
    must(
      editor.execute(
        createDevice({
          functionNodeId: null,
          locationNodeId: null,
          productCode: 'K5',
          description: '',
          properties: {},
        }),
      ),
    );
    const all = [...editor.getState().devices.values()].map((d) => d.id);
    roundtrip(editor, renumberDevices(all));
    const state = editor.getState();
    const byPos = symbolInstances(state)
      .map((i) => ({
        x: i.position.x,
        y: i.position.y,
        code: state.devices.get(i.deviceId ?? '')?.productCode,
      }))
      .sort((a, b) => a.y - b.y || a.x - b.x);
    expect(byPos.map((b) => b.code)).toEqual(['K1', 'K2', 'K3']);
    expect(deviceByCode(state, 'K5').id).toBeDefined();
    expectInvalid(editor, renumberDevices([UNKNOWN_ID]), 'unknownDevice');
  });

  it('deviceCommandFactories enthält alle Fabriken des Contracts', () => {
    expect(Object.keys(deviceCommandFactories).sort()).toEqual(
      [
        'assignDevice',
        'createDevice',
        'deleteDevices',
        'deleteProjectSymbols',
        'duplicateObjects',
        'pasteObjects',
        'placeSymbol',
        'renumberDevices',
        'setMainSymbol',
        'transformObjects',
        'updateDevice',
        'updateProjectSymbolsFromLibrary',
        'updateSymbolInstance',
        'upsertProjectSymbol',
      ].sort(),
    );
  });
});

describe('Projektsymbole', () => {
  it('upsert: ersetzen entfernt verwaiste Überschreibungen, neu anlegen, doppelte Herkunft', () => {
    const editor = goldenEditor();
    const s = editor.getState();
    const ps = def(
      [...s.projectSymbols.values()].find((p) => p.definition.key === testSymbols.contactNO.key),
    );
    const inst = def(
      symbolInstances(s).find(
        (i) => i.symbolId === ps.id && Object.keys(i.connectionNames).length > 0,
      ),
    );
    const reduced = {
      ...ps,
      definition: {
        ...ps.definition,
        revision: 2,
        connections: ps.definition.connections.filter((c) => c.id === 'c1'),
      },
    };
    roundtrip(editor, upsertProjectSymbol(reduced));
    expect(editor.getState().pageObjects.get(inst.id)).toMatchObject({
      connectionNames: { c1: '13' },
    });
    const fresh = {
      ...testProjectSymbol(
        { ...testSymbols.terminal, key: 'mine' },
        '00000000-0000-4000-8000-0000000000aa',
      ),
      libraryId: 'project',
      libraryVersion: '',
    };
    roundtrip(editor, upsertProjectSymbol(fresh));
    expectInvalid(
      editor,
      upsertProjectSymbol({ ...fresh, id: '00000000-0000-4000-8000-0000000000ab' }),
    );
  });

  it('deleteProjectSymbols nur unbenutzte; updateProjectSymbolsFromLibrary', () => {
    const editor = goldenEditor();
    const s = editor.getState();
    const used = def(
      [...s.projectSymbols.values()].find((p) => p.definition.key === testSymbols.coil.key),
    );
    const unused = def(
      [...s.projectSymbols.values()].find((p) => p.definition.key === testSymbols.terminal.key),
    );
    expectInvalid(editor, deleteProjectSymbols([used.id]), 'symbolInUse');
    roundtrip(editor, deleteProjectSymbols([unused.id]));
    roundtrip(
      editor,
      updateProjectSymbolsFromLibrary([
        {
          projectSymbolId: used.id,
          libraryVersion: '1.1.0',
          definition: { ...used.definition, revision: 2 },
        },
      ]),
    );
    expect(editor.getState().projectSymbols.get(used.id)?.libraryVersion).toBe('1.1.0');
    expectInvalid(
      editor,
      updateProjectSymbolsFromLibrary([
        {
          projectSymbolId: used.id,
          libraryVersion: '1.2.0',
          definition: { ...used.definition, key: 'other' },
        },
      ]),
      'symbolKeyMismatch',
    );
    expectInvalid(editor, deleteProjectSymbols([UNKNOWN_ID]), 'unknownSymbol');
  });
});
