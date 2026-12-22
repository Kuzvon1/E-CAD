import { describe, expect, it } from 'vitest';
import type { DocumentState, SymbolInstanceObject } from '../src/index';
import {
  assignPlcSymbol,
  computeConnectivity,
  computePlcAssignments,
  copyToClipboard,
  createDeviceDesignationFormatter,
  createDocumentEditor,
  createDocumentState,
  createModule,
  deleteChannels,
  deleteModule,
  pasteObjects,
  PlcModulePresets,
  runRuleCheck,
  toDocumentSnapshot,
} from '../src/index';
import { createSequentialIdGenerator } from '../src/test-support/index';
import { canon, def, must } from './helpers';
import { channelOf, golden, ids, moduleOf, plcEditor, viewOf } from './plcHelpers';

/** M7 T9: Randfälle quer über die Pakete. */

const symbols = (state: DocumentState): SymbolInstanceObject[] =>
  [...state.pageObjects.values()].filter((o): o is SymbolInstanceObject => o.kind === 'symbol');

const findings = (state: DocumentState) =>
  runRuleCheck({
    state,
    connectivity: computeConnectivity(state),
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  }).messages.filter((m) => m.code.startsWith('plc.'));

const assignmentsOf = (state: DocumentState) =>
  computePlcAssignments(state, computeConnectivity(state));

describe('Baugruppe und Kanal löschen', () => {
  it('Baugruppe mit Busteilnahme samt Gerät löschen: Teilnahme weg, Undo bytegleich', () => {
    const editor = plcEditor('edge');
    const before = canon(editor.getState());
    const module = moduleOf(editor.getState(), 'A5');
    expect(editor.getState().busNodes.size).toBe(2);
    must(editor.execute(deleteModule(module.id, { keepDevice: false })));
    const after = editor.getState();
    expect(after.busNodes.size).toBe(1);
    expect(after.devices.has(module.deviceId)).toBe(false);
    expect(assignmentsOf(after).channels.size).toBe(18);
    expect(findings(after)).toEqual([]);
    expect(createDocumentState(toDocumentSnapshot(after, 'x', 0)).ok).toBe(true);
    must(editor.undo());
    expect(canon(editor.getState())).toBe(before);
  });

  it('Baugruppe löschen und Gerät behalten: Teilnahme bleibt, Symbole werden lose und gemeldet', () => {
    const editor = plcEditor('edge');
    const module = moduleOf(editor.getState(), 'A2');
    must(editor.execute(deleteModule(module.id, { keepDevice: true })));
    const after = editor.getState();
    expect(after.busNodes.size).toBe(2);
    expect(findings(after).map((m) => m.code)).toEqual([
      'plc.symbolNotAssigned',
      'plc.symbolNotAssigned',
    ]);
  });

  it('Kanal löschen: Symbol lose, Anschlussname weg; Undo und Redo bytegleich', () => {
    const editor = plcEditor('edge');
    const before = canon(editor.getState());
    const view = viewOf(editor.getState(), 'A2:0');
    const channel = channelOf(editor.getState(), 'A2:0');
    must(editor.execute(deleteChannels([channel.id])));
    const after = editor.getState();
    const loose = def(symbols(after).find((o) => o.id === view.id));
    expect(loose.channelAssignments).toBeUndefined();
    expect(loose.connectionNames).toEqual({});
    expect(assignmentsOf(after).channels.has(channel.id)).toBe(false);
    expect(findings(after).map((m) => m.code)).toEqual(['plc.symbolNotAssigned']);
    const afterCanon = canon(after);
    must(editor.undo());
    expect(canon(editor.getState())).toBe(before);
    expect(assignmentsOf(editor.getState()).channels.get(channel.id)?.status).toBe('connected');
    must(editor.redo());
    expect(canon(editor.getState())).toBe(afterCanon);
  });
});

describe('Seite mit Kanalsymbolen in ein anderes Projekt kopieren', () => {
  const source = golden.snapshot;
  const emptyTarget = () =>
    must(
      createDocumentState({
        ...source,
        pageObjects: [],
        devices: [],
        projectSymbols: [],
        potentials: [],
        terminalTypes: [],
        terminalStrips: [],
        stripEntries: [],
        terminalBridges: [],
        cableTypes: [],
        cables: [],
        cableCores: [],
        plcStations: [],
        plcModules: [],
        plcChannels: [],
        busNetworks: [],
        busNodes: [],
      }),
    );

  function copyPage() {
    const state = plcEditor().getState();
    const onPage = [...state.pageObjects.values()].filter((o) => o.pageId === ids.page);
    const payload = copyToClipboard(
      state,
      onPage.map((o) => o.id),
      'source',
    );
    const editor = createDocumentEditor(emptyTarget(), {
      generateId: createSequentialIdGenerator('other'),
      now: () => 0,
      undoLimit: 10,
    });
    must(
      editor.execute(
        pasteObjects(payload, {
          targetPageId: ids.page,
          position: payload.anchor,
          designation: 'keep',
          projectId: 'target',
        }),
      ),
    );
    return editor;
  }

  it('Kopien sind lose Symbole, der Zustand ist gültig, „Projekt prüfen“ nennt sie', () => {
    const editor = copyPage();
    const state = editor.getState();
    expect(symbols(state).filter((o) => o.channelAssignments !== undefined)).toEqual([]);
    expect(createDocumentState(toDocumentSnapshot(state, 'x', 0)).ok).toBe(true);
    const plcSymbols = symbols(state).filter((o) =>
      state.projectSymbols.get(o.symbolId)?.definition.key.startsWith('plc.'),
    );
    expect(plcSymbols.length).toBeGreaterThanOrEqual(5);
    expect(new Set(findings(state).map((m) => m.code))).toEqual(new Set(['plc.symbolNotAssigned']));
  });

  it('ein kopiertes loses Symbol lässt sich im Zielprojekt einer Baugruppe zuordnen', () => {
    const editor = copyPage();
    const di8 = def(PlcModulePresets.find((p) => p.key === 'di8'));
    must(
      editor.execute(
        createModule({
          device: { functionNodeId: null, locationNodeId: null, description: 'neu' },
          stationId: null,
          rack: 0,
          slot: 1,
          typeLabel: '',
          channels: di8.channels,
          startBytes: { input: 0, output: null },
        }),
      ),
    );
    const module = def([...editor.getState().plcModules.values()][0]);
    const loose = def(
      symbols(editor.getState()).find(
        (o) => editor.getState().projectSymbols.get(o.symbolId)?.definition.key === 'plc.di',
      ),
    );
    must(editor.execute(assignPlcSymbol(loose.id, { moduleId: module.id, channels: 'nextFree' })));
    expect(
      def(symbols(editor.getState()).find((o) => o.id === loose.id)).channelAssignments,
    ).toBeDefined();
  });
});
