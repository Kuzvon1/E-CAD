import { describe, expect, it } from 'vitest';
import type {
  ChangeSet,
  Device,
  DocumentState,
  EntityChange,
  Layer,
  SymbolInstanceObject,
} from '../src/index';
import {
  BuiltinIds,
  applyChangeSet,
  composeChangeSets,
  createDocumentState,
  invertChangeSet,
  validateChangeSet,
} from '../src/index';
import {
  buildGoldenDeviceDocument,
  createRng,
  createSequentialIdGenerator,
  generateRandomChangeSet,
  testProjectSymbol,
  testSymbols,
} from '../src/test-support/index';
import { canon, def, must } from './helpers';

function start(): DocumentState {
  return must(createDocumentState(buildGoldenDeviceDocument()));
}

function code(state: DocumentState, changes: EntityChange[]): string | undefined {
  const r = validateChangeSet({ changes }, state);
  return r.ok ? undefined : r.error.code;
}

function deviceByCode(state: DocumentState, productCode: string): Device {
  return def([...state.devices.values()].find((d) => d.productCode === productCode));
}

function instances(state: DocumentState): SymbolInstanceObject[] {
  return [...state.pageObjects.values()].filter(
    (o): o is SymbolInstanceObject => o.kind === 'symbol',
  );
}

const NEW_ID = '00000000-0000-4000-8000-00000000aa01';
const NEW_ID2 = '00000000-0000-4000-8000-00000000aa02';

