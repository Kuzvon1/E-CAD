import { describe, expect, it } from 'vitest';
import type { DocumentState, PlacePlcSymbolInput, PlcChannelTarget } from '../src/index';
import {
  assignPlcSymbol,
  checkPlcPlacement,
  createModule,
  createdEntityIds,
  parsePlcAddress,
  placePlcSymbol,
  placeSymbol,
  updateChannels,
} from '../src/index';
import { plcTestSymbols } from '../src/test-support/index';
import { def, must } from './helpers';
import {
  addSymbol,
  channelOf,
  eightInputs,
  expectReason,
  ids,
  instanceOf,
  moduleOf,
  plcEditor,
  symbolId,
  viewOf,
} from './plcHelpers';

const input = (
  state: DocumentState,
  key: string,
  code: string,
  channels: PlcChannelTarget = 'nextFree',
  extra: Partial<PlacePlcSymbolInput> = {},
): PlacePlcSymbolInput => ({
  pageId: ids.page,
  projectSymbolId: symbolId(state, key),
  position: { x: 3_200, y: 22_000 },
  rotation: 0,
  mirrored: false,
  moduleId: moduleOf(state, code).id,
  channels,
  ...extra,
});

const codes = (state: DocumentState, code: string, definition = plcTestSymbols.digitalInput) =>
  checkPlcPlacement(state, {
    definition,
    moduleId: moduleOf(state, code).id,
    channels: 'nextFree',
  }).issues.map((i) => i.code);

describe('Platzieren mit Vorprüfung (Abnahme 1)', () => {
  it('nimmt den nächsten freien Kanal, schreibt Zuordnung und Anschlussnamen', () => {
    const editor = plcEditor();
    const state = editor.getState();
    const cs = must(editor.execute(placePlcSymbol(input(state, 'plc.di', 'A2'))));
    const o = instanceOf(editor.getState(), def(createdEntityIds(cs, 'pageObject')[0]));
    expect(o.role).toBe('secondary');
    expect(o.deviceId).toBe(moduleOf(state, 'A2').deviceId);
    expect(o.channelAssignments).toEqual({
      c1: { channelId: channelOf(state, 'A2:2').id, terminal: 0 },
    });
    expect(o.connectionNames).toEqual({ c1: '3' });
    must(editor.undo());
    expect(editor.getState().pageObjects.has(o.id)).toBe(false);
  });

  it('8-Kanal-Symbol auf 6 freie Kanäle → notEnoughFreeChannels', () => {
    const editor = plcEditor();
    addSymbol(editor, eightInputs);
    const state = editor.getState();
    expect(codes(state, 'A2', eightInputs)).toEqual(['notEnoughFreeChannels']);
    expectReason(
      editor,
      placePlcSymbol(input(state, 'plc.di8', 'A2')),
      'plc.notEnoughFreeChannels',
    );
  });

  it('Digitalsymbol auf Analogkarte → signalTypeMismatch', () => {
    const editor = plcEditor();
    const state = editor.getState();
    expect(codes(state, 'A4')).toEqual(['signalTypeMismatch']);
    expectReason(editor, placePlcSymbol(input(state, 'plc.di', 'A4')), 'plc.signalTypeMismatch');
    expectReason(
      editor,
      placePlcSymbol(input(state, 'plc.di', 'A4', [channelOf(state, 'A4:1').id])),
      'plc.signalTypeMismatch',
    );
  });

  it('belegter Kanal nur mit allowOccupied', () => {
    const editor = plcEditor();
    const state = editor.getState();
    const target = [channelOf(state, 'A2:0').id];
    expectReason(
      editor,
      placePlcSymbol(input(state, 'plc.di', 'A2', target)),
      'plc.channelOccupied',
    );
    must(
      editor.execute(placePlcSymbol(input(state, 'plc.di', 'A2', target, { allowOccupied: true }))),
    );
    expect(editor.getState().getPlcChannelUsage(target[0] ?? '')).toHaveLength(2);
  });

  it('weitere Gründe: falsche Zahl, doppelter Kanal, fremder Kanal, kein Kanalsymbol', () => {
    const editor = plcEditor();
    addSymbol(editor, eightInputs);
    const state = editor.getState();
    const a = channelOf(state, 'A2:2').id;
    expectReason(
      editor,
      placePlcSymbol(input(state, 'plc.di', 'A2', [a, channelOf(state, 'A2:3').id])),
      'plc.slotCountMismatch',
    );
    expectReason(
      editor,
      placePlcSymbol(
        input(
          state,
          'plc.di8',
          'A2',
          Array.from({ length: 8 }, () => a),
        ),
      ),
      'plc.sameChannelTwice',
    );
    expectReason(
      editor,
      placePlcSymbol(input(state, 'plc.di', 'A2', [channelOf(state, 'A3:2').id])),
      'plc.unknownChannel',
    );
    expectReason(
      editor,
      placePlcSymbol(input(state, 'plc.di', 'A2', 'nextFree', { pageId: 'nope' })),
      'unknownPage',
    );
    const lampId = symbolId(state, def(viewSymbolKey(state)));
    expectReason(
      editor,
      placePlcSymbol({ ...input(state, 'plc.di', 'A2'), projectSymbolId: lampId }),
      'plc.notAChannelSymbol',
    );
  });

  it('warnt bei fehlender und doppelter Adresse, auch Bit im Wort', () => {
    const editor = plcEditor();
    const state = editor.getState();
    const c = channelOf(state, 'A2:2');
    must(editor.execute(updateChannels([{ id: c.id, patch: { address: null } }])));
    expect(codes(editor.getState(), 'A2')).toEqual(['addressMissing']);
    // E65.3 liegt im Wort EW64 derselben Steuerung
    const inWord = must(parsePlcAddress('E65.3')).address;
    must(editor.execute(updateChannels([{ id: c.id, patch: { address: inWord } }])));
    expect(codes(editor.getState(), 'A2')).toEqual(['addressConflict']);
    must(editor.execute(placePlcSymbol(input(editor.getState(), 'plc.di', 'A2'))));
  });

  it('Versorgungssymbol an der Baugruppe wird main, wenn es noch keine Hauptdarstellung gibt', () => {
    const editor = plcEditor();
    const state = editor.getState();
    const first = must(editor.execute(placePlcSymbol(input(state, 'plc.supply', 'A2'))));
    const second = must(editor.execute(placePlcSymbol(input(state, 'plc.supply', 'A2'))));
    const role = (cs: typeof first): string =>
      instanceOf(editor.getState(), def(createdEntityIds(cs, 'pageObject')[0])).role;
    expect([role(first), role(second)]).toEqual(['main', 'secondary']);
  });
});

