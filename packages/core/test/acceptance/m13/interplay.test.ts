import { describe, expect, it } from 'vitest';
import {
  computeConnectivity,
  createDeviceDesignationFormatter,
  deleteAndCloseWires,
  duplicatePage,
  moveText,
  resetAllTexts,
  runRuleCheck,
  updateWires,
  type DocumentState,
  type SymbolInstanceObject,
  type WireObject,
} from '../../../src/index';
import { must } from '../../helpers';
import {
  atConnector,
  atFree,
  bench,
  click,
  connector,
  continuation,
  draw,
  lib,
  put,
  wires,
  type Bench,
} from '../../wiring/placementHelpers';

/** M13 T8: Zusammenspiel der neuen Funktionen. */

const symbols = (state: DocumentState): SymbolInstanceObject[] =>
  [...state.pageObjects.values()].filter((o): o is SymbolInstanceObject => o.kind === 'symbol');

/** Wirksame Anschlussnamen eines Symbols. */
const names = (state: DocumentState, s: SymbolInstanceObject): string => {
  const definition = state.projectSymbols.get(s.symbolId)?.definition;
  return (definition?.connections ?? [])
    .map((c) => s.connectionNames[c.id] ?? c.defaultName)
    .join('/');
};

const duplicateNames = (state: DocumentState): string[] =>
  runRuleCheck({
    state,
    connectivity: computeConnectivity(state),
    formatDevice: createDeviceDesignationFormatter(
      state.structureNodes,
      state.settings.designationStyle,
    ),
  })
    .messages.filter((m) => m.code === 'device.duplicateConnectionName')
    .map((m) => String(m.params?.['connection']));

const contents = (state: DocumentState) => ({
  pages: new Map(state.pages),
  objects: new Map(state.pageObjects),
  devices: new Map(state.devices),
  potentials: new Map(state.potentials),
  symbols: new Map(state.projectSymbols),
});

/** Leitung 24V → freies Ende. */
function strand(b: Bench): string {
  const supply = connector(b, '24V', 4_000, 2_000, 'down');
  return draw(b, atConnector(supply), atFree(4_000, 20_000));
}

describe('SPS-Symbol', () => {
  it('Relaisausgang wird in eine Leitung eingesetzt und wieder entfernt', () => {
    const b = bench();
    strand(b);
    const relay = click(b, 'plc.relay', 4_000, 6_000);
    expect(lib('plc.relay').functionKind.startsWith('plc')).toBe(true);
    expect(wires(b.state())).toHaveLength(2);
    expect(b.state().getAttachedWireIds(relay.id)).toHaveLength(2);
    must(b.editor.execute(deleteAndCloseWires([relay.id])));
    expect(wires(b.state())).toHaveLength(1);
  });
});

describe('Potenzialverbinder und Unterbrechungsstelle an einer Leitung', () => {
  it.each([
    [
      'Potenzialverbinder',
      (b: Bench, y: number) => connector(b, '0V', 4_000, y, 'down', { auto: true }),
    ],
    ['Unterbrechungsstelle', (b: Bench, y: number) => continuation(b, 'X', 4_000, y, 'down', true)],
  ])('%s: ein Anschluss trennt die Leitung nicht auf', (_name, place) => {
    const b = bench();
    const id = strand(b);
    const before = b.state().pageObjects.get(id);
    const placed = place(b, 10_000);
    expect(b.state().pageObjects.get(id)).toEqual(before);
    expect(wires(b.state())).toHaveLength(1);
    expect(b.state().getAttachedWireIds(placed)).toHaveLength(0);
  });
});

/** Spule, Schließer in der Leitung und ein loser Öffner am selben Gerät, Texte verschoben. */
function scene(b: Bench) {
  const coil = put(b, 'coil.contactor', 12_000, 4_000);
  const deviceId = coil.deviceId ?? '';
  const id = strand(b);
  must(
    b.editor.execute(updateWires([id], { attributes: { number: '5', numberSource: 'manual' } })),
  );
  must(
    b.editor.execute(moveText({ objectId: id, kind: 'wireLabel', key: '' }, { x: 300, y: -200 })),
  );
  const contact = click(b, 'contact.no', 4_000, 8_000, { deviceId });
  const second = put(b, 'contact.no', 12_000, 12_000, { deviceId });
  must(
    b.editor.execute(
      moveText({ objectId: coil.id, kind: 'contactMirror', key: '' }, { x: 500, y: 150 }),
    ),
  );
  return { coil, contact, second, wireId: id };
}

