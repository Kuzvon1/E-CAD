import { describe, expect, it } from 'vitest';
import type {
  DocumentEditor,
  DocumentState,
  EntityId,
  WireNumberingSettings,
  WireObject,
} from '../src/index';
import {
  BuiltinIds,
  computeConnectivity,
  createDocumentEditor,
  createDocumentState,
  DefaultWireSettings,
  drawWire,
  drawWires,
  numberWires,
  removeWireNumbers,
  updateLayer,
  updateSettings,
  updateWires,
  wireReferencePoint,
} from '../src/index';
import {
  buildEmptySnapshot,
  createSequentialIdGenerator,
  generatePerfSymbols,
  generatePerfWires,
} from '../src/test-support/index';
import { CIRCUITS, circuitState, netlistOf } from './connectivity/circuitHelpers';
import { canon, def, medianMs, must } from './helpers';
import { expectInvalid } from './m2helpers';
import { expectOrthogonal, free, pointsOf, wires } from './m3helpers';

declare const console: { info(message: string): void };

/**
 * Abnahme T1c (docs/plans/M3.md): Leitungsnummerierung `numberWires`, `removeWireNumbers` und
 * „Nummerieren beim Zeichnen“ (ADR 0021, Contract `WireNumberingRequest`).
 */

const motorCase = def(CIRCUITS.find((c) => c.name === 'motor-starter'));

function motorEditor(state: DocumentState = circuitState(motorCase)): DocumentEditor {
  return createDocumentEditor(state, {
    generateId: createSequentialIdGenerator('t1c'),
    now: () => 0,
  });
}

const settingsWith = (patch: Partial<WireNumberingSettings>): WireNumberingSettings => ({
  ...DefaultWireSettings.numbering,
  ...patch,
});

/** Netzname → Nummern seiner Leitungen (eindeutig sortiert). */
function numbersByNet(state: DocumentState): Record<string, string[]> {
  const model = computeConnectivity(state);
  const out: Record<string, string[]> = {};
  for (const net of model.nets) {
    if (net.wireIds.length === 0) continue;
    const nums = new Set<string>();
    for (const id of net.wireIds) {
      const w = state.pageObjects.get(id);
      if (w?.kind === 'wire') nums.add(w.attributes.number);
    }
    out[net.name] = [...nums].sort();
  }
  return out;
}

function wireOf(state: DocumentState, id: EntityId): WireObject {
  const w = state.pageObjects.get(id);
  if (w?.kind !== 'wire') throw new Error(`no wire ${id}`);
  return w;
}

function wiresOfNet(state: DocumentState, name: string): WireObject[] {
  const net = def(computeConnectivity(state).nets.find((n) => n.name === name));
  return net.wireIds.map((id) => wireOf(state, id));
}

/**
 * Golden-Tabelle Motorstarter mit Standardeinstellung (`{counter}`, `perNet`, Potenzialnamen):
 * Reihenfolge Seite → x → y des Bezugspunkts (Mitte des längsten Segments). Seite 1 Hauptstromkreis
 * spaltenweise L1-Bahn (x 80 mm), L2-Bahn (88 mm), L3-Bahn (96 mm); Seite 2 Steuerstromkreis.
 */
const MotorStarterCounterGolden: Record<string, string[]> = {
  L1: ['L1'],
  L2: ['L2'],
  L3: ['L3'],
  PE: ['PE'],
  N: ['N'],
  'L1.1': ['1'],
  '~-F1:2': ['2'],
  '~-F2:1': ['3'],
  '~-F2:2': ['4'],
  '~-F1:3': ['5'],
  '~-F1:4': ['6'],
  '~-F2:3': ['7'],
  '~-F2:4': ['8'],
  '~-F1:5': ['9'],
  '~-F1:6': ['10'],
  '~-F2:5': ['11'],
  '~-F2:6': ['12'],
  '~-Q2:2': ['13'],
  '~-K1:13': ['14'],
  '~-F2:95': ['15'],
  '~-F2:96': ['16'],
};

