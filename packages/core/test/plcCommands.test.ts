import { describe, expect, it } from 'vitest';
import type { DocumentState, EntityId, PlcChannelInput, SymbolInstanceObject } from '../src/index';
import {
  addChannels,
  addNode,
  assignAddresses,
  assignDevice,
  buildPlcTree,
  computeCrossReferences,
  copyToClipboard,
  createCable,
  createCrossReferenceEngine,
  createModule,
  createNetwork,
  createPage,
  createPropertyEditCommand,
  createStation,
  createSymbolLayoutResolver,
  createdEntityIds,
  buildPropertySheet,
  deleteChannels,
  deleteDevices,
  deleteModule,
  deleteNetwork,
  deleteObjects,
  deleteStation,
  duplicateObjects,
  duplicatePage,
  pasteObjects,
  placePlcSymbol,
  removeNode,
  resolveSymbolTextValues,
  createStateDesignationFormatter,
  setMainSymbol,
  updateChannels,
  updateModule,
  updateNetwork,
  updateNode,
  updateProjectSymbolsFromLibrary,
  updateStation,
  updateSymbolInstance,
} from '../src/index';
import { plcTestSymbols, testProjectSymbol } from '../src/test-support/index';
import { canon, def, must } from './helpers';
import {
  channelOf,
  expectReason,
  ids,
  instanceOf,
  moduleOf,
  plcEditor,
  symbolId,
  viewOf,
} from './plcHelpers';

const digital = (name: string, terminal: string): PlcChannelInput => ({
  name,
  signalType: 'digitalInput',
  address: null,
  tagName: '',
  comment: '',
  signal: '',
  terminals: [terminal],
});
const analog = (name: string): PlcChannelInput => ({
  ...digital(name, `${name}+`),
  signalType: 'analogInput',
  terminals: [`${name}+`, `${name}-`],
});

const deviceOf = (state: DocumentState, code: string): EntityId => moduleOf(state, code).deviceId;

/** Alle Darstellungen mit Kanalzuordnung. */
const assigned = (state: DocumentState): SymbolInstanceObject[] =>
  [...state.pageObjects.values()].filter(
    (o): o is SymbolInstanceObject => o.kind === 'symbol' && o.channelAssignments !== undefined,
  );

const moduleChannels = (state: DocumentState, moduleId: EntityId) =>
  state.getPlcChannelIds(moduleId).map((id) => def(state.plcChannels.get(id)));

const newModule = (channels: readonly PlcChannelInput[]) => ({
  device: { functionNodeId: null, locationNodeId: null },
  stationId: null,
  rack: 0,
  slot: 1,
  typeLabel: 'Test',
  channels,
});

describe('Adressvergabe (Abnahme 5)', () => {
  it('8 DI + 2 AI ab Byte 1 → 1.0–1.7, Worte ab Byte 2 und 4', () => {
    const editor = plcEditor();
    const channels = [
      ...Array.from({ length: 8 }, (_, i) => digital(String(i), String(i + 1))),
      analog('a'),
      analog('b'),
    ];
    const cs = must(
      editor.execute(createModule({ ...newModule(channels), startBytes: { input: 1, output: 0 } })),
    );
    const id = def(createdEntityIds(cs, 'plcModule')[0]);
    expect(moduleChannels(editor.getState(), id).map((c) => c.address)).toEqual([
      ...Array.from({ length: 8 }, (_, bit) => ({ byte: 1, bit })),
      { byte: 2, bit: null },
      { byte: 4, bit: null },
    ]);
  });

  it('ungerade Folge rundet auf; Grenzen; null lässt den Bereich unverändert', () => {
    const editor = plcEditor();
    const channels = [
      ...Array.from({ length: 9 }, (_, i) => digital(String(i), String(i + 1))),
      analog('a'),
    ];
    const cs = must(editor.execute(createModule(newModule(channels))));
    const id = def(createdEntityIds(cs, 'plcModule')[0]);
    must(editor.execute(assignAddresses(id, { input: 1, output: null })));
    expect(moduleChannels(editor.getState(), id).at(-1)?.address).toEqual({ byte: 4, bit: null });
    for (const input of [-1, 65_535, 65_536]) {
      expectReason(editor, assignAddresses(id, { input, output: null }), 'plc.addressRange');
    }
    const before = canon(editor.getState());
    must(editor.execute(assignAddresses(id, { input: null, output: 7 })));
    expect(canon(editor.getState())).toBe(before);
  });
});