describe('verschobener Text und Einsetzen', () => {
  it('der erste Teil behält die Lage der Nummer, Schließen bringt sie wieder', () => {
    const b = bench();
    const { contact, wireId, coil } = scene(b);
    const first = b.state().pageObjects.get(wireId) as WireObject;
    expect(first.label?.offset).toEqual({ x: 300, y: -200 });
    const others = wires(b.state()).filter((w) => w.id !== wireId);
    expect(others.map((w) => w.label?.offset)).toEqual([undefined]);
    must(b.editor.execute(deleteAndCloseWires([contact.id])));
    const closed = wires(b.state());
    expect(closed).toHaveLength(1);
    expect(closed[0]?.label?.offset).toEqual({ x: 300, y: -200 });
    expect(
      (b.state().pageObjects.get(coil.id) as SymbolInstanceObject).textPlacements,
    ).toMatchObject({ contactMirror: { offset: { x: 500, y: 150 } } });
  });
});

describe('Seite duplizieren', () => {
  it('Kontakte der Kopie zählen weiter, verschobene Texte bleiben', () => {
    const b = bench();
    const { coil, contact, second } = scene(b);
    expect([names(b.state(), contact), names(b.state(), second)]).toEqual(['13/14', '23/24']);
    must(b.editor.execute(duplicatePage(b.pageId)));
    const state = b.state();
    const copies = symbols(state).filter((s) => s.pageId !== b.pageId);
    expect(
      copies
        .filter((s) => names(state, s).includes('/') && s.symbolId === contact.symbolId)
        .map((s) => names(state, s))
        .sort(),
    ).toEqual(['33/34', '43/44']);
    const coilCopy = copies.find((s) => s.symbolId === coil.symbolId);
    expect(coilCopy?.textPlacements).toMatchObject({
      contactMirror: { offset: { x: 500, y: 150 } },
    });
    const wireCopies = wires(state).filter((w) => w.pageId !== b.pageId);
    expect(wireCopies.map((w) => w.label?.offset).filter((o) => o !== undefined)).toEqual([
      { x: 300, y: -200 },
    ]);
    // Doppelt ist nur die kopierte Spule selbst, kein Kontakt.
    expect(duplicateNames(state).sort()).toEqual(['A1', 'A2']);
  });
});

describe('Undo-Kette quer durch die neuen Funktionen', () => {
  it('alles zurück und wieder vor ergibt je denselben Stand', () => {
    const b = bench();
    const initial = contents(b.state());
    const stages: (typeof initial)[] = [];
    const note = (): void => {
      stages.push(contents(b.state()));
    };
    const coil = put(b, 'coil.contactor', 12_000, 4_000);
    strand(b);
    note();
    const contact = click(b, 'contact.no', 4_000, 8_000, { deviceId: coil.deviceId ?? '' });
    note();
    must(
      b.editor.execute(
        moveText({ objectId: coil.id, kind: 'contactMirror', key: '' }, { x: 500, y: 150 }),
      ),
    );
    note();
    must(b.editor.execute(duplicatePage(b.pageId)));
    note();
    must(b.editor.execute(deleteAndCloseWires([contact.id])));
    note();
    must(b.editor.execute(resetAllTexts([coil.id])));
    note();

    // Rückwärts bis zum Anfang: jeder notierte Stand kommt wieder.
    for (let i = stages.length - 2; i >= 0; i--) {
      must(b.editor.undo());
      expect(contents(b.state())).toEqual(stages[i]);
    }
    // Spule, Verbinder und Leitung
    for (let i = 0; i < 3; i++) must(b.editor.undo());
    expect(contents(b.state())).toEqual(initial);
    while (b.editor.canRedo()) must(b.editor.redo());
    expect(contents(b.state())).toEqual(stages.at(-1));
  });
});