function viewSymbolKey(state: DocumentState): string | undefined {
  return [...state.projectSymbols.values()].find((s) => s.definition.functionKind === 'lamp')
    ?.definition.key;
}

describe('Loses Symbol zuordnen und lösen (Abnahme 2)', () => {
  it('M2-Symbol mit eigenem Betriebsmittel → Kanal; altes Betriebsmittel entfällt', () => {
    const editor = plcEditor();
    const state = editor.getState();
    const cs = must(
      editor.execute(
        placeSymbol({
          pageId: ids.page,
          source: { type: 'project', projectSymbolId: symbolId(state, 'plc.di') },
          placement: { position: { x: 6_000, y: 22_000 }, rotation: 0, mirrored: false },
          device: { type: 'new' },
        }),
      ),
    );
    const objectId = def(createdEntityIds(cs, 'pageObject')[0]);
    const oldDevice = def(instanceOf(editor.getState(), objectId).deviceId);
    expect(instanceOf(editor.getState(), objectId).role).toBe('main');

    must(
      editor.execute(
        assignPlcSymbol(objectId, { moduleId: moduleOf(state, 'A2').id, channels: 'nextFree' }),
      ),
    );
    let o = instanceOf(editor.getState(), objectId);
    expect(o.role).toBe('secondary');
    expect(o.connectionNames).toEqual({ c1: '3' });
    expect(editor.getState().devices.has(oldDevice)).toBe(false);

    // Neuzuordnen: die eigene Darstellung zählt nicht als Belegung
    must(
      editor.execute(
        assignPlcSymbol(objectId, {
          moduleId: moduleOf(state, 'A2').id,
          channels: [channelOf(state, 'A2:2').id],
        }),
      ),
    );

    must(editor.execute(assignPlcSymbol(objectId, null)));
    o = instanceOf(editor.getState(), objectId);
    expect(o.channelAssignments).toBeUndefined();
    expect(o.connectionNames).toEqual({});
    expect(o.deviceId).toBe(moduleOf(state, 'A2').deviceId);
  });

  it('das Betriebsmittel einer Baugruppe entfällt beim Umhängen nicht', () => {
    const editor = plcEditor();
    const state = editor.getState();
    const created = must(
      editor.execute(
        createModule({
          device: { functionNodeId: null, locationNodeId: null },
          stationId: null,
          rack: 0,
          slot: 1,
          typeLabel: '',
          channels: [],
        }),
      ),
    );
    const emptyModule = def(createdEntityIds(created, 'plcModule')[0]);
    const supplyDevice = def(editor.getState().plcModules.get(emptyModule)).deviceId;
    const placed = must(
      editor.execute(
        placePlcSymbol({ ...input(state, 'plc.supply', 'A2'), moduleId: emptyModule }),
      ),
    );
    const objectId = def(createdEntityIds(placed, 'pageObject')[0]);
    must(
      editor.execute(
        assignPlcSymbol(objectId, { moduleId: moduleOf(state, 'A2').id, channels: 'nextFree' }),
      ),
    );
    expect(editor.getState().devices.has(supplyDevice)).toBe(true);
    expect(viewOf(editor.getState(), 'A2:0').deviceId).toBe(moduleOf(state, 'A2').deviceId);
  });
});