describe('numberWires – Motorstarter (Abnahme T1c)', () => {
  it('{counter}/perNet: Potenzialnetze tragen ihren Namen, übrige 1..n nach Seite → x → y', () => {
    const editor = motorEditor();
    must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'none' })));
    const state = editor.getState();
    expect(numbersByNet(state)).toEqual(MotorStarterCounterGolden);
    for (const w of wires(state)) expect(w.attributes.numberSource).toBe('auto');
  });

  it('Reihenfolge folgt dem Bezugspunkt (Seitenbaum, x, y)', () => {
    const editor = motorEditor();
    must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'none' })));
    const state = editor.getState();
    const pages = new Map([...state.pages.values()].map((p) => [p.id, p.number]));
    const firstByNumber = new Map<number, { page: number; x: number; y: number }>();
    for (const w of wires(state)) {
      const n = Number(w.attributes.number);
      if (!Number.isInteger(n)) continue;
      const p = wireReferencePoint(state, w);
      const key = { page: def(pages.get(w.pageId)), x: p.x, y: p.y };
      const known = firstByNumber.get(n);
      const less = (a: typeof key, b: typeof key): boolean =>
        a.page < b.page || (a.page === b.page && (a.x < b.x || (a.x === b.x && a.y < b.y)));
      if (known === undefined || less(key, known)) firstByNumber.set(n, key);
    }
    const ordered = [...firstByNumber.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
    for (let i = 1; i < ordered.length; i++) {
      const a = def(ordered[i - 1]);
      const b = def(ordered[i]);
      expect(
        a.page < b.page || (a.page === b.page && (a.x < b.x || (a.x === b.x && a.y < b.y))),
      ).toBe(true);
    }
  });

  it('{pageNumber}.{counter}: Zähler je Seite', () => {
    const editor = motorEditor();
    must(
      editor.execute(
        numberWires({
          scope: { type: 'project' },
          overwrite: 'none',
          settings: settingsWith({ template: '{pageNumber}.{counter}' }),
        }),
      ),
    );
    const byNet = numbersByNet(editor.getState());
    expect(byNet['L1']).toEqual(['L1']);
    expect(byNet['L1.1']).toEqual(['1.1']);
    expect(byNet['~-F1:2']).toEqual(['1.2']);
    expect(byNet['~-F2:6']).toEqual(['1.12']);
    expect(byNet['~-Q2:2']).toEqual(['2.1']);
    expect(byNet['~-K1:13']).toEqual(['2.2']);
    expect(byNet['~-F2:95']).toEqual(['2.3']);
    expect(byNet['~-F2:96']).toEqual(['2.4']);
  });

  it('Mindeststellen und Startwert', () => {
    const editor = motorEditor();
    must(
      editor.execute(
        numberWires({
          scope: { type: 'project' },
          overwrite: 'none',
          settings: settingsWith({ template: 'W{counter}', counterStart: 100, counterDigits: 4 }),
        }),
      ),
    );
    const byNet = numbersByNet(editor.getState());
    expect(byNet['L1.1']).toEqual(['W0100']);
    expect(byNet['~-F2:96']).toEqual(['W0115']);
  });

  it('{column}/{row} aus der Feldeinteilung des Rahmens am Bezugspunkt', () => {
    const editor = motorEditor();
    must(
      editor.execute(
        numberWires({
          scope: { type: 'project' },
          overwrite: 'none',
          settings: settingsWith({ template: '{pageNumber}.{column}{row}.{counter}' }),
        }),
      ),
    );
    const state = editor.getState();
    for (const w of wires(state)) {
      if (['L1', 'L2', 'L3', 'PE', 'N'].includes(w.attributes.number)) continue;
      expect(w.attributes.number).toMatch(/^[12]\.\d+[A-Z]\.\d+$/);
    }
    // Zähler je (Seite, Feld): jede Gruppe beginnt bei 1.
    const groups = new Map<string, number[]>();
    for (const w of wires(state)) {
      const m = /^(.*)\.(\d+)$/.exec(w.attributes.number);
      if (m === null) continue;
      const list = groups.get(def(m[1])) ?? [];
      list.push(Number(m[2]));
      groups.set(def(m[1]), list);
    }
    for (const list of groups.values()) expect(Math.min(...list)).toBe(1);
  });

  it('potentialNets template: auch Potenzialnetze werden gezählt, {potential} eingesetzt', () => {
    const editor = motorEditor();
    must(
      editor.execute(
        numberWires({
          scope: { type: 'project' },
          overwrite: 'none',
          settings: settingsWith({ template: '{potential}{counter}', potentialNets: 'template' }),
        }),
      ),
    );
    const byNet = numbersByNet(editor.getState());
    expect(byNet['L1']).toEqual(['L11']);
    expect(byNet['PE']).toEqual(['PE1']);
    expect(byNet['N']).toEqual(['N1']);
    expect(byNet['L1.1']).toEqual(['1']);
  });

  it('perWire: jede Leitung eigene Nummer (Potenzialnetze tragen den Namen)', () => {
    const editor = motorEditor();
    must(
      editor.execute(
        numberWires({
          scope: { type: 'project' },
          overwrite: 'none',
          settings: settingsWith({ mode: 'perWire' }),
        }),
      ),
    );
    const state = editor.getState();
    const numbers = wires(state)
      .map((w) => w.attributes.number)
      .filter((n) => !['L1', 'L2', 'L3', 'PE', 'N'].includes(n));
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(numbers.length).toBeGreaterThan(Object.keys(MotorStarterCounterGolden).length - 5);
    expect(numbers.map(Number).sort((a, b) => a - b)).toEqual(numbers.map((_, i) => i + 1));
  });

  it('manuelle Nummer bleibt bei auto (Netz übernimmt sie), wird bei all ersetzt', () => {
    const editor = motorEditor();
    const net = wiresOfNet(editor.getState(), '~-K1:13');
    expect(net.length).toBeGreaterThan(1);
    const manualId = def(net[0]).id;
    must(editor.execute(updateWires([manualId], { attributes: { number: 'M7' } })));
    expect(wireOf(editor.getState(), manualId).attributes.numberSource).toBe('manual');

    must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'auto' })));
    let state = editor.getState();
    expect(wireOf(state, manualId).attributes).toMatchObject({
      number: 'M7',
      numberSource: 'manual',
    });
    for (const w of wiresOfNet(state, '~-K1:13')) {
      expect(w.attributes.number).toBe('M7');
      if (w.id !== manualId) expect(w.attributes.numberSource).toBe('auto');
    }
    // Übrige Netze unverändert gezählt; das Netz mit M7 verbraucht keinen Zähler.
    expect(numbersByNet(state)['~-F2:95']).toEqual(['14']);

    must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'all' })));
    state = editor.getState();
    expect(wireOf(state, manualId).attributes).toMatchObject({
      number: '14',
      numberSource: 'auto',
    });
    expect(numbersByNet(state)).toEqual(MotorStarterCounterGolden);
  });

  it('kollisionsfrei: der Zähler überspringt nicht ersetzte Nummern anderer Netze', () => {
    const editor = motorEditor();
    const id = def(wiresOfNet(editor.getState(), '~-F2:96')[0]).id;
    must(editor.execute(updateWires([id], { attributes: { number: '3' } })));
    must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'auto' })));
    const byNet = numbersByNet(editor.getState());
    expect(byNet['~-F1:2']).toEqual(['2']);
    expect(byNet['~-F2:1']).toEqual(['4']);
    expect(byNet['~-F2:96']).toEqual(['3']);
    const all = Object.entries(byNet).map(([, n]) => def(n[0]));
    expect(new Set(all).size).toBe(all.length);
  });

  it('Potenzialname kollidiert mit nicht ersetzter Handnummer eines anderen Netzes: abgelehnt (wireNumberCollision)', () => {
    // Review M3/M1: Netz L1 trägt das Potenzial L1, ein anderes Netz die Handnummer „L1“.
    const editor = motorEditor();
    const id = def(wiresOfNet(editor.getState(), '~-F2:96')[0]).id;
    must(editor.execute(updateWires([id], { attributes: { number: 'L1' } })));
    for (const overwrite of ['none', 'auto'] as const) {
      expectInvalid(
        editor,
        numberWires({ scope: { type: 'project' }, overwrite }),
        'wireNumberCollision',
      );
    }
    const r = editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'auto' }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.params?.['number']).toBe('L1');
    // Nur die Leitungen des L1-Netzes im Bereich: ebenso abgelehnt.
    const l1Ids = wiresOfNet(editor.getState(), 'L1').map((w) => w.id);
    expectInvalid(
      editor,
      numberWires({ scope: { type: 'wires', wireIds: l1Ids }, overwrite: 'none' }),
      'wireNumberCollision',
    );
    // Mit `all` wird die Handnummer ersetzt; dann keine Kollision.
    must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'all' })));
    expect(numbersByNet(editor.getState())).toEqual(MotorStarterCounterGolden);
  });

  it('Handnummer gleich dem eigenen Potenzialnamen ist keine Kollision', () => {
    const editor = motorEditor();
    const [first] = wiresOfNet(editor.getState(), 'L1');
    must(editor.execute(updateWires([def(first).id], { attributes: { number: 'L1' } })));
    must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'none' })));
    expect(numbersByNet(editor.getState())).toEqual(MotorStarterCounterGolden);
  });

  it('zweiter Lauf mit none ändert nichts; auto ist idempotent', () => {
    const editor = motorEditor();
    must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'none' })));
    const state = editor.getState();
    const label = editor.undoLabelKey();
    const r = must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'none' })));
    expect(r.changes).toEqual([]);
    expect(canon(editor.getState())).toBe(canon(state));
    expect(editor.undoLabelKey()).toBe(label);
    const r2 = must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'auto' })));
    expect(r2.changes).toEqual([]);
  });

  it('ein Undo-Schritt; Undo stellt den Ausgangszustand her, Redo das Ergebnis', () => {
    const editor = motorEditor();
    const start = canon(editor.getState());
    must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'none' })));
    const end = canon(editor.getState());
    expect(editor.undoLabelKey()).toBe('commands.numberWires');
    must(editor.undo());
    expect(canon(editor.getState())).toBe(start);
    expect(editor.canUndo()).toBe(false);
    must(editor.redo());
    expect(canon(editor.getState())).toBe(end);
  });

  it('Netzliste enthält die Nummern', () => {
    const editor = motorEditor();
    must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'none' })));
    const netlist = netlistOf(editor.getState());
    for (const net of netlist.nets) {
      const expected = MotorStarterCounterGolden[net.name];
      if (expected === undefined) continue;
      expect([...new Set(net.wires.map((w) => w.number))]).toEqual(expected);
    }
    expect(netlist.nets.flatMap((n) => n.wires).every((w) => w.number !== '')).toBe(true);
  });
});

