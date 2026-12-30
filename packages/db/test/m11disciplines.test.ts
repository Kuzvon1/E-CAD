import { copyFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  canonicalJson,
  createDocumentState,
  type DocumentSnapshot,
  type ProjectDocumentSession,
} from '@ecad/core';
import { createProjectStore } from '../src/index';
import { inspectDb, makeTempDir, removeDir, snapshotBeforeSchema12, storeOptions } from './helpers';

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const Kinds = ['singleLine', 'fluid', 'process'] as const;

let root: string;
const openSessions: ProjectDocumentSession[] = [];
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  for (const s of openSessions.splice(0)) await s.close();
  await removeDir(root);
});

const normalized = (s: DocumentSnapshot): string =>
  canonicalJson({ ...s, sessionId: '', revision: 0 });

async function loaded(session: ProjectDocumentSession): Promise<DocumentSnapshot> {
  const r = await session.loadDocument();
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

async function open(path: string) {
  const r = await createProjectStore(storeOptions(root)).open(path);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  openSessions.push(r.value.session);
  return r.value;
}

async function copyFixture(name: string): Promise<string> {
  const path = join(root, name);
  await copyFile(join(fixtures, name), path);
  return path;
}

const snapshotFixture = async (name: string): Promise<DocumentSnapshot> =>
  JSON.parse(await readFile(join(fixtures, name), 'utf8')) as DocumentSnapshot;

/** Alle Zeilen aller Tabellen außer Verwaltung und Einstellungen (Migration 12 ergänzt dort ein Feld). */
function dump(path: string): Map<string, unknown[]> {
  const db = new DatabaseSync(path, { readOnly: true });
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
    .all()
    .map((r) => String(r['name']))
    .filter((t) => !['schema_migrations', 'file_meta', 'project_settings'].includes(t));
  const out = new Map(
    tables.map((t) => [t, db.prepare(`SELECT * FROM "${t}" ORDER BY 1`).all() as unknown[]]),
  );
  db.close();
  return out;
}

describe('Schema v11 (M11, ADR 0070)', () => {
  it('v10 -> aktuell ändert keine Zeile außer den Einstellungen; Backup beim Speichern, Schnappschuss davor und danach gleich', async () => {
    const path = await copyFixture('schema-v10.ecad');
    const original = await readFile(path);
    const before = dump(path);
    const { session, migration } = await open(path);
    expect(migration).toMatchObject({
      fromVersion: 10,
      toVersion: 13,
      applied: [
        { version: 11, name: 'page_disciplines' },
        { version: 12, name: 'article_functions' },
        { version: 13, name: 'images' },
      ],
    });
    const expected = snapshotBeforeSchema12(await snapshotFixture('schema-v10.snapshot.json'));
    expect(normalized(await loaded(session))).toBe(normalized(expected));
    // Der abgelegte Stand 10 bleibt lesbar.
    const states = await session.listStates();
    expect(states.ok && states.value.map((s) => s.documentVersion)).toEqual([10]);
    const saved = await session.save();
    const backup = join(root, 'schema-v10.v10-backup.ecad');
    expect(saved.ok && saved.value.backupPath).toBe(backup);
    expect(await readFile(backup)).toEqual(original);
    await session.close();
    expect(inspectDb(path)).toMatchObject({ userVersion: 13, integrity: 'ok' });
    // Migration 13 bringt nur neue, leere Tabellen mit (ADR 0095).
    const after = dump(path);
    for (const table of ['image_blob', 'revision_state_image']) {
      expect(after.get(table)).toEqual([]);
      after.delete(table);
    }
    expect(after).toEqual(before);
    const again = await open(path);
    expect(again.migration).toBeNull();
    expect(normalized(await loaded(again.session))).toBe(normalized(expected));
  });

  it('Fixture schema-v11 (eingefroren): öffnet, je eine Seite der neuen Arten', async () => {
    const path = await copyFixture('schema-v11.ecad');
    const original = await readFile(path);
    const { session, migration } = await open(path);
    expect(migration).toMatchObject({ fromVersion: 11, toVersion: 13 });
    const snapshot = await loaded(session);
    expect(normalized(snapshot)).toBe(
      normalized(snapshotBeforeSchema12(await snapshotFixture('schema-v11.snapshot.json'))),
    );
    for (const kind of Kinds) expect(snapshot.pages.some((p) => p.kind === kind)).toBe(true);
    expect(createDocumentState(snapshot).ok).toBe(true);
    await session.close();
    expect(await readFile(path)).toEqual(original);
  });
});
