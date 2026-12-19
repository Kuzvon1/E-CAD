import { expect } from 'vitest';
import type {
  Command,
  Device,
  DocumentEditor,
  DocumentState,
  EntityId,
  Page,
  PlaceSymbolInput,
  SymbolDefinition,
  SymbolInstanceObject,
  SymbolSource,
} from '../src/index';
import { createDocumentEditor, createDocumentState, createPage } from '../src/index';
import {
  TestConnectionGrid,
  TestLibraryId,
  TestLibraryVersion,
  buildEmptySnapshot,
  buildGoldenDeviceDocument,
  createSequentialIdGenerator,
} from '../src/test-support/index';
import { canon, def, must } from './helpers';

export const UNKNOWN_ID = '00000000-0000-4000-8000-0000000000fe';

export function goldenEditor(prefix = 'm2'): DocumentEditor {
  const state = must(createDocumentState(buildGoldenDeviceDocument()));
  return createDocumentEditor(state, {
    generateId: createSequentialIdGenerator(prefix),
    now: () => 0,
  });
}

/** Leeres Projekt mit einer Seite ohne Struktur. */
export function emptyEditor(prefix = 'm2e'): { editor: DocumentEditor; page: Page } {
  const state = must(createDocumentState(buildEmptySnapshot()));
  const editor = createDocumentEditor(state, {
    generateId: createSequentialIdGenerator(prefix),
    now: () => 0,
  });
  must(editor.execute(createPage({ title: 'Test' })));
  return { editor, page: def([...editor.getState().pages.values()][0]) };
}

export function librarySource(definition: SymbolDefinition): SymbolSource {
  return {
    type: 'library',
    libraryId: TestLibraryId,
    libraryVersion: TestLibraryVersion,
    connectionGrid: TestConnectionGrid,
    definition,
  };
}

export function place(
  pageId: EntityId,
  definition: SymbolDefinition,
  device: PlaceSymbolInput['device'],
  extra: Partial<PlaceSymbolInput> = {},
): PlaceSymbolInput {
  return {
    pageId,
    source: librarySource(definition),
    placement: { position: { x: 4000, y: 4000 }, rotation: 0, mirrored: false },
    device,
    ...extra,
  };
}

export function symbolInstances(state: DocumentState): SymbolInstanceObject[] {
  return [...state.pageObjects.values()].filter(
    (o): o is SymbolInstanceObject => o.kind === 'symbol',
  );
}

export function deviceByCode(state: DocumentState, code: string): Device {
  return def([...state.devices.values()].find((d) => d.productCode === code));
}

/** execute → undo (= Ausgang) → redo (= Zustand nach execute); liefert das ChangeSet. */
export function roundtrip(editor: DocumentEditor, cmd: Command) {
  const before = canon(editor.getState());
  const cs = must(editor.execute(cmd));
  const after = canon(editor.getState());
  expect(after).not.toBe(before);
  must(editor.undo());
  expect(canon(editor.getState())).toBe(before);
  must(editor.redo());
  expect(canon(editor.getState())).toBe(after);
  return cs;
}

/** Fehlerfall: `INVALID_DOCUMENT_CHANGE`, Zustand und Undo-Stapel unverändert. */
export function expectInvalid(editor: DocumentEditor, cmd: Command, reason?: string): void {
  const before = editor.getState();
  const label = editor.undoLabelKey();
  const r = editor.execute(cmd);
  expect(r.ok).toBe(false);
  if (!r.ok) {
    expect(r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
    if (reason !== undefined) expect(r.error.params?.['reason']).toBe(reason);
  }
  expect(editor.getState()).toBe(before);
  expect(editor.undoLabelKey()).toBe(label);
}