describe('numberWires – Bereich und Fehler', () => {
  it('Seitenbereich: nur Leitungen der Seite; seitenübergreifendes Netz übernimmt vorhandene Nummer', () => {
    const editor = motorEditor();
    const state0 = editor.getState();
    const page1 = def([...state0.pages.values()].find((p) => p.number === 1));
    const page2 = def([...state0.pages.values()].find((p) => p.number === 2));
    must(
      editor.execute(
        numberWires({ scope: { type: 'pages', pageIds: [page1.id] }, overwrite: 'none' }),
      ),
    );
    let state = editor.getState();
    for (const w of wires(state)) {
      expect(w.attributes.number !== '').toBe(w.pageId === page1.id);
    }
    must(
      editor.execute(
        numberWires({ scope: { type: 'pages', pageIds: [page2.id] }, overwrite: 'none' }),
      ),
    );
    state = editor.getState();
    expect(numbersByNet(state)).toEqual(MotorStarterCounterGolden);
  });

  it('Leitungsbereich: nur die genannten Leitungen', () => {
    const editor = motorEditor();
    const target = wiresOfNet(editor.getState(), '~-F2:96');
    const one = def(target[0]).id;
    must(
      editor.execute(
        numberWires({ scope: { type: 'wires', wireIds: [one, one] }, overwrite: 'none' }),
      ),
    );
    const state = editor.getState();
    expect(wireOf(state, one).attributes.number).toBe('1');
    expect(wires(state).filter((w) => w.attributes.number !== '')).toHaveLength(1);
  });

  it('gesperrter Layer: bei Projekt übersprungen, bei ausdrücklicher Leitung abgelehnt', () => {
    const editor = motorEditor();
    must(editor.execute(updateLayer(BuiltinIds.layers.wires, { locked: true })));
    const id = def(wires(editor.getState())[0]).id;
    expectInvalid(
      editor,
      numberWires({ scope: { type: 'wires', wireIds: [id] }, overwrite: 'none' }),
      'layerLocked',
    );
    const r = must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'none' })));
    expect(r.changes).toEqual([]);
  });

  it('Fehler: unbekannte Seite/Leitung, falsche Objektart, ungültige Vorlage/Einstellungen', () => {
    const editor = motorEditor();
    const symbol = def(
      [...editor.getState().pageObjects.values()].find((o) => o.kind === 'symbol'),
    );
    expectInvalid(
      editor,
      numberWires({ scope: { type: 'pages', pageIds: ['nope'] }, overwrite: 'none' }),
      'unknownPage',
    );
    expectInvalid(
      editor,
      numberWires({ scope: { type: 'wires', wireIds: ['nope'] }, overwrite: 'none' }),
      'unknownObject',
    );
    expectInvalid(
      editor,
      numberWires({ scope: { type: 'wires', wireIds: [symbol.id] }, overwrite: 'none' }),
      'wrongObjectKind',
    );
    expectInvalid(
      editor,
      numberWires({
        scope: { type: 'project' },
        overwrite: 'none',
        settings: settingsWith({ template: 'W{nr}' }),
      }),
      'invalidWireNumberTemplate',
    );
    expectInvalid(
      editor,
      numberWires({
        scope: { type: 'project' },
        overwrite: 'none',
        settings: settingsWith({ counterDigits: 9 }),
      }),
      'invalidNumberingSettings',
    );
  });

  it('zu lange Nummer wird abgelehnt (WireLimits.numberMaxLength), nichts geändert', () => {
    const editor = motorEditor();
    expectInvalid(
      editor,
      numberWires({
        scope: { type: 'project' },
        overwrite: 'none',
        settings: settingsWith({ template: `${'X'.repeat(30)}{counter}`, counterStart: 99 }),
      }),
      'wireNumberTooLong',
    );
  });

  it('Zählerüberlauf wird abgelehnt', () => {
    const editor = motorEditor();
    expectInvalid(
      editor,
      numberWires({
        scope: { type: 'project' },
        overwrite: 'none',
        settings: settingsWith({ counterStart: 999_999 }),
      }),
      'wireNumberRangeExhausted',
    );
  });
});

