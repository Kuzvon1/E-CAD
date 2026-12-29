import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generatePerfObjects } from '@ecad/core/test-support';
import type {
  ApplyChangesRequest,
  DocumentSnapshot,
  ProjectDocumentStore,
} from '@ecad/core/contracts';
import { createProjectStore } from '@ecad/db';
import { afterAll, describe, expect, it } from 'vitest';
import { createLogger, createMemorySink } from '../logging/logger';
import { ImportChunkObjects, ProjectController, type Dialogs } from './ProjectController';

const dialogs: Dialogs = {
  confirmUnsaved: () => Promise.resolve('discard'),
  confirmOverwriteExternal: () => Promise.resolve(false),
  pickOpenPath: () => Promise.resolve(null),
  pickTemplatePath: () => Promise.resolve(null),
  pickSavePath: () => Promise.resolve(null),
  showError: () => Promise.resolve(),
};

/** Projekt mit `pages` Seiten zu je `perPage` Objekten. */
async function content(store: ProjectDocumentStore, pages: number, perPage: number) {
  const created = await store.createNew({ name: 'Vorlage' });
  if (!created.ok) throw new Error('createNew');
  const loaded = await created.value.loadDocument();
  if (!loaded.ok) throw new Error('load');
  // Sonst hält die Vorlage ihre Datei offen und das Aufräumen scheitert (EPERM unter Last).
  await created.value.close();
  const first = loaded.value.pages[0];
  if (first === undefined) throw new Error('page');
  const all = Array.from({ length: pages }, (_, i) => ({
    ...first,
    id: `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`,
    number: first.number + i + 1,
  }));
  const snapshot: DocumentSnapshot = {
    ...loaded.value,
    sessionId: '',
    revision: 0,
    pages: [first, ...all],
    pageObjects: all.flatMap((page, i) =>
      generatePerfObjects(page.id, perPage, i + 1).map((object, k) => ({
        ...object,
        id: `bbbbbbbb-0000-4000-8000-${String(i * perPage + k).padStart(12, '0')}`,
      })),
    ),
  };
  return { name: 'Import', description: '', snapshot };
}

const workDir = mkdtempSync(join(tmpdir(), 'ecad-import-'));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true, maxRetries: 5 });
});

describe('JSON-Import eines großen Projekts', () => {
  it('schreibt die Objekte in Stücken, seitenweise, und vollständig', async () => {
    const logger = createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'test' });
    const store = createProjectStore({ workDir, appVersion: '0.0.0', logger });
    const source = await content(store, 5, 4_000);
    const sizes: number[] = [];
    const createNew = store.createNew.bind(store);
    store.createNew = async (options) => {
      const created = await createNew(options);
      if (created.ok) {
        const session = created.value;
        const apply = session.applyChanges.bind(session);
        session.applyChanges = (request: ApplyChangesRequest) => {
          sizes.push(request.changeSet.changes.filter((c) => c.kind === 'pageObject').length);
          return apply(request);
        };
      }
      return created;
    };
    const controller = new ProjectController({
      store,
      dialogs,
      logger,
      defaultProjectName: () => 'Neu',
      onStateChanged: () => undefined,
    });
    expect(
      (await controller.importContent(() => Promise.resolve({ ok: true, value: source }))).ok,
    ).toBe(true);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(ImportChunkObjects);
    expect(sizes.filter((size) => size > 0)).toEqual([8_000, 8_000, 4_000]);
    const after = await controller.getSnapshot();
    expect(after.ok && after.value.pageObjects.length).toBe(20_000);
    await controller.close();
  }, 60_000);
});