describe('Invarianten Betriebsmittel und Symbole', () => {
  it('Golden-Gerätedokument ist gültig und hat die erwartete Gestalt', () => {
    const s = start();
    expect(s.devices.size).toBe(4);
    expect(s.projectSymbols.size).toBe(6);
    expect(s.getDeviceObjectIds(deviceByCode(s, 'K1').id)).toHaveLength(3);
    expect(s.getDeviceObjectIds(deviceByCode(s, 'Q1').id)).toHaveLength(0);
  });

  it('zweites Hauptsymbol desselben Betriebsmittels wird abgelehnt', () => {
    const s = start();
    const k1 = deviceByCode(s, 'K1');
    const second = def(instances(s).find((o) => o.deviceId === k1.id && o.role === 'secondary'));
    expect(
      code(s, [
        { kind: 'pageObject', id: second.id, before: second, after: { ...second, role: 'main' } },
      ]),
    ).toBe('INVALID_DOCUMENT_CHANGE');
  });

  it('doppeltes Kennzeichen (Funktion, Ort, Produktcode) wird abgelehnt, leerer Produktcode darf mehrfach', () => {
    const s = start();
    const k1 = deviceByCode(s, 'K1');
    const dup: Device = { ...k1, id: NEW_ID };
    expect(code(s, [{ kind: 'device', id: NEW_ID, before: null, after: dup }])).toBe(
      'INVALID_DOCUMENT_CHANGE',
    );
    const empty1: Device = { ...k1, id: NEW_ID, productCode: '' };
    const empty2: Device = { ...k1, id: NEW_ID2, productCode: '' };
    expect(
      code(s, [
        { kind: 'device', id: NEW_ID, before: null, after: empty1 },
        { kind: 'device', id: NEW_ID2, before: null, after: empty2 },
      ]),
    ).toBeUndefined();
  });

  it('Instanz mit unbekanntem Device oder Symbol wird abgelehnt', () => {
    const s = start();
    const base = def(instances(s).find((o) => o.deviceId !== null));
    const make = (patch: Partial<SymbolInstanceObject>): EntityChange => ({
      kind: 'pageObject',
      id: NEW_ID,
      before: null,
      after: { ...base, id: NEW_ID, role: 'secondary', ...patch },
    });
    expect(code(s, [make({ deviceId: NEW_ID2 })])).toBe('INVALID_DOCUMENT_CHANGE');
    expect(code(s, [make({ symbolId: NEW_ID2 })])).toBe('INVALID_DOCUMENT_CHANGE');
    expect(code(s, [make({})])).toBeUndefined();
  });

  it('Instanz ohne Device nur, wenn die Funktion kein Betriebsmittel verlangt', () => {
    const s = start();
    const coil = def(
      [...s.projectSymbols.values()].find((p) => p.definition.key === testSymbols.coil.key),
    );
    const earth = def(
      [...s.projectSymbols.values()].find((p) => p.definition.key === testSymbols.earth.key),
    );
    const page = def([...s.pages.values()][0]);
    const inst = (symbolId: string): SymbolInstanceObject => ({
      id: NEW_ID,
      pageId: page.id,
      layerId: BuiltinIds.layers.symbols,
      z: 50,
      kind: 'symbol',
      symbolId,
      deviceId: null,
      role: 'secondary',
      position: { x: 400, y: 400 },
      rotation: 0,
      mirrored: false,
      connectionNames: {},
      textPlacements: {},
    });
    expect(code(s, [{ kind: 'pageObject', id: NEW_ID, before: null, after: inst(coil.id) }])).toBe(
      'INVALID_DOCUMENT_CHANGE',
    );
    expect(
      code(s, [{ kind: 'pageObject', id: NEW_ID, before: null, after: inst(earth.id) }]),
    ).toBeUndefined();
  });

  it('benutztes Projektsymbol ist nicht löschbar, unbenutztes schon', () => {
    const s = start();
    const used = def(
      [...s.projectSymbols.values()].find((p) => p.definition.key === testSymbols.coil.key),
    );
    expect(code(s, [{ kind: 'projectSymbol', id: used.id, before: used, after: null }])).toBe(
      'INVALID_DOCUMENT_CHANGE',
    );
    const free = def(
      [...s.projectSymbols.values()].find((p) => p.definition.key === testSymbols.terminal.key),
    );
    expect(s.getSymbolUsage(free.id)).toHaveLength(0);
    expect(
      code(s, [{ kind: 'projectSymbol', id: free.id, before: free, after: null }]),
    ).toBeUndefined();
  });

  it('doppelte Herkunft (libraryId, key) eines Projektsymbols wird abgelehnt', () => {
    const s = start();
    const dup = testProjectSymbol(testSymbols.coil, NEW_ID);
    expect(code(s, [{ kind: 'projectSymbol', id: NEW_ID, before: null, after: dup }])).toBe(
      'INVALID_DOCUMENT_CHANGE',
    );
  });

  it('mitgelieferter Layer „symbols“ ist nicht löschbar; Zustand bleibt unverändert', () => {
    const s = start();
    const layer: Layer = def(s.layers.get(BuiltinIds.layers.symbols));
    const r = applyChangeSet(s, {
      changes: [{ kind: 'layer', id: layer.id, before: layer, after: null }],
    });
    expect(!r.ok && r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
    expect(canon(s)).toBe(canon(start()));
  });

  it('Betriebsmittel mit Darstellungen ist nur zusammen mit diesen löschbar', () => {
    const s = start();
    const k1 = deviceByCode(s, 'K1');
    expect(code(s, [{ kind: 'device', id: k1.id, before: k1, after: null }])).toBe(
      'INVALID_DOCUMENT_CHANGE',
    );
    const objs = s.getDeviceObjectIds(k1.id).map((id) => def(s.pageObjects.get(id)));
    const cs: EntityChange[] = [
      ...objs.map((o): EntityChange => ({ kind: 'pageObject', id: o.id, before: o, after: null })),
      { kind: 'device', id: k1.id, before: k1, after: null },
    ];
    expect(code(s, cs)).toBeUndefined();
    const q1 = deviceByCode(s, 'Q1');
    expect(code(s, [{ kind: 'device', id: q1.id, before: q1, after: null }])).toBeUndefined();
  });

  it('getDeviceObjectIds ist nach Seitenreihenfolge, dann ID sortiert', () => {
    const s = start();
    const k1 = deviceByCode(s, 'K1');
    const ids = s.getDeviceObjectIds(k1.id);
    const pages = ids.map((id) => def(s.pageObjects.get(id)).pageId);
    const order = [...s.pages.values()].sort((a, b) => a.number - b.number).map((p) => p.id);
    const ranks = pages.map((p) => order.indexOf(p));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });
});

function bruteForce(state: DocumentState, deviceId: string): string[] {
  return instances(state)
    .filter((o) => o.deviceId === deviceId)
    .map((o) => o.id)
    .sort();
}

describe('Property: Betriebsmittel, Symbole, ChangeSets', () => {
  it('1000 Zufalls-ChangeSets: Inversion, Komposition, Indizes (fester Seed)', () => {
    const rng = createRng(2026);
    const gen = createSequentialIdGenerator('prop-dev');
    let state = start();
    const history: { before: DocumentState; cs: ChangeSet }[] = [];
    let sawSymbol = false;
    let sawDevice = false;
    for (let i = 0; i < 1000; i++) {
      const cs = generateRandomChangeSet(state, rng, gen);
      const next = must(applyChangeSet(state, cs));
      // inverse stellt den Ausgangszustand exakt wieder her
      expect(canon(must(applyChangeSet(next, invertChangeSet(cs))))).toBe(canon(state));
      sawSymbol ||= cs.changes.some((c) => c.kind === 'pageObject' && c.after?.kind === 'symbol');
      sawDevice ||= cs.changes.some((c) => c.kind === 'device');
      history.push({ before: state, cs });
      state = next;
      if (i % 50 === 0) {
        for (const d of state.devices.keys()) {
          expect([...state.getDeviceObjectIds(d)].sort()).toEqual(bruteForce(state, d));
        }
      }
    }
    expect(sawSymbol).toBe(true);
    expect(sawDevice).toBe(true);
    // Komposition zweier aufeinanderfolgender ChangeSets entspricht der Hintereinanderausführung
    for (let i = 0; i + 1 < history.length; i += 37) {
      const a = def(history[i]);
      const b = def(history[i + 1]);
      const both = must(applyChangeSet(must(applyChangeSet(a.before, a.cs)), b.cs));
      const composed = must(applyChangeSet(a.before, composeChangeSets(a.cs, b.cs)));
      expect(canon(composed)).toBe(canon(both));
    }
    // Neuaufbau aus Schnappschuss ergibt identische Indizes
    for (const d of state.devices.keys()) {
      expect([...state.getDeviceObjectIds(d)].sort()).toEqual(bruteForce(state, d));
    }
  });
});