describe('removeWireNumbers', () => {
  it('leert Nummer und Herkunft, ein Undo-Schritt, Fehlerfälle ändern nichts', () => {
    const editor = motorEditor();
    must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'none' })));
    const numbered = canon(editor.getState());
    const ids = wiresOfNet(editor.getState(), '~-K1:13').map((w) => w.id);
    must(editor.execute(removeWireNumbers(ids)));
    expect(editor.undoLabelKey()).toBe('commands.removeWireNumbers');
    for (const id of ids) {
      expect(wireOf(editor.getState(), id).attributes).toMatchObject({
        number: '',
        numberSource: 'none',
      });
    }
    const r = must(editor.execute(removeWireNumbers(ids)));
    expect(r.changes).toEqual([]);
    must(editor.undo());
    expect(canon(editor.getState())).toBe(numbered);
    expectInvalid(editor, removeWireNumbers(['nope']), 'unknownObject');
    const symbol = def(
      [...editor.getState().pageObjects.values()].find((o) => o.kind === 'symbol'),
    );
    expectInvalid(editor, removeWireNumbers([symbol.id]), 'wrongObjectKind');
  });
});

describe('Nummerieren beim Zeichnen (numberOnDraw)', () => {
  function drawingEditor(numberOnDraw: boolean): DocumentEditor {
    const editor = motorEditor();
    const s = editor.getState().settings;
    must(
      editor.execute(
        updateSettings({
          wires: { ...s.wires, numbering: { ...s.wires.numbering, numberOnDraw } },
        }),
      ),
    );
    must(editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'none' })));
    return editor;
  }

  const page1 = (editor: DocumentEditor): EntityId =>
    def([...editor.getState().pages.values()].find((p) => p.number === 1)).id;

  it('aus: neue Leitung bleibt ohne Nummer', () => {
    const editor = drawingEditor(false);
    const before = editor.getState();
    must(
      editor.execute(
        drawWire({ pageId: page1(editor), from: free(20_000, 4_000), to: free(24_000, 4_000) }),
      ),
    );
    const added = wires(editor.getState()).filter((w) => !before.pageObjects.has(w.id));
    expect(added.map((w) => w.attributes.numberSource)).toEqual(['none']);
  });

  it('ein: neue Leitung bekommt die nächste freie Nummer im selben Undo-Schritt', () => {
    const editor = drawingEditor(true);
    const before = editor.getState();
    must(
      editor.execute(
        drawWires([
          { pageId: page1(editor), from: free(20_000, 4_000), to: free(24_000, 4_000) },
          { pageId: page1(editor), from: free(20_000, 6_000), to: free(24_000, 6_000) },
        ]),
      ),
    );
    const added = wires(editor.getState()).filter((w) => !before.pageObjects.has(w.id));
    expect(added.map((w) => w.attributes.number).sort()).toEqual(['17', '18']);
    expect(added.every((w) => w.attributes.numberSource === 'auto')).toBe(true);
    must(editor.undo());
    expect(canon(editor.getState())).toBe(canon(before));
  });

  it('ein: Abzweig auf ein nummeriertes Netz übernimmt dessen Nummer', () => {
    const editor = drawingEditor(true);
    const before = editor.getState();
    const target = def(wiresOfNet(before, '~-F1:2')[0]);
    const p = wireReferencePoint(before, target);
    must(
      editor.execute(
        drawWire({
          pageId: target.pageId,
          from: { type: 'onWire', wireId: target.id, point: p },
          to: free(p.x - 2_000, p.y),
        }),
      ),
    );
    const state = editor.getState();
    for (const w of wiresOfNet(state, '~-F1:2')) expect(w.attributes.number).toBe('2');
  });

  it('ein: vorgegebene Nummer beim Zeichnen bleibt manuell', () => {
    const editor = drawingEditor(true);
    const before = editor.getState();
    must(
      editor.execute(
        drawWire({
          pageId: page1(editor),
          from: free(20_000, 4_000),
          to: free(24_000, 4_000),
          attributes: { number: 'X1' },
        }),
      ),
    );
    const added = wires(editor.getState()).filter((w) => !before.pageObjects.has(w.id));
    expect(added.map((w) => w.attributes)).toMatchObject([
      { number: 'X1', numberSource: 'manual' },
    ]);
  });
});