describe('Stationen, Baugruppen, Kanäle', () => {
  it('Station anlegen, ändern, löschen: Baugruppen bleiben, dezentrale werden eigenständig', () => {
    const editor = plcEditor();
    expectReason(
      editor,
      createStation({ name: 'SPS1', description: '', controllerId: null }),
      'plc.duplicateName',
    );
    expectReason(
      editor,
      createStation({ name: 'X', description: '', controllerId: ids.stations.Feld1 }),
      'plc.controllerDepth',
    );
    expectReason(
      editor,
      updateStation(ids.stations.SPS1, { controllerId: ids.stations.SPS1 }),
      'plc.selfController',
    );
    expectReason(
      editor,
      createStation({ name: ' X', description: '', controllerId: null }),
      'plc.invalidStation',
    );
    must(editor.execute(updateStation(ids.stations.Feld1, { description: 'neu' })));
    must(editor.execute(deleteStation(ids.stations.SPS1)));
    const state = editor.getState();
    expect(state.plcStations.get(ids.stations.Feld1)?.controllerId).toBeNull();
    expect(moduleOf(state, 'A2').stationId).toBeNull();
    must(editor.undo());
    expect(moduleOf(editor.getState(), 'A2').stationId).toBe(ids.stations.SPS1);
  });

  it('Baugruppe auf vorhandenem Gerät; doppelt, Leiste und Kabel werden abgelehnt', () => {
    const editor = plcEditor();
    const state = editor.getState();
    const on = (existingDeviceId: EntityId) =>
      createModule({ ...newModule([]), device: { existingDeviceId } });
    expectReason(editor, on(deviceOf(state, 'A2')), 'plc.deviceHasOwner');
    expectReason(editor, on(def(ids.devices['X3'])), 'plc.deviceHasOwner');
    expectReason(
      editor,
      createCable({
        device: { existingDeviceId: deviceOf(state, 'A2') },
        cableTypeId: null,
        length: null,
      }),
      'cables.deviceHasOwner',
    );
    must(editor.execute(on(def(ids.devices['K2']))));
    must(editor.execute(updateModule(moduleOf(state, 'A2').id, { slot: 9 })));
    expectReason(
      editor,
      updateModule(moduleOf(state, 'A2').id, { rack: 999 }),
      'plc.invalidModule',
    );
  });

  it('Kanäle ergänzen; doppelte Namen und Anschlüsse; neue Anschlussnamen wandern ans Symbol', () => {
    const editor = plcEditor();
    const state = editor.getState();
    const id = moduleOf(state, 'A2').id;
    expectReason(editor, addChannels(id, [digital('0', '90')]), 'plc.duplicateChannelName');
    expectReason(editor, addChannels(id, [digital('90', '1')]), 'plc.duplicateTerminal');
    must(editor.execute(addChannels(id, [digital('8', '9')])));
    expect(moduleChannels(editor.getState(), id).at(-1)?.sortIndex).toBe(90);

    // Tausch zweier Anschlüsse in einem Schritt
    const a = channelOf(state, 'A2:0');
    const b = channelOf(state, 'A2:1');
    must(
      editor.execute(
        updateChannels([
          { id: a.id, patch: { terminals: ['2'] } },
          { id: b.id, patch: { terminals: ['1'] } },
        ]),
      ),
    );
    expect(viewOf(editor.getState(), 'A2:0').connectionNames).toEqual({ c1: '2' });
    expect(viewOf(editor.getState(), 'A2:1').connectionNames).toEqual({ c1: '1' });

    expectReason(
      editor,
      updateChannels([{ id: a.id, patch: { signalType: 'digitalOutput' } }]),
      'plc.channelInUse',
    );
    expectReason(
      editor,
      updateChannels([{ id: a.id, patch: { terminals: ['x', 'y'] } }]),
      'plc.channelInUse',
    );
    // Reservekanal: Breitenwechsel verwirft die Adresse
    const spare = channelOf(state, 'A2:5');
    must(editor.execute(updateChannels([{ id: spare.id, patch: { signalType: 'analogInput' } }])));
    expect(editor.getState().plcChannels.get(spare.id)?.address).toBeNull();
  });

  it('Kanäle löschen: Darstellungen verlieren die Zuordnung', () => {
    const editor = plcEditor();
    const state = editor.getState();
    const view = viewOf(state, 'A2:0');
    must(editor.execute(deleteChannels([channelOf(state, 'A2:0').id])));
    const o = instanceOf(editor.getState(), view.id);
    expect(o.channelAssignments).toBeUndefined();
    expect(o.connectionNames).toEqual({});
  });

  it('Baugruppe löschen mit und ohne Betriebsmittel', () => {
    const editor = plcEditor();
    const state = editor.getState();
    const view = viewOf(state, 'A2:0');
    must(editor.execute(deleteModule(moduleOf(state, 'A2').id, { keepDevice: true })));
    expect(editor.getState().devices.has(view.deviceId ?? '')).toBe(true);
    expect(instanceOf(editor.getState(), view.id).channelAssignments).toBeUndefined();
    must(editor.undo());
    must(editor.execute(deleteModule(moduleOf(state, 'A2').id, { keepDevice: false })));
    expect(editor.getState().devices.has(view.deviceId ?? '')).toBe(false);
    expect(editor.getState().pageObjects.has(view.id)).toBe(false);
    expect(editor.getState().plcChannels.size).toBe(14);
  });

  it('Device löschen → Baugruppe, Kanäle und Teilnahmen (auch Teilnehmer ohne Baugruppe)', () => {
    const editor = plcEditor();
    const state = editor.getState();
    must(
      editor.execute(
        addNode({
          networkId: ids.network,
          deviceId: def(ids.devices['K2']),
          address: '3',
          nodeName: '',
        }),
      ),
    );
    const before = canon(editor.getState());
    must(
      editor.execute(
        deleteDevices([deviceOf(state, 'A1'), deviceOf(state, 'A2'), def(ids.devices['K2'])]),
      ),
    );
    const after = editor.getState();
    expect(after.plcModules.size).toBe(3);
    expect(after.plcChannels.size).toBe(14);
    expect(after.busNodes.size).toBe(1);
    must(editor.undo());
    expect(canon(editor.getState())).toBe(before);
  });
});

