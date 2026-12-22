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
  deleteModule,
  planPlcImport,
  plcCsvScope,
  toDocumentSnapshot,
} from '../../src/index';
import { buildGoldenPlc, createSequentialIdGenerator } from '../../src/test-support/index';
import { bestOfMs, canon, def, must } from '../helpers';

declare const console: { log(message: string): void };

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

/** Projekt, in dem die Baugruppe A5 gelöscht, ihr Betriebsmittel aber behalten wurde. */
function withoutA5(): DocumentState {
  const editor = editorOf(golden, 'w3');
  must(editor.execute(deleteModule(ids.modules['A5'] ?? '', { keepDevice: true })));
  return editor.getState();
}
const descriptionOfA5 = (state: DocumentState): string =>
  def(state.devices.get(def(golden.plcModules.get(ids.modules['A5'] ?? '')).deviceId)).description;
const itemOf = (model: PlcExchangeModel, state: DocumentState, label: string) =>
  def(planPlcImport(state, model, 'addAndUpdate').items.find((i) => i.label === label));
const imported = (state: DocumentState, model: PlcExchangeModel): DocumentState => {
  const editor = editorOf(state);
  must(editor.execute(createPlcImportCommand(model, 'addAndUpdate')));
  return editor.getState();
};

describe('Funktionstext vorhandener Betriebsmittel (Review M7, W3)', () => {
  const withText = (description: string): PlcExchangeModel =>
    changeModule(exported, 'A5', (m) => ({ ...m, description }));

  it('leerer Text aus der Datei ersetzt nichts, weder beim Anlegen noch beim Ändern', () => {
    const state = withoutA5();
    expect(itemOf(withText(''), state, '=A1+M1-A5')).toMatchObject({ action: 'add', changes: [] });
    expect(descriptionOfA5(imported(state, withText('')))).toBe('Eingänge Antrieb');
    expect(planPlcImport(golden, withText(''), 'addAndUpdate').items).toEqual([]);
    expect(descriptionOfA5(imported(golden, withText('')))).toBe('Eingänge Antrieb');
  });

  it('ein geänderter Text steht beim neuen Eintrag in der Vorschau', () => {
    const state = withoutA5();
    expect(itemOf(withText('Neu'), state, '=A1+M1-A5').changes).toEqual([
      { field: 'description', before: 'Eingänge Antrieb', after: 'Neu' },
    ]);
    expect(descriptionOfA5(imported(state, withText('Neu')))).toBe('Neu');
  });
});

describe('Vorschau nennt Grenzen und Neues (Review M7, N8/N9)', () => {
  it('mehr als 256 Kanäle je Baugruppe: Konflikt statt Fehler bei der Übernahme', () => {
    // 8 vorhandene + 250 neue Kanäle; die Datei selbst bleibt mit 256 unter der Grenze, weil 0 und 1 fehlen.
    const file = changeModule(exported, 'A2', (m) => ({
      ...m,
      channels: [
        ...m.channels.slice(2),
        ...Array.from({ length: 250 }, (_, i) => ({
          ...def(m.channels[0]),
          name: `n${String(i)}`,
          address: null,
          tagName: '',
          terminals: [`x${String(i)}`],
        })),
      ],
    }));
    const conflicts = planPlcImport(golden, file, 'addAndUpdate').items.filter(
      (i) => i.reason === 'tooManyChannels',
    );
    expect(conflicts.map((i) => i.label)).toEqual(['=A1+S1-A2:n248', '=A1+S1-A2:n249']);
    const state = imported(golden, file);
    expect(state.getPlcChannelIds(ids.modules['A2'] ?? '')).toHaveLength(256);
  });

  it('doppelte Adresse nach dem Import steht am Eintrag', () => {
    const model = changeChannel(exported, 'A2', '2', { address: { byte: 0, bit: 0 } });
    expect(itemOf(model, golden, '=A1+S1-A2:2').changes).toEqual([
      { field: 'address', before: 'E0.2', after: 'E0.0' },
      { field: 'duplicateAddress', before: '', after: 'E0.0 ↔ =A1+S1-A2:0' },
    ]);
  });

  it('neuer Busteilnehmer nennt angelegtes Betriebsmittel und Strukturkennzeichen', () => {
    const model: PlcExchangeModel = {
      ...exported,
      networks: def(exported.networks).map((n) => ({
        ...n,
        nodes: [
          ...n.nodes,
          {
            designation: { functionCodes: ['A1'], locationCodes: ['M9'], productCode: 'T7' },
            address: '9',
            nodeName: 'neu',
          },
        ],
      })),
    };
    expect(itemOf(model, golden, 'Feldbus1 · =A1+M9-T7').changes).toEqual([
      { field: 'newDevice', before: '', after: '=A1+M9-T7' },
      { field: 'newStructure', before: '', after: '+M9' },
    ]);
  });
});

describe('Aufwand des Imports (Review M7, N7)', () => {
  it('10 000 Kanäle: Vorschau und Übernahme je unter 1 s', () => {
    const channel = def(def(def(exported.stations[0]).modules[1]).channels[0]);
    const model: PlcExchangeModel = {
      stations: [
        {
          name: 'SPS1',
          controller: null,
          modules: Array.from({ length: 625 }, (_, m) => ({
            designation: {
              functionCodes: [],
              locationCodes: [],
              productCode: `A${String(m + 1)}`,
            },
            rack: m >> 8,
            slot: m % 256,
            channels: Array.from({ length: 16 }, (_, c) => ({
              ...channel,
              name: String(c),
              address: { byte: m * 2 + (c >> 3), bit: c % 8 },
              tagName: '',
              terminals: [String(c + 1)],
            })),
          })),
        },
      ],
    };
    const empty = must(createDocumentState(emptySnapshot));
    let count = 0;
    const previewMs = bestOfMs(
      3,
      () => {
        count = planPlcImport(empty, model, 'addAndUpdate').items.length;
      },
      1_000,
    );
    expect(count).toBe(1 + 625 + 10_000);
    const applyMs = bestOfMs(
      3,
      () => {
        must(editorOf(empty).execute(createPlcImportCommand(model, 'addAndUpdate')));
      },
      1_000,
    );
    // Auch gegen ein volles Projekt: nichts zu ändern.
    const full = imported(empty, model);
    const againMs = bestOfMs(
      3,
      () => {
        expect(planPlcImport(full, model, 'updateOnly').items).toEqual([]);
      },
      1_000,
    );
    console.log(`10 000 Kanäle: Vorschau ${String(previewMs)} ms, Übernahme ${String(applyMs)} ms`);
    for (const ms of [previewMs, applyMs, againMs]) expect(ms).toBeLessThanOrEqual(1_000);
  }, 60_000);
});
