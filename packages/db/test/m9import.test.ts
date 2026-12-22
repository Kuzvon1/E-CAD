import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  canonicalJson,
  createDocumentState,
  diffSnapshots,
  toDocumentSnapshot,
  type DocumentSnapshot,
  type ProjectDocumentSession,
} from '@ecad/core';
import * as support from '@ecad/core/test-support';
import { createProjectStore } from '../src/index';
import { makeTempDir, removeDir, storeOptions } from './helpers';

/**
 * M9 T3-3: der JSON-Import verliert nichts. Neues Projekt → `diffSnapshots` → `applyChanges` → Speichern →
 * Öffnen ergibt wieder den Ausgangsstand, ohne eigenen Schreibweg in db.
 */

let root: string;
beforeAll(async () => {
  root = await makeTempDir();
});
afterAll(async () => {
  await removeDir(root);
});

function must<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const normalized = (s: DocumentSnapshot): string =>
  canonicalJson(toDocumentSnapshot(must(createDocumentState(s)), '', 0));

const load = async (session: ProjectDocumentSession): Promise<DocumentSnapshot> =>
  must(await session.loadDocument());

async function importSaveOpen(target: DocumentSnapshot, name: string): Promise<void> {
  const store = createProjectStore(storeOptions(root));
  const session = must(await store.createNew({ name }));
  const fresh = await load(session);
  const changeSet = must(diffSnapshots(fresh, target));
  must(await session.applyChanges({ sessionId: session.sessionId, baseRevision: 0, changeSet }));
  const path = join(root, `${name}.ecad`);
  must(await session.saveAs(path));
  await session.close();
  const reopened = must(await store.open(path)).session;
  const result = await load(reopened);
  await reopened.close();
  expect(normalized(result)).toBe(normalized(target));
}

const golden = Object.entries(support)
  .filter(([name]) => /^buildGolden\w*Document$/.test(name) || name === 'buildEveryKindDocument')
  .map(([name, build]) => [name, build as () => DocumentSnapshot] as const);

describe('Import eines Schnappschusses in ein neues Projekt', () => {
  it.each(golden)('%s', async (name, build) => {
    await importSaveOpen(build(), name);
  });

  it('100 Zufallsprojekte', async () => {
    for (let seed = 0; seed < 100; seed++) {
      await importSaveOpen(support.buildRandomProject(seed), `zufall-${String(seed)}`);
    }
  }, 120_000);
});