describe('Netzwerke und Teilnehmer', () => {
  it('anlegen, ändern, entfernen, löschen', () => {
    const editor = plcEditor();
    const state = editor.getState();
    expectReason(
      editor,
      createNetwork({ name: 'Feldbus1', protocol: '', description: '' }),
      'plc.duplicateName',
    );
    expectReason(
      editor,
      addNode({
        networkId: ids.network,
        deviceId: deviceOf(state, 'A1'),
        address: '',
        nodeName: '',
      }),
      'plc.duplicateNode',
    );
    const node = def(state.getBusNodeIds(ids.network)[0]);
    must(editor.execute(updateNode(node, { address: '7' })));
    must(editor.execute(updateNetwork(ids.network, { protocol: 'X' })));
    must(editor.execute(removeNode(node)));
    expectReason(editor, removeNode(node), 'plc.unknownNode');
    must(editor.execute(deleteNetwork(ids.network)));
    expect(editor.getState().busNodes.size).toBe(0);
    expect(editor.getState().devices.size).toBe(state.devices.size);
  });
});

describe('Zwischenablage und Seite duplizieren (ADR 0039)', () => {
  const paste = (designation: 'keep' | 'renumber', projectId: string) => {
    const editor = plcEditor();
    const state = editor.getState();
    const view = viewOf(state, 'A2:0');
    const payload = copyToClipboard(state, [view.id], 'p1');
    const cs = must(
      editor.execute(
        pasteObjects(payload, {
          targetPageId: ids.page,
          position: { x: 4_000, y: 24_000 },
          designation,
          projectId,
        }),
      ),
    );
    const o = instanceOf(editor.getState(), def(createdEntityIds(cs, 'pageObject')[0]));
    return { o, view };
  };

  it('keep im selben Projekt behält die Zuordnung', () => {
    const { o, view } = paste('keep', 'p1');
    expect(o.channelAssignments).toEqual(view.channelAssignments);
    expect(o.deviceId).toBe(view.deviceId);
  });

  it.each([
    ['renumber', 'p1'],
    ['keep', 'p2'],
    ['renumber', 'p2'],
  ] as const)('%s nach %s → loses Symbol', (designation, projectId) => {
    const { o } = paste(designation, projectId);
    expect(o.channelAssignments).toBeUndefined();
    expect(o.connectionNames).toEqual({});
  });

  it('Einfügen in ein fremdes Projekt ohne Baugruppe', () => {
    const source = plcEditor().getState();
    const payload = copyToClipboard(source, [viewOf(source, 'A4:0').id], 'p1');
    const editor = plcEditor();
    must(editor.execute(deleteModule(moduleOf(source, 'A4').id, { keepDevice: false })));
    must(
      editor.execute(
        pasteObjects(payload, {
          targetPageId: ids.page,
          position: { x: 4_000, y: 24_000 },
          designation: 'keep',
          projectId: 'p2',
        }),
      ),
    );
    expect(assigned(editor.getState())).toHaveLength(4);
  });

  it('Ausschneiden und Einfügen mit keep stellt die Zuordnung wieder her', () => {
    const editor = plcEditor();
    const state = editor.getState();
    const view = viewOf(state, 'A2:0');
    const payload = copyToClipboard(state, [view.id], 'p1');
    must(editor.execute(deleteObjects([view.id])));
    must(
      editor.execute(
        pasteObjects(payload, {
          targetPageId: ids.page,
          position: payload.anchor,
          designation: 'keep',
          projectId: 'p1',
        }),
      ),
    );
    expect(viewOf(editor.getState(), 'A2:0').deviceId).toBe(view.deviceId);
  });

  it('Duplizieren: keep behält, renumber löst', () => {
    for (const designation of ['keep', 'renumber'] as const) {
      const editor = plcEditor();
      const view = viewOf(editor.getState(), 'A2:0');
      must(editor.execute(duplicateObjects([view.id], { x: 0, y: 2_000 }, { designation })));
      expect(
        editor.getState().getPlcChannelUsage(channelOf(editor.getState(), 'A2:0').id),
      ).toHaveLength(designation === 'keep' ? 2 : 1);
    }
  });

  it('Seite duplizieren: Kopien sind lose Symbole', () => {
    const editor = plcEditor();
    must(editor.execute(duplicatePage(ids.page)));
    expect(assigned(editor.getState())).toHaveLength(5);
  });
});

