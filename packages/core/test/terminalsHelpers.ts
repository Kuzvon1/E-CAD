import { expect } from 'vitest';
import type {
  ChangeSet,
  Command,
  DocumentEditor,
  DocumentState,
  EntityId,
  StripEntry,
  SymbolInstanceObject,
} from '../src/index';
import { createDocumentEditor, createDocumentState, toDocumentSnapshot } from '../src/index';
import { buildGoldenTerminalCable, createSequentialIdGenerator } from '../src/test-support/index';
import { canon, def, must } from './helpers';

export const UNKNOWN = '00000000-0000-4000-8000-0000000000fe';

export const golden = buildGoldenTerminalCable();

/** Editor über dem Beispielprojekt „Förderband“. */
export function tcEditor(prefix = 'tc'): DocumentEditor {
  return createDocumentEditor(must(createDocumentState(golden.snapshot)), {
    generateId: createSequentialIdGenerator(prefix),
    now: () => 0,
    undoLimit: 1000,
  });
}

/** Ausführen, ein Undo-Schritt, Undo/Redo bytegleich, Laden des Ergebnisses gültig. */
export function roundtrip(editor: DocumentEditor, cmd: Command): ChangeSet {
  const before = canon(editor.getState());
  const depth = editor.undoLabelKey();
  const cs = must(editor.execute(cmd));
  const after = canon(editor.getState());
  expect(after).not.toBe(before);
  expect(editor.undoLabelKey()).toBe(cmd.labelKey);
  must(editor.undo());
  expect(canon(editor.getState())).toBe(before);
  expect(editor.undoLabelKey()).toBe(depth);
  must(editor.redo());
  expect(canon(editor.getState())).toBe(after);
  expectLoadable(editor.getState());
  return cs;
}

/** Zustand übersteht Speichern/Laden (Validator grün). */
export function expectLoadable(state: DocumentState): void {
  const again = createDocumentState(toDocumentSnapshot(state, 'check', 0));
  if (!again.ok) throw new Error(JSON.stringify(again.error));
}

/** Befehlsfehler mit Grund; Zustand unverändert; Befehlsfehler tragen kein `params.field`. */
export function expectReject(editor: DocumentEditor, cmd: Command, reason: string): void {
  const before = editor.getState();
  const r = editor.execute(cmd);
  expect(r.ok).toBe(false);
  if (!r.ok) {
    expect(r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
    expect(r.error.params?.['reason']).toBe(reason);
    expect(r.error.params?.['field']).toBeUndefined();
  }
  expect(editor.getState()).toBe(before);
}

export function entriesOf(state: DocumentState, stripId: EntityId): StripEntry[] {
  return state
    .getStripEntryIds(stripId)
    .map((id) => def(state.stripEntries.get(id)))
    .sort((a, b) => a.sortIndex - b.sortIndex);
}

/** Namen (bzw. `[art]` bei Zubehör) in Leistenreihenfolge. */
export function namesOf(state: DocumentState, stripId: EntityId): string[] {
  return entriesOf(state, stripId).map((e) =>
    e.kind === 'accessory' ? `[${e.accessory}]` : e.name,
  );
}

export function entryByName(state: DocumentState, stripId: EntityId, name: string): StripEntry {
  return def(entriesOf(state, stripId).find((e) => e.kind !== 'accessory' && e.name === name));
}

export function stripId(name: 'X1' | 'X2' | 'X3' | 'X10'): EntityId {
  return def(golden.ids.strips[name]);
}

export function cableId(name: 'W1' | 'W2' | 'W3'): EntityId {
  return def(golden.ids.cables[name]);
}

/** Leitung n (1-basiert wie im Plan). */
export function wireNo(n: number): EntityId {
  return def(golden.ids.wires[n - 1]);
}

export function symbolInstances(state: DocumentState): SymbolInstanceObject[] {
  return [...state.pageObjects.values()].filter(
    (o): o is SymbolInstanceObject => o.kind === 'symbol',
  );
}

/** Projektsymbol nach Bibliotheksschlüssel (`terminal`, `socket.pin`, …). */
export function projectSymbolId(state: DocumentState, key: string): EntityId {
  return def([...state.projectSymbols.values()].find((s) => s.definition.key === key)).id;
}

/** IDs der in einem ChangeSet neu angelegten Entitäten einer Art. */
export function createdIds(cs: ChangeSet, kind: string): EntityId[] {
  return cs.changes
    .filter((c) => c.kind === kind && c.before === null && c.after !== null)
    .map((c) => c.id);
}
