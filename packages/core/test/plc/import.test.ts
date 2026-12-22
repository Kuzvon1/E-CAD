import { describe, expect, it } from 'vitest';
import type {
  DocumentSnapshot,
  DocumentState,
  PlcExchangeChannel,
  PlcExchangeModel,
  PlcExchangeModule,
} from '../../src/index';
import {
  buildPlcExchange,
  createDocumentEditor,
  createDocumentState,
  createPlcImportCommand,
  planPlcImport,
  plcCsvScope,
  toDocumentSnapshot,
} from '../../src/index';
import { buildGoldenPlc, createSequentialIdGenerator } from '../../src/test-support/index';
import { canon, def, must } from '../helpers';

const { snapshot, ids } = buildGoldenPlc();
const golden = must(createDocumentState(snapshot));
const exported = buildPlcExchange(golden);

/** Leeres Projekt: nur Einstellungen, Ebenen und Vorlagen des Beispielprojekts. */
const emptySnapshot = Object.fromEntries(
  Object.entries(snapshot).map(([key, value]) => [
    key,
    Array.isArray(value) && key !== 'layers' && key !== 'titleBlockTemplates' ? [] : value,
  ]),
) as unknown as DocumentSnapshot;

const editorOf = (state: DocumentState, prefix = 'imp') =>
  createDocumentEditor(state, {
    generateId: createSequentialIdGenerator(prefix),
    now: () => 0,
    undoLimit: 100,
  });

const changeModule = (
  model: PlcExchangeModel,
  productCode: string,
  change: (m: PlcExchangeModule) => PlcExchangeModule,
): PlcExchangeModel => ({
  ...model,
  stations: model.stations.map((s) => ({
    ...s,
    modules: s.modules.map((m) => (m.designation.productCode === productCode ? change(m) : m)),
  })),
});
const changeChannel = (
  model: PlcExchangeModel,
  productCode: string,
  name: string,
  patch: Partial<PlcExchangeChannel>,
): PlcExchangeModel =>
  changeModule(model, productCode, (m) => ({
    ...m,
    channels: m.channels.map((c) => (c.name === name ? { ...c, ...patch } : c)),
  }));

