import { describe, expect, it } from 'vitest';
import { createDocumentEditor, createDocumentState, updatePage } from '../../src/index';
import {
  buildGoldenDeviceDocument,
  createSequentialIdGenerator,
} from '../../src/test-support/index';
import { def, must } from '../helpers';

describe('DocumentEditor.peekUndo und peekRedo', () => {
  const create = () =>
    createDocumentEditor(must(createDocumentState(buildGoldenDeviceDocument())), {
      generateId: createSequentialIdGenerator('peek'),
      now: () => 0,
    });

  it('liefern genau das, was undo und redo anwenden, ohne etwas zu ändern', () => {
    const editor = create();
    expect(editor.peekUndo()).toBeNull();
    expect(editor.peekRedo()).toBeNull();
    const pageId = def([...editor.getState().pages.keys()].sort()[0]);
    must(editor.execute(updatePage(pageId, { title: 'Neu' })));
    const state = editor.getState();
    const undo = editor.peekUndo();
    expect(editor.getState()).toBe(state);
    expect(editor.canUndo()).toBe(true);
    expect(must(editor.undo())).toEqual(undo);
    const redo = editor.peekRedo();
    expect(must(editor.redo())).toEqual(redo);
  });

  it('sind während einer offenen Transaktion leer', () => {
    const editor = create();
    const pageId = def([...editor.getState().pages.keys()].sort()[0]);
    must(editor.execute(updatePage(pageId, { title: 'Eins' })));
    must(editor.execute(updatePage(pageId, { title: 'Zwei' })));
    must(editor.undo());
    const transaction = must(editor.beginTransaction('commands.updateObjects'));
    expect(editor.peekUndo()).toBeNull();
    expect(editor.peekRedo()).toBeNull();
    transaction.rollback();
    expect(editor.peekUndo()).not.toBeNull();
    expect(editor.peekRedo()).not.toBeNull();
  });
});
