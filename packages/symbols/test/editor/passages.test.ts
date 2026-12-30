import {
  resolveContactPoles,
  resolvePotentialPaths,
  type ConnectionDirection,
  type FunctionKind,
  type SymbolDefinition,
} from '@ecad/core';
import { describe, expect, it } from 'vitest';
import {
  addConnection,
  builtinLibrary,
  createSymbolDraftEditor,
  deleteElements,
  moveElements,
  newSymbolDefinition,
  setMetadata,
  setPathContactKind,
  setPerPathContactKinds,
  transformElements,
  type TransformOp,
} from '../../src/index';

/** M14 T7: Kontaktart je Durchgang im Symbol-Editor (ADR 0090). */

const G = 400;
type R<T> = { ok: true; value: T } | { ok: false; error: unknown };
function unwrap<T>(r: R<T>): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}
type Conn = readonly [name: string, x: number, y: number, direction: ConnectionDirection];

function add(d: SymbolDefinition, [defaultName, x, y, direction]: Conn): SymbolDefinition {
  return unwrap(addConnection(d, G, { position: { x, y }, direction, defaultName }));
}
const four: readonly Conn[] = [
  ['13', 0, -800, 'up'],
  ['14', 0, 800, 'down'],
  ['21', 800, -800, 'up'],
  ['22', 800, 800, 'down'],
];
const draftOf = (conns: readonly Conn[], kind: FunctionKind = 'selectorSwitch') =>
  conns.reduce(add, newSymbolDefinition(kind));
const mixed = (): SymbolDefinition => setPerPathContactKinds(draftOf(four), true);

/** `13-14 NO` je Durchgang in Richtung des Potenzials. */
function show(d: SymbolDefinition): string[] {
  const name = (id: string) => d.connections.find((c) => c.id === id)?.defaultName ?? id;
  return (d.potentialPaths ?? []).map(
    ([a, b], i) => `${name(a)}-${name(b)} ${String(d.pathContactKinds?.[i])}`,
  );
}
const refs = (d: SymbolDefinition, ...names: string[]) =>
  names.map((n) => ({
    type: 'connection' as const,
    index: d.connections.findIndex((c) => c.defaultName === n),
  }));
/** Änderung wie in der Oberfläche: über den Editor mit Prüfung. */
function edit(d: SymbolDefinition, change: (d: SymbolDefinition) => SymbolDefinition) {
  const editor = createSymbolDraftEditor(d, G);
  unwrap(editor.apply('test', change));
  return editor;
}
const all = (d: SymbolDefinition) => refs(d, ...d.connections.map((c) => c.defaultName));
const turn = (d: SymbolDefinition, op: TransformOp) =>
  edit(d, (x) => unwrap(transformElements(x, all(x), { x: 0, y: 0 }, op, G))).getDraft();

describe('ein- und ausschalten', () => {
  it('schlägt die Kontaktart je Durchgang vor und lässt sich zurücknehmen', () => {
    const before = draftOf(four);
    const on = mixed();
    expect(show(on)).toEqual(['13-14 NO', '21-22 NC']);
    expect(resolveContactPoles(on).map((p) => p.kind)).toEqual(['NO', 'NC']);
    expect(setPerPathContactKinds(on, false)).toEqual(before);
    expect(setPerPathContactKinds(on, true)).toBe(on);
  });

  it('eigene Durchgänge der Bibliothek bleiben beim Ausschalten', () => {
    const own = { ...draftOf(four), potentialPaths: [['c1', 'c4']] as const };
    expect(setPerPathContactKinds(setPerPathContactKinds(own, true), false)).toEqual(own);
  });

  it('jedes mitgelieferte Kontaktsymbol lässt sich umstellen, ohne dass ein Netz sich ändert', () => {
    for (const s of builtinLibrary.symbols) {
      if (resolveContactPoles(s).length === 0) continue;
      const on = setPerPathContactKinds(s, true);
      expect(edit(s, () => on).validate().ok).toBe(true);
      expect(resolvePotentialPaths(on)).toEqual(resolvePotentialPaths(s));
    }
  });

  it('eine Kontaktart setzen', () => {
    expect(show(setPathContactKind(mixed(), 0, 'NC'))).toEqual(['13-14 NC', '21-22 NC']);
    const plain = draftOf(four);
    expect(setPathContactKind(plain, 0, 'NC')).toBe(plain);
  });
});

