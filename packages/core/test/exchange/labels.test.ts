import { describe, expect, it } from 'vitest';
import {
  DeviceLimits,
  buildLabelExchange,
  canonicalJson,
  createDocumentEditor,
  createDocumentState,
  createLabelImportCommand,
  planLabelImport,
  toDocumentSnapshot,
  type DocumentSnapshot,
  type DocumentState,
  type LabelEntry,
  type LabelEntryKind,
  type LabelFileEntry,
} from '../../src/index';
import {
  buildGoldenCabinetDocument,
  createSequentialIdGenerator,
} from '../../src/test-support/index';
import { must } from '../helpers';

/** M9 T3-2: Beschriftungsimport. */

/** Beispielschrank mit zwei Gruppenschildern (in der Mitte und am Ende von `X1`). */
function snapshot(): DocumentSnapshot {
  const base = buildGoldenCabinetDocument();
  const first = base.stripEntries.find((e) => e.kind === 'terminal' && e.name === 'N');
  if (first === undefined) throw new Error('terminal N missing');
  const marker = (id: string, sortIndex: number, label: string) => ({
    id,
    stripId: first.stripId,
    sortIndex,
    kind: 'accessory' as const,
    accessory: 'groupMarker' as const,
    label,
  });
  const id = createSequentialIdGenerator('marker');
  return {
    ...base,
    stripEntries: [...base.stripEntries, marker(id(), 45, 'Nullleiter'), marker(id(), 999, 'Ende')],
  };
}

const state = (): DocumentState => must(createDocumentState(snapshot()));
const normalized = (s: DocumentState): string => canonicalJson(toDocumentSnapshot(s, '', 0));

/** Eintrag der Datei: unbearbeitet, wenn `text` fehlt. */
const fileEntry = (e: LabelEntry, text = e.text, row = 2): LabelFileEntry => ({
  kind: e.kind,
  id: e.id,
  designation: e.designation,
  text,
  exported: e.text,
  sheet: 'Blatt',
  row,
});

const Kinds: readonly LabelEntryKind[] = ['device', 'terminal', 'groupMarker', 'page', 'structure'];

const model = buildLabelExchange(state(), 'de').entries;
const first = (kind: LabelEntryKind): LabelEntry => {
  const e = model.find((x) => x.kind === kind);
  if (e === undefined) throw new Error(kind);
  return e;
};

const editorOf = () =>
  createDocumentEditor(state(), { generateId: createSequentialIdGenerator('labels') });

describe('buildLabelExchange', () => {
  it('Gruppenschilder nennen die folgende Klemme bzw. das Ende', () => {
    expect(
      model.filter((e) => e.kind === 'groupMarker').map((e) => [e.designation, e.info, e.text]),
    ).toEqual([
      ['=A1+S1-X1', 'vor =A1+S1-X1:N', 'Nullleiter'],
      ['=A1+S1-X1', 'am Ende', 'Ende'],
    ]);
  });

  it('übersetzt die Information', () => {
    const en = buildLabelExchange(state(), 'en').entries;
    expect(en.find((e) => e.kind === 'page')?.info).toBe('Schematic');
    expect(en.find((e) => e.kind === 'structure')?.info).toBe('Function');
    expect(en.filter((e) => e.kind === 'groupMarker').map((e) => e.info)).toEqual([
      'before =A1+S1-X1:N',
      'at end',
    ]);
  });
});

