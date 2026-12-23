import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canonicalJson, type DocumentSnapshot, type ProjectDocumentSession } from '@ecad/core';
import { createProjectStore } from '../src/index';
import { makeTempDir, removeDir, storeOptions } from './helpers';

/** M8 T11 (QA): every old schema version opens, damaged cabinet data is rejected without changing the file. */

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

const store = () => createProjectStore(storeOptions(root));

async function loaded(session: ProjectDocumentSession): Promise<DocumentSnapshot> {
  const r = await session.loadDocument();
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const normalized = (s: DocumentSnapshot): string =>
  canonicalJson({ ...s, sessionId: '', revision: 0 });

describe('every old version opens with an empty cabinet model and survives a save', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('schema v%i', async (version) => {
    const path = join(root, 'alt.ecad');
    await copyFile(join(fixtures, `schema-v${String(version)}.ecad`), path);
    const original = await readFile(path);
    const opened = await store().open(path);
    if (!opened.ok) throw new Error(JSON.stringify(opened.error));
    expect(opened.value.migration).toMatchObject({ fromVersion: version, toVersion: 11 });
    const first = await loaded(opened.value.session);
    expect(first.cabinets).toEqual([]);
    expect(first.cabinetPlacements).toEqual([]);
    // Opening alone does not touch the file.
    expect(await readFile(path)).toEqual(original);
    const saved = await opened.value.session.save();
    expect(saved.ok).toBe(true);
    await opened.value.session.close();
    expect(await readFile(join(root, `alt.v${String(version)}-backup.ecad`))).toEqual(original);
    const again = await store().open(path);
    if (!again.ok) throw new Error(JSON.stringify(again.error));
    expect(again.value.migration).toBeNull();
    expect(normalized(await loaded(again.value.session))).toBe(normalized(first));
    await again.value.session.close();
  });
});

describe('damaged cabinet data', () => {
  const set = (table: string, path: string, value: string): string =>
    `UPDATE ${table} SET data = json_set(data, '${path}', ${value})`;

  it.each([
    ['data is a list', "UPDATE cabinet SET data = '[]'"],
    ['negative rail length', set('cabinet_rail', '$.length', '-1')],
    ['rail position missing', "UPDATE cabinet_rail SET data = json_remove(data, '$.position')"],
    ['duct depth is text', set('cabinet_duct', '$.depth', "'60'")],
    ['surface width fractional', set('cabinet_surface', '$.width', '50000.5')],
    ['surface kind unknown', set('cabinet_surface', '$.kind', "'roof'")],
    ['placement data empty', "UPDATE cabinet_placement SET data = '{}'"],
    ['view scale zero', `${set('page_object', '$.scale', '0')} WHERE kind = 'cabinetView'`],
    [
      'view dimension unknown',
      `${set('page_object', '$.dimensions', 'json(\'["x"]\')')} WHERE kind = 'cabinetView'`,
    ],
    ['cabinet table dropped', 'DROP TABLE cabinet_duct'],
  ])('%s: rejected, file unchanged', async (_name, sql) => {
    const path = join(root, 'kaputt.ecad');
    await copyFile(join(fixtures, 'schema-v9.ecad'), path);
    const db = new DatabaseSync(path);
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(sql);
    db.close();
    const damaged = await readFile(path);
    const opened = await store().open(path);
    if (opened.ok) {
      const doc = await opened.value.session.loadDocument();
      await opened.value.session.close();
      expect(doc.ok).toBe(false);
    }
    expect(await readFile(path)).toEqual(damaged);
  });

  it('truncated file: error instead of a crash', async () => {
    const path = join(root, 'halb.ecad');
    const bytes = await readFile(join(fixtures, 'schema-v9.ecad'));
    await writeFile(path, bytes.subarray(0, Math.floor(bytes.length / 2)));
    const opened = await store().open(path);
    if (opened.ok) {
      const doc = await opened.value.session.loadDocument();
      await opened.value.session.close();
      expect(doc.ok).toBe(false);
    }
  });
});
