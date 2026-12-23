/** Kleines Projekt für die Tests des Übersetzungsmanagers. */
import { createDevice, createDocumentEditor, createDocumentState, createPage } from '@ecad/core';
import { buildEmptySnapshot, createSequentialIdGenerator } from '@ecad/core/test-support';
import type { Command, DocumentEditor, DocumentState, ProjectInfo } from '@ecad/core/contracts';

export const info: ProjectInfo = {
  projectId: 'p',
  name: 'Förderband',
  description: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  modifiedAt: '2026-01-01T00:00:00.000Z',
  createdWithAppVersion: '0',
};

export const device = (productCode: string, description: string): Command =>
  createDevice({
    functionNodeId: null,
    locationNodeId: null,
    productCode,
    description,
    properties: {},
  });

export function testEditor(commands: readonly Command[] = []): DocumentEditor {
  const state = createDocumentState(buildEmptySnapshot({ sessionId: 's1' }));
  if (!state.ok) throw new Error(state.error.code);
  const editor = createDocumentEditor(state.value, {
    generateId: createSequentialIdGenerator('00000000-0000-4000-8000-'),
  });
  for (const command of commands) run(editor, command);
  return editor;
}

export function run(editor: DocumentEditor, command: Command): void {
  const result = editor.execute(command);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
}

export const standardCommands: readonly Command[] = [
  createPage({ title: 'Einspeisung' }),
  createPage({ title: 'Motorschutz' }),
  device('M1', 'Motorschutz'),
];

/** Zustand mit sehr vielen Seitentiteln, ohne tausende Befehle. */
export function manyTitles(count: number): DocumentState {
  const state = testEditor([createPage({ title: 'x' })]).getState();
  const [page] = [...state.pages.values()];
  if (page === undefined) throw new Error('no page');
  const pages = new Map(
    Array.from({ length: count }, (_, i) => {
      const id = `page-${String(i).padStart(6, '0')}`;
      return [id, { ...page, id, number: i + 1, title: `Titel ${String(i).padStart(6, '0')}` }];
    }),
  );
  return { ...state, pages };
}
