import { describe, expect, it } from 'vitest';
import {
  createPluginEditCommand,
  insertMacro,
  pluginErrorName,
  queryPluginRecords,
  validatePluginOperations,
  type DocumentState,
  type Macro,
} from '../../src/index';
import { canon, def, must } from '../helpers';
import { motorMacro, netsOf, optionsFor, targetProject, type Target } from '../macro/helpers';

const macro = motorMacro();
const macros: ReadonlyMap<string, Macro> = new Map([[macro.id, macro]]);

const insertOp = (pageId: string, column = 0, extra: object = {}) => ({
  type: 'insertMacro',
  macroId: macro.id,
  pageId,
  position: { x: macro.content.anchor.x + column * 20_000, y: macro.content.anchor.y },
  ...extra,
});

const edit = (operations: object[]) =>
  createPluginEditCommand({
    label: 'Motorabgänge',
    operations: must(validatePluginOperations(operations)),
    macros,
    builtinLibraries: [],
  });

const run = (target: Target, operations: object[]) =>
  target.editor.execute(edit(operations).command);

/** Alles außer IDs: Netze, Kennzeichen und Texte. */
const summary = (state: DocumentState) => ({
  nets: netsOf(state),
  devices: queryPluginRecords(state, 'device', {
    offset: 0,
    limit: 1_000,
    revision: 0,
  }).records.map((d) => [d.designation, d.description, d.functionKind, d.articles]),
  wires: queryPluginRecords(state, 'wire', { offset: 0, limit: 1_000, revision: 0 }).records.map(
    (w) => [w.crossSection, w.color],
  ),
});

describe('insertMacro', () => {
  it('wirkt wie der Befehl „Makro einfügen“', () => {
    const a = targetProject();
    const b = targetProject();
    must(run(a, [insertOp(a.pageId), insertOp(a.pageId, 1)]));
    for (const column of [0, 1]) {
      must(b.editor.execute(insertMacro(macro, optionsFor(b, macro, column))));
    }
    expect(summary(a.editor.getState())).toEqual(summary(b.editor.getState()));
  });

  it('Wertesatz, einzelne Werte gehen vor', () => {
    const set = def(macro.valueSets.at(-1));
    const placeholder = def(macro.placeholders.find((p) => p.key === 'funktion'));
    const a = targetProject();
    const b = targetProject();
    const values = { [placeholder.key]: 'Sonderpumpe' };
    must(run(a, [insertOp(a.pageId, 0, { valueSet: set.name, values })]));
    must(
      b.editor.execute(
        insertMacro(macro, optionsFor(b, macro, 0, { values: { ...set.values, ...values } })),
      ),
    );
    expect(summary(a.editor.getState())).toEqual(summary(b.editor.getState()));
    expect(JSON.stringify(summary(a.editor.getState()))).toContain('Sonderpumpe');
  });

  it('gemischte Folge: Seite anlegen, Makro darauf, weitere Schritte per $ref; ein Undo bytegleich', () => {
    const t = targetProject();
    const before = canon(t.editor.getState());
    const command = edit([
      { type: 'createPage', ref: 'neu', afterPageId: t.pageId, title: 'Abgänge' },
      { type: 'createText', pageId: '$neu', position: { x: 0, y: 0 }, content: 'vorher' },
      insertOp('$neu'),
      { type: 'createText', pageId: '$neu', position: { x: 0, y: 0 }, content: 'nachher' },
      { type: 'updatePage', id: '$neu', title: 'Fertig' },
      insertOp('$neu', 1),
    ]);
    must(t.editor.execute(command.command));
    const state = t.editor.getState();
    const pageId = def(command.created()['neu']);
    expect(state.pages.get(pageId)?.title).toBe('Fertig');
    const objects = state.getPageObjectIds(pageId).map((id) => def(state.pageObjects.get(id)));
    expect(objects.filter((o) => o.kind === 'text').map((o) => o.content)).toEqual(
      expect.arrayContaining(['vorher', 'nachher']),
    );
    expect(state.getPageObjectIds(t.pageId)).toEqual([]);
    expect(t.editor.undoLabelKey()).toBe('Motorabgänge');
    const after = canon(state);
    must(t.editor.undo());
    expect(canon(t.editor.getState())).toBe(before);
    must(t.editor.redo());
    expect(canon(t.editor.getState())).toBe(after);
  });

  it('spätere Schritte sehen die Kennzeichen des Makros', () => {
    const t = targetProject();
    const module = def([...t.editor.getState().devices.values()][0]);
    expect(
      run(t, [insertOp(t.pageId), { type: 'updateDevice', id: module.id, productCode: 'M1' }]),
    ).toMatchObject({
      ok: false,
      error: { params: { reason: 'duplicateDesignation', operation: 1 } },
    });
    must(run(t, [{ type: 'updateDevice', id: module.id, productCode: 'M1' }, insertOp(t.pageId)]));
    const codes = [...t.editor.getState().devices.values()].map((d) => d.productCode);
    expect(codes.filter((c) => c === 'M1')).toHaveLength(1);
    expect(codes).toContain('M2');
  });

  it('Fehler im letzten Schritt nach einem Makro: nichts geändert', () => {
    const t = targetProject();
    const before = t.editor.getState();
    const command = edit([
      { type: 'createPage', ref: 'neu', afterPageId: t.pageId, title: '' },
      insertOp('$neu'),
      { type: 'updateText', id: 'unbekannt', content: 'x' },
    ]);
    expect(t.editor.execute(command.command)).toMatchObject({
      ok: false,
      error: { params: { reason: 'unknownObject', operation: 2 } },
    });
    expect(t.editor.getState()).toBe(before);
    expect(command.created()).toEqual({});
  });

  it.each([
    ['unbekanntes Makro', { macroId: 'x' }, 'InvalidArgument'],
    ['unbekannter Wertesatz', { valueSet: 'x' }, 'InvalidArgument'],
    ['unbekannter Platzhalter', { values: { nope: '' } }, 'InvalidArgument'],
    ['unbekannte Seite', { pageId: 'x' }, 'InvalidArgument'],
  ])('%s', (_, extra, name) => {
    const t = targetProject();
    const before = t.editor.getState();
    const result = run(t, [{ ...insertOp(t.pageId), ...extra }]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(pluginErrorName(result.error)).toBe(name);
      expect(result.error.params?.['operation']).toBe(0);
    }
    expect(t.editor.getState()).toBe(before);
  });

  it('höchstens 100 Makros je Aufruf', () => {
    const operations = Array.from({ length: 101 }, () => insertOp('p'));
    expect(validatePluginOperations(operations.slice(1)).ok).toBe(true);
    const result = validatePluginOperations(operations);
    expect(result.ok ? '' : pluginErrorName(result.error)).toBe('LimitExceeded');
  });

  it('falsche Seitenart lehnt das Programm ab', () => {
    const t = targetProject();
    const result = run(t, [
      { type: 'createPage', ref: 'f', afterPageId: t.pageId, kind: 'fluid', title: '' },
      insertOp('$f'),
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(pluginErrorName(result.error)).toBe('Rejected');
  });
});