describe('Durchgänge folgen der Zeichnung', () => {
  it('neues Kontaktpaar bekommt einen Durchgang, vorhandene Arten bleiben', () => {
    const flipped = setPathContactKind(mixed(), 0, 'NC');
    const d = edit(flipped, (x) =>
      add(add(x, ['33', 1600, -800, 'up']), ['34', 1600, 800, 'down']),
    ).getDraft();
    expect(show(d)).toEqual(['13-14 NC', '21-22 NC', '33-34 NO']);
  });

  it('einzeln gesetzte Anschlüsse: der Zwischenstand hinterlässt nichts', () => {
    const editor = createSymbolDraftEditor(mixed(), G);
    unwrap(editor.apply('a', (x) => add(x, ['31', 1600, -800, 'up'])));
    unwrap(editor.apply('b', (x) => add(x, ['32', 1600, 800, 'down'])));
    expect(show(editor.getDraft())).toEqual(['13-14 NO', '21-22 NC', '31-32 NC']);
  });

  it('gelöschter Anschluss nimmt seinen Durchgang mit, Rückgängig stellt ihn her', () => {
    const editor = edit(mixed(), (x) => unwrap(deleteElements(x, refs(x, '13', '14'))));
    expect(show(editor.getDraft())).toEqual(['21-22 NC']);
    editor.undo();
    expect(show(editor.getDraft())).toEqual(['13-14 NO', '21-22 NC']);
  });

  it('verschobener Kontakt behält seine Art', () => {
    const d = edit(mixed(), (x) =>
      unwrap(moveElements(x, refs(x, '21', '22'), -1600, 0, G)),
    ).getDraft();
    expect(show(d)).toEqual(['21-22 NC', '13-14 NO']);
  });

  it('waagerecht gedreht bleiben die Durchgänge; einmal herum ist alles wie vorher', () => {
    let d = turn(mixed(), 'rotate90');
    expect(show(d).toSorted()).toEqual(['13-14 NO', '21-22 NC']);
    d = turn(d, 'rotate90');
    // Auf dem Kopf fließt das Potenzial weiter von oben nach unten.
    expect(show(d).toSorted()).toEqual(['14-13 NO', '22-21 NC']);
    d = turn(turn(d, 'rotate90'), 'rotate90');
    expect(show(d)).toEqual(['13-14 NO', '21-22 NC']);
    expect(show(turn(mixed(), 'rotate180')).toSorted()).toEqual(['14-13 NO', '22-21 NC']);
  });

  it('Wechsel zu einer Funktion ohne Durchgang hinterlässt keine Felder', () => {
    const d = edit(mixed(), (x) => unwrap(setMetadata(x, { functionKind: 'coil' }))).getDraft();
    expect('potentialPaths' in d || 'pathContactKinds' in d).toBe(false);
    const other = edit(mixed(), (x) => unwrap(setMetadata(x, { functionKind: 'keySwitch' })));
    expect(show(other.getDraft())).toEqual(['13-14 NO', '21-22 NC']);
  });

  it('abweichende Durchgänge werden nicht angefasst', () => {
    const [a = '', , , e = ''] = draftOf(four).connections.map((c) => c.id);
    const own: SymbolDefinition = {
      ...draftOf(four),
      potentialPaths: [[a, e]],
      pathContactKinds: ['NC'],
    };
    const d = edit(own, (x) => add(x, ['33', 1600, -800, 'up'])).getDraft();
    expect(show(d)).toEqual(['13-22 NC']);
  });

  it('ohne Kontaktart je Durchgang ändert der Editor nichts zusätzlich', () => {
    const d = edit(draftOf(four), (x) => add(x, ['33', 1600, -800, 'up'])).getDraft();
    expect('potentialPaths' in d || 'pathContactKinds' in d).toBe(false);
  });
});