describe('Vorhandene Befehle an Kanalsymbolen', () => {
  it('Umhängen löst die Zuordnung; Hauptsymbol und Anschlussnamen sind gesperrt', () => {
    const editor = plcEditor();
    const state = editor.getState();
    const view = viewOf(state, 'A2:0');
    expectReason(editor, setMainSymbol(view.id), 'roleNotAllowed');
    expectReason(editor, updateSymbolInstance(view.id, { role: 'main' }), 'roleNotAllowed');
    expectReason(
      editor,
      updateSymbolInstance(view.id, { connectionNames: { c1: '9' } }),
      'plc.namesFromChannel',
    );
    must(editor.execute(updateSymbolInstance(view.id, { connectionNames: { c1: '1' } })));
    must(editor.execute(createPage()));
    must(editor.execute(assignDevice([view.id], { type: 'new' })));
    expect(instanceOf(editor.getState(), view.id).channelAssignments).toBeUndefined();
  });

  it('geänderte Symboldefinition mit anderen Slots löst die Zuordnung', () => {
    const editor = plcEditor();
    const state = editor.getState();
    const view = viewOf(state, 'A2:0');
    const two = {
      ...plcTestSymbols.digitalInput,
      connections: testProjectSymbol(plcTestSymbols.analogInput, view.symbolId).definition
        .connections,
    };
    must(
      editor.execute(
        updateProjectSymbolsFromLibrary([
          { projectSymbolId: symbolId(state, 'plc.di'), libraryVersion: '1.1.0', definition: two },
        ]),
      ),
    );
    expect(instanceOf(editor.getState(), view.id).channelAssignments).toBeUndefined();
  });
});