describe('SPS-Import: Roundtrip (ROADMAP)', () => {
  it('Fixture → Modell → leeres Projekt → gleiches Modell; ein Undo-Schritt, bytegleich', () => {
    const editor = editorOf(must(createDocumentState(emptySnapshot)));
    const before = canon(editor.getState());
    const plan = planPlcImport(editor.getState(), exported, 'addAndUpdate');
    expect(plan.items.every((i) => i.action === 'add')).toBe(true);
    const count = (entity: string): number => plan.items.filter((i) => i.entity === entity).length;
    expect([
      count('station'),
      count('module'),
      count('channel'),
      count('network'),
      count('node'),
    ]).toEqual([2, 5, 22, 1, 2]);

    must(editor.execute(createPlcImportCommand(exported, 'addAndUpdate')));
    const after = canon(editor.getState());
    expect(buildPlcExchange(editor.getState())).toEqual(exported);
    expect(createDocumentState(toDocumentSnapshot(editor.getState(), 'x', 0)).ok).toBe(true);
    must(editor.undo());
    expect(canon(editor.getState())).toBe(before);
    expect(editor.canUndo()).toBe(false);
    must(editor.redo());
    expect(canon(editor.getState())).toBe(after);
  });

  it('Import ins selbe Projekt ändert nichts', () => {
    for (const mode of ['updateOnly', 'addAndUpdate'] as const) {
      const plan = planPlcImport(golden, exported, mode);
      expect(plan.items, mode).toEqual([]);
      // 2 Stationen, 5 Baugruppen, 22 Kanäle, 1 Netzwerk, 2 Teilnehmer
      expect(plan.unchangedCount).toBe(32);
      const editor = editorOf(golden);
      expect(must(editor.execute(createPlcImportCommand(exported, mode))).changes).toEqual([]);
      expect(canon(editor.getState())).toBe(canon(golden));
    }
  });

  it('CSV-Umfang ändert im selben Projekt ebenfalls nichts', () => {
    const plan = planPlcImport(golden, plcCsvScope(exported), 'addAndUpdate');
    expect(plan.items).toEqual([]);
  });

  it('CSV-Umfang in ein leeres Projekt: Kanäle und Kennzeichen kommen an', () => {
    const editor = editorOf(must(createDocumentState(emptySnapshot)));
    must(editor.execute(createPlcImportCommand(plcCsvScope(exported), 'addAndUpdate')));
    expect(plcCsvScope(buildPlcExchange(editor.getState()))).toEqual(plcCsvScope(exported));
  });

  it('geänderter Symbolname ergibt genau ein update; Undo bytegleich', () => {
    const model = changeChannel(exported, 'A2', '0', { tagName: 'Teil_da' });
    const plan = planPlcImport(golden, model, 'updateOnly');
    expect(plan.items).toEqual([
      {
        action: 'update',
        entity: 'channel',
        label: '=A1+S1-A2:0',
        changes: [{ field: 'tagName', before: 'Teil_erkannt', after: 'Teil_da' }],
        reason: null,
      },
    ]);
    const editor = editorOf(golden);
    const changes = must(editor.execute(createPlcImportCommand(model, 'updateOnly'))).changes;
    expect(changes.map((c) => [c.kind, c.id])).toEqual([['plcChannel', ids.channels['A2:0']]]);
    must(editor.undo());
    expect(canon(editor.getState())).toBe(canon(golden));
  });

  it('updateOnly legt nichts an', () => {
    const empty = must(createDocumentState(emptySnapshot));
    const plan = planPlcImport(empty, exported, 'updateOnly');
    expect(plan.items.every((i) => i.action === 'skip' && i.reason === 'notInProject')).toBe(true);
    const editor = editorOf(empty);
    expect(must(editor.execute(createPlcImportCommand(exported, 'updateOnly'))).changes).toEqual(
      [],
    );
  });

  it('geänderte Anschlüsse werden an den Darstellungen nachgeführt', () => {
    const model = changeChannel(exported, 'A4', '0', { terminals: ['3+', '3-'] });
    const editor = editorOf(golden);
    must(editor.execute(createPlcImportCommand(model, 'updateOnly')));
    const usage = def(editor.getState().getPlcChannelUsage(ids.channels['A4:0'] ?? '')[0]);
    const o = def(editor.getState().pageObjects.get(usage.objectId));
    expect(o.kind === 'symbol' ? o.connectionNames : null).toEqual({ c1: '3+', c2: '3-' });
  });

  it('Konflikte: belegter Kanal, doppelter Anschluss, fremdes Betriebsmittel', () => {
    let model = changeChannel(exported, 'A2', '0', {
      signalType: 'digitalOutput',
    });
    // Anschluss 7 gehört dem Kanal 6, den die Datei nicht nennt.
    model = changeModule(model, 'A3', (m) => ({
      ...m,
      channels: m.channels
        .filter((c) => c.name !== '6')
        .map((c) => (c.name === '5' ? { ...c, terminals: ['7'] } : c)),
    }));
    model = changeModule(model, 'A5', (m) => ({
      ...m,
      designation: { functionCodes: ['A1'], locationCodes: ['S1'], productCode: 'K1' },
    }));
    const plan = planPlcImport(golden, model, 'addAndUpdate');
    expect(
      plan.items.filter((i) => i.action === 'conflict').map((i) => [i.label, i.reason]),
    ).toEqual([
      ['=A1+S1-A2:0', 'channelInUse'],
      ['=A1+S1-A3:5', 'duplicateTerminal'],
      ['=A1+S1-K1', 'notAModule'],
    ]);
    expect(plan.items.filter((i) => i.action === 'missingInFile').map((i) => i.label)).toEqual([
      '=A1+S1-A3:6',
      '=A1+M1-A5',
    ]);
    const editor = editorOf(golden);
    expect(editor.execute(createPlcImportCommand(model, 'addAndUpdate')).ok).toBe(true);
  });

  it('Kanäle, die in der Datei fehlen, bleiben bestehen', () => {
    const model = changeModule(exported, 'A2', (m) => ({ ...m, channels: m.channels.slice(0, 7) }));
    expect(planPlcImport(golden, model, 'addAndUpdate').items).toEqual([
      {
        action: 'missingInFile',
        entity: 'channel',
        label: '=A1+S1-A2:7',
        changes: [],
        reason: null,
      },
    ]);
  });

  it('ungültiges Modell: Befehl lehnt ab', () => {
    const model = changeChannel(exported, 'A2', '0', { name: '1' });
    const r = editorOf(golden).execute(createPlcImportCommand(model, 'updateOnly'));
    expect(r.ok).toBe(false);
  });
});