describe('planLabelImport / createLabelImportCommand', () => {
  it('unveränderte Datei: nichts zu tun, kein Undo-Schritt', () => {
    const entries = model.map((e) => fileEntry(e));
    expect(planLabelImport(state(), entries)).toEqual({
      items: [],
      unchangedCount: entries.length,
    });
    const editor = editorOf();
    must(editor.execute(createLabelImportCommand(entries, { overwriteConflictIds: [] })));
    expect(editor.canUndo()).toBe(false);
  });

  it.each(Kinds)('%s: update, ein Undo-Schritt, Undo bytegleich', (kind) => {
    const entry = first(kind);
    const file = [fileEntry(entry, 'Neuer Text')];
    expect(planLabelImport(state(), file).items).toMatchObject([
      { action: 'update', kind, before: entry.text, after: 'Neuer Text' },
    ]);
    const editor = editorOf();
    const before = normalized(editor.getState());
    must(editor.execute(createLabelImportCommand(file, { overwriteConflictIds: [] })));
    const after = buildLabelExchange(editor.getState(), 'de').entries;
    expect(after.find((e) => e.id === entry.id)?.text).toBe('Neuer Text');
    must(editor.undo());
    expect(normalized(editor.getState())).toBe(before);
    expect(editor.canUndo()).toBe(false);
  });

  it.each(Kinds)('%s: conflict nur mit ausdrücklicher Auswahl', (kind) => {
    const entry = first(kind);
    const file = [{ ...fileEntry(entry, 'Aus der Datei'), exported: 'Früher' }];
    expect(planLabelImport(state(), file).items).toMatchObject([{ action: 'conflict' }]);
    const textAfter = (ids: readonly string[]): string | undefined => {
      const editor = editorOf();
      must(editor.execute(createLabelImportCommand(file, { overwriteConflictIds: ids })));
      return buildLabelExchange(editor.getState(), 'de').entries.find((e) => e.id === entry.id)
        ?.text;
    };
    expect(textAfter([])).toBe(entry.text);
    expect(textAfter([entry.id])).toBe('Aus der Datei');
  });

  it.each(Kinds)('%s: missing', (kind) => {
    const file = [{ ...fileEntry(first(kind), 'x'), id: '00000000-0000-4000-8000-00000000dead' }];
    expect(planLabelImport(state(), file).items).toMatchObject([{ action: 'missing' }]);
    const editor = editorOf();
    must(editor.execute(createLabelImportCommand(file, { overwriteConflictIds: [] })));
    expect(editor.canUndo()).toBe(false);
  });

  it.each(Kinds)('%s: invalid bei zu langem Text, Umbruch und Steuerzeichen', (kind) => {
    for (const text of ['x'.repeat(5_000), 'zwei\nZeilen', 'a\u0007b', 'a\ud800']) {
      const file = [fileEntry(first(kind), text)];
      expect(planLabelImport(state(), file).items).toMatchObject([{ action: 'invalid' }]);
      const editor = editorOf();
      must(
        editor.execute(createLabelImportCommand(file, { overwriteConflictIds: [first(kind).id] })),
      );
      expect(editor.canUndo()).toBe(false);
    }
  });

  it('die Längengrenze ist die der Entität', () => {
    const at = (n: number) =>
      planLabelImport(state(), [fileEntry(first('device'), 'x'.repeat(n))]).items[0]?.action;
    expect(at(DeviceLimits.descriptionMaxLength)).toBe('update');
    expect(at(DeviceLimits.descriptionMaxLength + 1)).toBe('invalid');
  });

  it('findet ein inzwischen umbenanntes Gerät über die ID und nennt das neue Kennzeichen', () => {
    const entry = first('device');
    const s = snapshot();
    const renamed = must(
      createDocumentState({
        ...s,
        devices: s.devices.map((d) => (d.id === entry.id ? { ...d, productCode: 'S99' } : d)),
      }),
    );
    expect(planLabelImport(renamed, [fileEntry(entry, 'Neu')]).items).toMatchObject([
      { action: 'update', designation: '=A1+B1-S99' },
    ]);
  });

  it('ein geleerter Text leert das Feld; nur im Projekt geändert bleibt', () => {
    const entry = first('page');
    expect(planLabelImport(state(), [fileEntry(entry, '')]).items).toMatchObject([
      { action: 'update', after: '' },
    ]);
    // Datei unbearbeitet, Projekt inzwischen anders: kein Konflikt.
    const untouched = { ...fileEntry(entry, 'Alt'), exported: 'Alt' };
    expect(planLabelImport(state(), [untouched])).toEqual({ items: [], unchangedCount: 1 });
  });

  it('falsche Art zur ID ist missing, eine doppelte Zeile invalid', () => {
    const terminal = first('terminal');
    const asMarker = { ...fileEntry(terminal, 'x'), kind: 'groupMarker' as const };
    expect(planLabelImport(state(), [asMarker]).items).toMatchObject([{ action: 'missing' }]);
    const twice = [fileEntry(terminal, 'eins'), fileEntry(terminal, 'zwei', 3)];
    expect(planLabelImport(state(), twice).items.map((i) => i.action)).toEqual([
      'update',
      'invalid',
    ]);
  });

  it('mehrere Arten in einem Schritt', () => {
    const file = Kinds.map((kind) => fileEntry(first(kind), `neu ${kind}`));
    const editor = editorOf();
    const before = normalized(editor.getState());
    must(editor.execute(createLabelImportCommand(file, { overwriteConflictIds: [] })));
    must(editor.undo());
    expect(editor.canUndo()).toBe(false);
    expect(normalized(editor.getState())).toBe(before);
  });
});

describe('Undo-Name', () => {
  it('der Import hat einen eigenen Namen für „Rückgängig“', () => {
    expect(createLabelImportCommand([], { overwriteConflictIds: [] }).labelKey).toBe(
      'commands.importLabels',
    );
  });
});
