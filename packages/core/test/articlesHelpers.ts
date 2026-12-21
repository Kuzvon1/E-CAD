import { createDocumentEditor, createDocumentState } from '../src/index';
import type { DocumentEditor, DocumentSnapshot, DocumentState } from '../src/index';
import { buildGoldenArticle, createSequentialIdGenerator } from '../src/test-support/index';
import { must } from './helpers';

/** Beispielprojekt mit Artikeln (Kabellängen in mm: -W1 12 000, -W2 8 500, -W3 ohne). */
export function goldenArticles(): {
  readonly snapshot: DocumentSnapshot;
  readonly ids: ReturnType<typeof buildGoldenArticle>['ids'];
} {
  const g = buildGoldenArticle();
  return { snapshot: g.snapshot, ids: g.ids };
}

export function goldenState(): DocumentState {
  return must(createDocumentState(goldenArticles().snapshot));
}

export function articleEditor(prefix = 'art'): DocumentEditor {
  return createDocumentEditor(goldenState(), {
    generateId: createSequentialIdGenerator(prefix),
    now: () => 0,
    undoLimit: 1000,
  });
}

import { expect } from 'vitest';
import type { ArticleData, ChangeSet, Command, EntityId } from '../src/index';
import { toDocumentSnapshot } from '../src/index';
import { canon } from './helpers';

/** Zustand übersteht Speichern/Laden (Validator grün). */
export function expectLoadable(state: DocumentState): void {
  const again = createDocumentState(toDocumentSnapshot(state, 'check', 0));
  if (!again.ok) throw new Error(JSON.stringify(again.error));
}

/** Ausführen, EIN Undo-Schritt, Undo/Redo bytegleich, Ergebnis ladbar. */
export function roundtrip(editor: DocumentEditor, cmd: Command): ChangeSet {
  const before = canon(editor.getState());
  const cs = must(editor.execute(cmd));
  const after = canon(editor.getState());
  expect(after).not.toBe(before);
  expect(editor.undoLabelKey()).toBe(cmd.labelKey);
  must(editor.undo());
  expect(canon(editor.getState())).toBe(before);
  must(editor.redo());
  expect(canon(editor.getState())).toBe(after);
  expectLoadable(editor.getState());
  return cs;
}

/** Befehlsfehler mit Grund; Zustand unverändert; kein Validatorfehler (`field`). */
export function expectReject(editor: DocumentEditor, cmd: Command, reason: string): void {
  const before = editor.getState();
  const r = editor.execute(cmd);
  expect(r.ok).toBe(false);
  if (!r.ok) {
    expect(r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
    expect(r.error.params?.['reason']).toBe(reason);
  }
  expect(editor.getState()).toBe(before);
}

/** Artikeldaten für neue Projektartikel. */
export function articleData(orderNumber: string, over: Partial<ArticleData> = {}): ArticleData {
  return {
    manufacturer: 'Beispielwerk Nord',
    orderNumber,
    typeDesignation: '',
    description: `Artikel ${orderNumber}`,
    category: '',
    unit: 'piece',
    price: { amount: 10_000, currency: 'EUR' },
    dimensions: { width: null, height: null, depth: null },
    datasheetUrl: '',
    eclassCode: '',
    eclassVersion: '',
    accessories: [],
    properties: {},
    ...over,
  };
}

export type { EntityId };
