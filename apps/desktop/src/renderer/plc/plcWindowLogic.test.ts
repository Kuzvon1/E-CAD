import { createDocumentState, PlcModulePresets } from '@ecad/core';
import { builtinLibrary } from '@ecad/symbols';
import { buildGoldenPlc } from '@ecad/core/test-support';
import type { DocumentState, SymbolDefinition } from '@ecad/core/contracts';
import { describe, expect, it } from 'vitest';
import {
  areasOf,
  assignableObject,
  fittingChannels,
  formatTerminals,
  parseTerminals,
  sharedChannels,
  moduleChoices,
  newChannelInput,
  nextFreeByte,
  nextName,
  nextSlot,
  parseStartBytes,
  placementQuestion,
  preferredModule,
  presetsFor,
  selectChannels,
} from './plcWindowLogic';

function golden() {
  const { snapshot, ids } = buildGoldenPlc();
  const created = createDocumentState(snapshot);
  if (!created.ok) throw new Error(created.error.code);
  return { state: created.value, ids };
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('fehlt');
  return value;
}

function definition(state: DocumentState, key: string): SymbolDefinition {
  return must([...state.projectSymbols.values()].find((s) => s.definition.key === key)).definition;
}

describe('SPS-Fensterlogik (Beispielprojekt „Förderband mit SPS“)', () => {
  it('Baugruppen nach Station, Rack und Steckplatz mit Bauart und Station', () => {
    const { state, ids } = golden();
    const choices = moduleChoices(state);
    expect(choices.map((c) => c.id)).toEqual(
      ['A5', 'A1', 'A2', 'A3', 'A4'].map((key) => ids.modules[key]),
    );
    expect(choices[2]?.label).toBe('=A1+S1-A2 · Digitaleingabe 8 × 24 V DC, SPS1');
  });

  it('schlägt den nächsten freien Kanal vor; belegter Kanal nur mit Bestätigung', () => {
    const { state, ids } = golden();
    const di = definition(state, 'plc.di');
    const moduleId = must(ids.modules['A2']);

    const next = selectChannels(state, di, moduleId, null);
    expect(next.channelIds).toEqual([ids.channels['A2:2']]);
    expect(next).toMatchObject({ target: 'nextFree', blocked: false, needsConfirm: false });

    const occupied = selectChannels(state, di, moduleId, must(ids.channels['A2:0']));
    expect(occupied).toMatchObject({ blocked: false, needsConfirm: true });
    expect(occupied.issues.map((i) => i.code)).toEqual(['channelOccupied']);
  });

  it('falsche Signalart sperrt; bevorzugt wird eine passende Baugruppe', () => {
    const { state, ids } = golden();
    const di = definition(state, 'plc.di');
    const analog = selectChannels(state, di, must(ids.modules['A4']), null);
    expect(analog.blocked).toBe(true);
    expect(analog.issues.map((i) => i.code)).toEqual(['signalTypeMismatch']);
    expect(fittingChannels(state, di, must(ids.modules['A4']))).toEqual([]);

    const choices = moduleChoices(state);
    // Zentralbaugruppe (ohne Kanäle) wird nicht vorgeschlagen
    expect(preferredModule(state, definition(state, 'plc.do'), choices, null)).toBe(
      ids.modules['A3'],
    );
    expect(preferredModule(state, di, choices, must(ids.modules['A2']))).toBe(ids.modules['A2']);
  });

  it('nächstes freies Byte im Adressraum der Steuerung samt dezentraler Station', () => {
    const { state, ids } = golden();
    // Eingänge: E0, E2 (Feld1) und EW64/EW66 → 68; Ausgänge: A0 → 1
    expect(nextFreeByte(state, must(ids.stations.Feld1), 'input')).toBe(68);
    expect(nextFreeByte(state, must(ids.stations.SPS1), 'output')).toBe(1);
    expect(nextFreeByte(state, null, 'input')).toBe(0);
    expect(nextSlot(state, must(ids.stations.SPS1))).toBe(5);
  });

  it('Vorlagen passend zum Symbol, Startbytes und neue Kanäle', () => {
    const { state, ids } = golden();
    expect(presetsFor(null)).toBe(PlcModulePresets);
    expect(presetsFor(definition(state, 'plc.ai.i')).every((p) => p.key.startsWith('ai'))).toBe(
      true,
    );
    // Wechslerkontakt: drei Anschlüsse, dafür gibt es die Wechslervorlage.
    expect(
      presetsFor(must(builtinLibrary.symbols.find((s) => s.key === 'plc.relay.co'))).map(
        (p) => p.key,
      ),
    ).toEqual(['relayCo4']);
    expect(areasOf(must(PlcModulePresets.find((p) => p.key === 'do8')).channels)).toEqual([
      'output',
    ]);
    expect(parseStartBytes(' 4 ', '')).toEqual({ input: 4, output: null });
    expect(parseStartBytes('x', '')).toBeNull();
    expect(parseStartBytes('70000', '')).toBeNull();
    expect(nextName('SPS', ['SPS1', 'SPS2'])).toBe('SPS3');

    const analog = state
      .getPlcChannelIds(must(ids.modules['A4']))
      .map((id) => must(state.plcChannels.get(id)));
    expect(newChannelInput(analog, 'analogInput')).toMatchObject({
      name: '2',
      signal: '4–20 mA',
      terminals: ['3+', '3-'],
    });
  });

  it('fragt nur bei SPS-Symbolen nach; ein fremdes Betriebsmittel bleibt wie bisher', () => {
    const { state, ids } = golden();
    const source = (key: string) => ({ type: 'library', definition: definition(state, key) });
    const ask = (key: string, deviceId: string | null) =>
      placementQuestion(state, source(key) as never, deviceId);
    expect(ask('plc.di', null)).toEqual({ moduleId: null });
    expect(ask('plc.di', must(ids.devices['A2']))).toEqual({ moduleId: ids.modules['A2'] });
    expect(ask('plc.di', must(ids.devices['S3']))).toBeNull();
    expect(ask('lamp', null)).toBeNull();
  });

  it('zuordnen nur bei genau einem ausgewählten SPS-Symbol', () => {
    const { state, ids } = golden();
    const symbols = [...state.pageObjects.values()].filter((o) => o.kind === 'symbol');
    const plc = must(
      symbols.find((o) => o.channelAssignments !== undefined && o.pageId === ids.page),
    );
    expect(assignableObject(state, [plc.id])).toBe(plc.id);
    expect(assignableObject(state, [plc.id, plc.id])).toBeNull();
    expect(assignableObject(state, [])).toBeNull();
  });

  it('N16: Anschlussnamen mit Leerzeichen bleiben erhalten, getrennt wird nur am Komma', () => {
    expect(formatTerminals(['A 1', 'A 2'])).toBe('A 1, A 2');
    expect(parseTerminals(' A 1 ,A 2, ')).toEqual(['A 1', 'A 2']);
    expect(parseTerminals(formatTerminals(['1+', '1-']))).toEqual(['1+', '1-']);
    expect(parseTerminals('')).toEqual([]);
  });

  it('N3: nennt die übrigen Kanäle eines Mehrkanalsymbols', () => {
    const { state, ids } = golden();
    const [a, b] = [must(ids.channels['A2:0']), must(ids.channels['A2:1'])];
    expect(sharedChannels(state, a)).toEqual([]);
    // Ein Symbol, das beide Kanäle darstellt
    const object = must(state.pageObjects.get(must(state.getPlcChannelUsage(a)[0]).objectId));
    if (object.kind !== 'symbol') throw new Error('kein Symbol');
    const multi: DocumentState = {
      ...state,
      getPlcChannelIds: (id) => state.getPlcChannelIds(id),
      getPlcChannelUsage: (id) => state.getPlcChannelUsage(id),
      pageObjects: new Map([
        ...state.pageObjects,
        [
          object.id,
          {
            ...object,
            channelAssignments: {
              c1: { channelId: a, terminal: 0 },
              c2: { channelId: b, terminal: 0 },
            },
          },
        ],
      ]),
    };
    expect(sharedChannels(multi, a).map((c) => c.name)).toEqual(['1']);
  });
});