describe('Leistung: Projekt nummerieren', () => {
  it('Perf-Seite 2 000 Symbole + 3 000 orthogonale Leitungen: numberWires (prepare) < 1 s', () => {
    const base = buildEmptySnapshot();
    const pageId = createSequentialIdGenerator('t1c-perf-page')();
    const sym = generatePerfSymbols(pageId, 2000, 11);
    const perfWires = generatePerfWires(pageId, sym.objects, 3000, 11, {
      orthogonal: { projectSymbols: sym.projectSymbols },
    });
    const state = must(
      createDocumentState({
        ...base,
        pages: [
          {
            id: pageId,
            kind: 'schematic',
            functionNodeId: null,
            locationNodeId: null,
            number: 1,
            title: '',
            format: 'A3',
            orientation: 'landscape',
            templateId: BuiltinIds.defaultTitleBlockTemplate,
            gridSize: null,
            fieldValues: {},
          },
        ],
        pageObjects: [...sym.objects, ...perfWires],
        devices: [...sym.devices],
        projectSymbols: [...sym.projectSymbols],
      }),
    );
    for (const w of perfWires.slice(0, 200)) expectOrthogonal(pointsOf(state, w.id));
    const cmd = numberWires({ scope: { type: 'project' }, overwrite: 'auto' });
    const ctx = { state, generateId: createSequentialIdGenerator('t1c-perf') };
    let changes = 0;
    const ms = medianMs(3, () => {
      changes = must(cmd.prepare(ctx)).changes.length;
    });
    console.info(
      `Nummerieren: 3000 Leitungen, ${String(changes)} Änderungen, Median ${ms.toFixed(1)} ms`,
    );
    expect(changes).toBeGreaterThan(0);
    expect(ms).toBeLessThan(1000);
  });
});