describe('Eigenschaften', () => {
  const context = (state: DocumentState) => ({
    formatDesignation: createStateDesignationFormatter(state),
  });
  const sheet = (state: DocumentState, id: EntityId) =>
    buildPropertySheet(state, { type: 'objects', ids: [id] }, context(state));
  const fields = (state: DocumentState, id: EntityId) =>
    new Map(sheet(state, id).groups.flatMap((g) => g.fields.map((f) => [f.key, f] as const)));
  const edit = (objectId: EntityId, key: string, value: string | number) =>
    must(createPropertyEditCommand({ type: 'objects', ids: [objectId] }, [{ key, value }]));

  it('Gruppen „SPS-Kanal“ und „Baugruppe“ mit Schreibschutz', () => {
    const state = plcEditor().getState();
    const view = viewOf(state, 'A2:0');
    expect(sheet(state, view.id).groups.map((g) => g.id)).toEqual(
      expect.arrayContaining(['plcModule', 'plcChannel']),
    );
    const f = fields(state, view.id);
    expect(f.get('plcChannel.address')).toMatchObject({ value: 'E0.0', readOnly: false });
    for (const key of ['plcChannel.module', 'plcChannel.name', 'plcChannel.signalType']) {
      expect(f.get(key)?.readOnly).toBe(true);
    }
    expect(f.get('symbol.connectionName.c1')?.readOnly).toBe(true);
    expect(f.get('plcModule.slot')?.value).toBe(2);
  });

  it('ändert Kanal und Baugruppe; Adressfehler', () => {
    const editor = plcEditor();
    const view = viewOf(editor.getState(), 'A2:0');
    must(editor.execute(edit(view.id, 'plcChannel.address', '%IX9.3')));
    must(editor.execute(edit(view.id, 'plcChannel.tagName', 'Neu')));
    must(editor.execute(edit(view.id, 'plcChannel.comment', 'Kommentar')));
    must(editor.execute(edit(view.id, 'plcChannel.signal', '230 V AC')));
    must(editor.execute(edit(view.id, 'plcModule.rack', 3)));
    must(editor.execute(edit(view.id, 'plcModule.station', '')));
    must(editor.execute(edit(view.id, 'plcModule.typeLabel', 'Typ')));
    const state = editor.getState();
    expect(channelOf(state, 'A2:0')).toMatchObject({
      address: { byte: 9, bit: 3 },
      tagName: 'Neu',
      comment: 'Kommentar',
      signal: '230 V AC',
    });
    expect(moduleOf(state, 'A2')).toMatchObject({ rack: 3, stationId: null, typeLabel: 'Typ' });
    expectReason(editor, edit(view.id, 'plcChannel.address', 'X'), 'plc.address.syntax');
    expectReason(editor, edit(view.id, 'plcChannel.address', 'A0.0'), 'plc.address.kindMismatch');
    expectReason(editor, edit(view.id, 'symbol.connectionName.c1', '7'), 'plc.namesFromChannel');
    expectReason(editor, edit(view.id, 'symbol.role', 'main'), 'roleNotAllowed');
    must(editor.execute(edit(view.id, 'plcChannel.address', '')));
    expect(channelOf(editor.getState(), 'A2:0').address).toBeNull();
  });

  it('Gerätefenster zeigt und ändert die Baugruppe', () => {
    const editor = plcEditor();
    const state = editor.getState();
    const id = deviceOf(state, 'A1');
    const groups = buildPropertySheet(state, { type: 'device', id }, context(state)).groups;
    expect(groups.map((g) => g.id)).toContain('plcModule');
    must(
      editor.execute(
        must(
          createPropertyEditCommand({ type: 'device', id }, [{ key: 'plcModule.slot', value: 7 }]),
        ),
      ),
    );
    expect(moduleOf(editor.getState(), 'A1').slot).toBe(7);
  });
});

