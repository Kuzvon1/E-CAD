import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Migration } from '@ecad/core';
import { createProjectStoreForTesting, migrations } from '../src/index';
import { validateMigrations } from '../src/migrationRunner';
import { listDir, makeTempDir, removeDir, storeOptions, inspectDb } from './helpers';

const fixture = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures/schema-v1.ecad');

const v1 = migrations.find((m) => m.version === 1) ?? failMissing();
function failMissing(): never {
  throw new Error('migration 1 missing');
}
const v2: Migration = {
  version: 2,
  name: 'add_notes',
  up(ctx) {
    ctx.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL) STRICT');
    ctx.run('INSERT INTO notes (text) VALUES (?)', ['aus Migration 2']);
  },
};
const v3: Migration = {
  version: 3,
  name: 'add_note_flag',
  up(ctx) {
    ctx.exec('ALTER TABLE notes ADD COLUMN flag INTEGER NOT NULL DEFAULT 0');
    ctx.run('UPDATE notes SET flag = :f', { f: 1 });
  },
};
const failing2: Migration = {
  version: 2,
  name: 'broken',
  up(ctx) {
    ctx.exec('CREATE TABLE half_done (a INTEGER) STRICT');
    throw new Error('boom');
  },
};

let root: string;
let v1file: string;
beforeEach(async () => {
  root = await makeTempDir();
  v1file = join(root, 'p.ecad');
  await copyFile(fixture, v1file);
});
afterEach(async () => {
  await removeDir(root);
});

describe('Migrationsliste', () => {
  it('reale Liste ist gültig', () => {
    expect(() => {
      validateMigrations(migrations);
    }).not.toThrow();
  });
  it('Lücke, Duplikat, falscher Start, doppelter Name, leer -> Exception', () => {
    expect(() => {
      validateMigrations([v1, v3]);
    }).toThrow(/contiguous/);
    expect(() => {
      validateMigrations([v1, v2, v2]);
    }).toThrow(/contiguous/);
    expect(() => {
      validateMigrations([v2]);
    }).toThrow(/contiguous/);
    expect(() => {
      validateMigrations([v1, { ...v2, name: 'initial_schema' }]);
    }).toThrow(/Duplicate/);
    expect(() => {
      validateMigrations([]);
    }).toThrow();
    expect(() => createProjectStoreForTesting(storeOptions(root), { migrations: [v2] })).toThrow();
  });
});

describe('Migration v1 -> v3', () => {
  const list = [...migrations, v2, v3];

  it('migriert beim Öffnen, Original bleibt bis Save bytegleich, Backup beim Save', async () => {
    const original = await readFile(v1file);
    const store = createProjectStoreForTesting(storeOptions(root), { migrations: list });
    expect(store.currentSchemaVersion).toBe(3);
    const opened = await store.open(v1file);
    if (!opened.ok) throw new Error(JSON.stringify(opened.error));
    expect(opened.value.migration).toEqual({
      fromVersion: 1,
      toVersion: 3,
      applied: [
        { version: 2, name: 'add_notes' },
        { version: 3, name: 'add_note_flag' },
      ],
    });
    const s = opened.value.session;
    expect(s.getSchemaVersion()).toBe(3);
    expect(s.isDirty()).toBe(false);
    expect(await readFile(v1file)).toEqual(original);
    expect(await listDir(root)).toEqual(['p.ecad', 'work']);

    const saved = await s.save();
    expect(saved.ok && saved.value.backupPath).toBe(join(root, 'p.v1-backup.ecad'));
    expect(await readFile(join(root, 'p.v1-backup.ecad'))).toEqual(original);
    expect(inspectDb(v1file).userVersion).toBe(3);

    const db = new DatabaseSync(v1file, { readOnly: true });
    expect(db.prepare('SELECT text, flag FROM notes').all()).toEqual([
      { text: 'aus Migration 2', flag: 1 },
    ]);
    expect(db.prepare('SELECT version FROM schema_migrations ORDER BY version').all()).toEqual([
      { version: 1 },
      { version: 2 },
      { version: 3 },
    ]);
    db.close();

    // zweites Speichern legt kein weiteres Backup an
    await s.updateInfo({ name: 'nochmal' });
    const again = await s.save();
    expect(again.ok && again.value.backupPath).toBeNull();
    await s.close();
    expect((await listDir(root)).filter((f) => f.includes('backup'))).toEqual(['p.v1-backup.ecad']);
  });

  it('vorhandenes Backup wird nicht überschrieben (Zeitstempel-Suffix)', async () => {
    await writeFile(join(root, 'p.v1-backup.ecad'), 'alt');
    const store = createProjectStoreForTesting(storeOptions(root), { migrations: list });
    const opened = await store.open(v1file);
    if (!opened.ok) throw new Error('open');
    const saved = await opened.value.session.save();
    expect(saved.ok && saved.value.backupPath).toMatch(/p\.v1-backup-\d{8}T\d+Z\.ecad$/);
    expect(await readFile(join(root, 'p.v1-backup.ecad'), 'utf8')).toBe('alt');
    await opened.value.session.close();
  });

  it('saveAs auf anderen Pfad legt kein Backup an und lässt das Original unberührt', async () => {
    const original = await readFile(v1file);
    const store = createProjectStoreForTesting(storeOptions(root), { migrations: list });
    const opened = await store.open(v1file);
    if (!opened.ok) throw new Error('open');
    const saved = await opened.value.session.saveAs(join(root, 'other.ecad'));
    expect(saved.ok && saved.value.backupPath).toBeNull();
    expect(await readFile(v1file)).toEqual(original);
    await opened.value.session.close();
  });

  it('fehlschlagende Migration -> MIGRATION_FAILED, Original bytegleich, keine Arbeitskopie', async () => {
    const original = await readFile(v1file);
    const store = createProjectStoreForTesting(storeOptions(root), {
      migrations: [...migrations, failing2],
    });
    const r = await store.open(v1file);
    expect(!r.ok && r.error.code).toBe('MIGRATION_FAILED');
    expect(!r.ok && r.error.params).toMatchObject({ fromVersion: 1, failedVersion: 2 });
    expect(await readFile(v1file)).toEqual(original);
    expect(await listDir(join(root, 'work'))).toEqual([]);
  });

  it('createNew mit synthetischer Liste legt direkt Schema v3 an', async () => {
    const store = createProjectStoreForTesting(storeOptions(root), { migrations: list });
    const created = await store.createNew({ name: 'n' });
    if (!created.ok) throw new Error('create');
    expect(created.value.getSchemaVersion()).toBe(3);
    await created.value.saveAs(join(root, 'n.ecad'));
    expect(inspectDb(join(root, 'n.ecad')).tables).toContain('notes');
    await created.value.close();
  });
});