describe('Symboltexte, Navigator, Querverweise', () => {
  const textSymbol = {
    ...plcTestSymbols.digitalInput,
    textSlots: (['address', 'tagName', 'comment'] as const).map((field, i) => ({
      key: field,
      source: `plc.${field}.1` as const,
      position: { x: 0, y: i * 300 },
      height: 250,
      rotation: 0,
      hAlign: 'left' as const,
      vAlign: 'middle' as const,
      keepUpright: true,
    })),
  };

  it('plc.<Feld>.<n> in Projektschreibweise; Zwischenspeicher folgt dem Kanal', () => {
    const editor = plcEditor();
    const view = viewOf(editor.getState(), 'A2:0');
    must(
      editor.execute(
        updateProjectSymbolsFromLibrary([
          { projectSymbolId: view.symbolId, libraryVersion: '1.1.0', definition: textSymbol },
        ]),
      ),
    );
    const resolve = createSymbolLayoutResolver(() => editor.getState(), {
      measureLine: (t, h) => t.length * h,
      lineSpacing: 1.2,
    });
    const values = (o = instanceOf(editor.getState(), view.id)) => {
      const state = editor.getState();
      return resolveSymbolTextValues(
        state,
        o,
        createStateDesignationFormatter(state),
        state.pages.get(o.pageId),
      );
    };
    expect(values()).toEqual({ address: 'E0.0', tagName: 'Teil_erkannt', comment: '' });
    // Ein langer Symbolname steht am Symbol umbrochen; die Umbrüche zählen hier nicht.
    const texts = () =>
      JSON.stringify(resolve(instanceOf(editor.getState(), view.id))?.texts ?? []).replaceAll(
        '\\n',
        '',
      );
    expect(texts()).toContain('Teil_erkannt');
    must(
      editor.execute(
        updateChannels([{ id: channelOf(editor.getState(), 'A2:0').id, patch: { tagName: 'B' } }]),
      ),
    );
    expect(texts()).not.toContain('Teil_erkannt');
    const loose = { ...instanceOf(editor.getState(), view.id) };
    delete (loose as { channelAssignments?: unknown }).channelAssignments;
    expect(values(loose)).toEqual({ address: '', tagName: '', comment: '' });
  });

  it('buildPlcTree: Steuerung, dezentrale Station, Gruppe ohne Station', () => {
    const editor = plcEditor();
    must(editor.execute(updateModule(moduleOf(editor.getState(), 'A4').id, { stationId: null })));
    const tree = buildPlcTree(editor.getState());
    expect(tree.map((n) => (n.type === 'station' ? n.label : ''))).toEqual(['SPS1', 'Feld1', '']);
    const sps = def(tree[0]);
    if (sps.type !== 'station') throw new Error('station');
    expect(sps.children.map((n) => (n.type === 'module' ? n.label : ''))).toEqual([
      '=A1+S1-A1',
      '=A1+S1-A2',
      '=A1+S1-A3',
    ]);
    const a2 = def(sps.children[1]);
    if (a2.type !== 'module') throw new Error('module');
    expect(a2.children[0]).toMatchObject({
      label: '0  E0.0  Teil_erkannt',
      objectIds: [viewOf(editor.getState(), 'A2:0').id],
    });
    expect(a2.children[2]).toMatchObject({ label: '2  E0.2', objectIds: [] });
  });

  it('Baugruppen haben keine Querverweise, auch inkrementell', () => {
    const editor = plcEditor();
    // Versorgungssymbol als Hauptdarstellung, damit es ohne die Ausnahme Verweise gäbe
    must(
      editor.execute(
        placePlcSymbol({
          pageId: ids.page,
          projectSymbolId: symbolId(editor.getState(), 'plc.supply'),
          position: { x: 6_000, y: 24_000 },
          rotation: 0,
          mirrored: false,
          moduleId: moduleOf(editor.getState(), 'A2').id,
          channels: 'nextFree',
        }),
      ),
    );
    const state = editor.getState();
    const view = viewOf(state, 'A2:0');
    expect(computeCrossReferences(state).getObjectReferences(view.id)).toBeNull();
    const engine = createCrossReferenceEngine(state);
    const r = must(editor.execute(deleteModule(moduleOf(state, 'A2').id, { keepDevice: true })));
    engine.update(editor.getState(), r);
    expect(engine.get().getObjectReferences(view.id)).toEqual(
      computeCrossReferences(editor.getState()).getObjectReferences(view.id),
    );
    expect(engine.get().getObjectReferences(view.id)).not.toBeNull();
  });
});
