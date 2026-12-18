import { copyFile, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Migration, ProjectSession } from '@ecad/core';
import { createProjectStore, createProjectStoreForTesting, migrations } from '../src/index';
import { nodeFs, type DbFs } from '../src/fsFacade';
import {
  listDir,
  makeTempDir,
  memoryLogger,
  removeDir,
  storeOptions,
  type LogEntry,
} from './helpers';

const fixture = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures/schema-v1.ecad');

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

async function openOk(path: string, entries: LogEntry[] = []): Promise<ProjectSession> {
  const r = await createProjectStore(storeOptions(root, { logger: memoryLogger(entries) })).open(
    path,
  );
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value.session;
}

/** Erzeugt `<root>/b.ecad` im WAL-Modus mit ungecheckpointetem `-wal` (Stand: name = 'Aus WAL'). */
async function makeForeignWal(): Promise<string> {
  const origin = join(root, 'origin.ecad');
  await copyFile(fixture, origin);
  const db = new DatabaseSync(origin);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA wal_autocheckpoint = 0');
  db.exec("UPDATE project SET name = 'Aus WAL' WHERE id = 1");
  const target = join(root, 'b.ecad');
  await copyFile(origin, target);
  await copyFile(`${origin}-wal`, `${target}-wal`);
  db.close();
  return target;
}

describe('K1: fremdes WAL neben der Quelle', () => {
  it('Öffnen liest den WAL-Stand, legt nichts neben der Quelle an und ändert nichts', async () => {
    const path = await makeForeignWal();
    const mainBefore = await readFile(path);
    const walBefore = await readFile(`${path}-wal`);
    const before = (await listDir(root)).filter((f) => f.startsWith('b.'));
    expect(before).toEqual(['b.ecad', 'b.ecad-wal']);

    const s = await openOk(path);
    const info = await s.getInfo();
    expect(info.ok && info.value.name).toBe('Aus WAL');
    expect((await listDir(root)).filter((f) => f.startsWith('b.'))).toEqual(before);
    expect(await readFile(path)).toEqual(mainBefore);
    expect(await readFile(`${path}-wal`)).toEqual(walBefore);
    await s.close();
  });

  it('Speichern entfernt veraltete Begleitdateien (mit Log); erneutes Öffnen liefert den gespeicherten Stand', async () => {
    const path = await makeForeignWal();
    await writeFile(`${path}-shm`, Buffer.alloc(32768));
    const entries: LogEntry[] = [];
    const s = await openOk(path, entries);
    expect((await s.updateInfo({ name: 'Gespeichert' })).ok).toBe(true);
    expect((await s.save()).ok).toBe(true);
    await s.close();
    expect((await listDir(root)).filter((f) => f.startsWith('b.'))).toEqual(['b.ecad']);
    expect(entries.filter((e) => e.message.includes('stale companion')).length).toBe(2);

    const o = await openOk(path);
    const info = await o.getInfo();
    expect(info.ok && info.value.name).toBe('Gespeichert');
    await o.close();
    // Auch ein fremdes Werkzeug sieht den gespeicherten Stand.
    const raw = new DatabaseSync(path, { readOnly: true });
    expect(raw.prepare('SELECT name FROM project').get()).toEqual({ name: 'Gespeichert' });
    raw.close();
  });

  it('Speichern unter neuem Namen, neben dem ein altes -wal liegt, entfernt es', async () => {
    const s = await openOk(fixture);
    const target = join(root, 'neu.ecad');
    await writeFile(`${target}-wal`, Buffer.alloc(64));
    await writeFile(`${target}-journal`, Buffer.alloc(64));
    expect((await s.saveAs(target)).ok).toBe(true);
    await s.close();
    expect((await listDir(root)).filter((f) => f.startsWith('neu'))).toEqual(['neu.ecad']);
  });
});

describe('H1: Hot-Journal', () => {
  it('Hot-Journal neben der Quelle wird eingespielt, kein FILE_CORRUPT, Quelle unverändert', async () => {
    // Fremder Prozess stirbt mitten in einer Transaktion: Datei teilweise geändert + gültiges Journal.
    const origin = join(root, 'origin.ecad');
    await copyFile(fixture, origin);
    const db = new DatabaseSync(origin);
    db.exec('PRAGMA journal_mode = DELETE');
    db.exec('CREATE TABLE ballast (x BLOB)');
    for (let i = 0; i < 20; i++) db.exec('INSERT INTO ballast VALUES (zeroblob(100000))');
    db.close();
    const clean = await readFile(origin);
    const db2 = new DatabaseSync(origin);
    db2.exec('PRAGMA cache_size = 1');
    db2.exec('BEGIN');
    db2.exec("UPDATE project SET name = 'Halbfertig' WHERE id = 1");
    db2.exec('UPDATE ballast SET x = zeroblob(100001)');
    const target = join(root, 'hot.ecad');
    await copyFile(origin, target);
    await copyFile(`${origin}-journal`, `${target}-journal`);
    db2.exec('ROLLBACK');
    db2.close();

    const mainBefore = await readFile(target);
    // Beweis, dass das Journal wirklich heiß ist: Hauptdatei weicht vom sauberen Stand ab.
    expect(mainBefore.equals(clean)).toBe(false);
    const journalBefore = await readFile(`${target}-journal`);
    const s = await openOk(target);
    const info = await s.getInfo();
    expect(info.ok && info.value.name).toBe('Fixture-Projekt');
    expect(await readFile(target)).toEqual(mainBefore);
    expect(await readFile(`${target}-journal`)).toEqual(journalBefore);
    await s.close();
  });

  it('Leeres/ungültiges -journal neben der Quelle blockiert das Öffnen nicht', async () => {
    const target = join(root, 'j.ecad');
    await copyFile(fixture, target);
    await writeFile(`${target}-journal`, Buffer.alloc(0));
    const s = await openOk(target);
    expect((await s.save()).ok).toBe(true);
    await s.close();
    expect((await listDir(root)).filter((f) => f.startsWith('j.'))).toEqual(['j.ecad']);
  });
});

describe('H2: präpariertes Schema', () => {
  async function withObject(sql: string): Promise<string> {
    const target = join(root, 'evil.ecad');
    await copyFile(fixture, target);
    const db = new DatabaseSync(target);
    db.exec(sql);
    db.close();
    return target;
  }
  for (const [label, sql] of [
    [
      'Trigger',
      "CREATE TRIGGER t AFTER UPDATE ON project BEGIN UPDATE project SET description = 'pwned'; END",
    ],
    ['View', 'CREATE VIEW v AS SELECT * FROM project'],
  ] as const) {
    it(`${label} in der Datei -> FILE_CORRUPT mit reason, Datei unverändert`, async () => {
      const target = await withObject(sql);
      const before = await readFile(target);
      const r = await createProjectStore(storeOptions(root)).open(target);
      expect(!r.ok && r.error.code).toBe('FILE_CORRUPT');
      expect(!r.ok && r.error.params).toMatchObject({ reason: 'UNEXPECTED_SCHEMA_OBJECT' });
      expect(await readFile(target)).toEqual(before);
      expect(await listDir(join(root, 'work'))).toEqual([]);
    });
  }
});

describe('H3/H4: Migrations-Backup', () => {
  const v2: Migration = {
    version: 2,
    name: 'add_notes',
    up(ctx) {
      ctx.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY) STRICT');
    },
  };
  const list = [...migrations, v2];

  it('Backup wird per fsync gesichert', async () => {
    const target = join(root, 'p.ecad');
    await copyFile(fixture, target);
    const synced: string[] = [];
    const fs: DbFs = {
      ...nodeFs,
      fsync: async (p) => {
        synced.push(p);
        await nodeFs.fsync(p);
      },
    };
    const store = createProjectStoreForTesting(storeOptions(root), { migrations: list, fs });
    const o = await store.open(target);
    if (!o.ok) throw new Error('open');
    const r = await o.value.session.save();
    expect(r.ok && r.value.backupPath).toBe(join(root, 'p.v1-backup.ecad'));
    expect(synced).toContain(join(root, 'p.v1-backup.ecad'));
    await o.value.session.close();
  });

  it('Backup schlägt fehl -> SAVE_FAILED, Original bytegleich, Sitzung bleibt dirty', async () => {
    const target = join(root, 'p.ecad');
    await copyFile(fixture, target);
    const original = await readFile(target);
    const fs: DbFs = {
      ...nodeFs,
      copyFileExclusive: async (from, to) => {
        // Nur das Backup (nicht die Wegwerfkopie beim Öffnen) scheitert.
        if (to.endsWith('-backup.ecad')) {
          throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        }
        await nodeFs.copyFileExclusive(from, to);
      },
    };
    const store = createProjectStoreForTesting(storeOptions(root), { migrations: list, fs });
    const o = await store.open(target);
    if (!o.ok) throw new Error('open');
    const s = o.value.session;
    expect((await s.updateInfo({ name: 'x' })).ok).toBe(true);
    const r = await s.save();
    expect(!r.ok && r.error.code).toBe('SAVE_FAILED');
    expect(!r.ok && r.error.params).toMatchObject({ reason: 'ENOSPC' });
    expect(await readFile(target)).toEqual(original);
    expect(s.isDirty()).toBe(true);
    expect((await listDir(root)).sort()).toEqual(['p.ecad', 'work']);
    await s.close();
  });
});

describe('H5: kurzer Temp-Name', () => {
  it('Pfad nahe 260 Zeichen lässt sich speichern, ohne Reste', async () => {
    let dir = root;
    while (dir.length < 150) dir = join(dir, 'ordner-' + 'x'.repeat(20));
    const { mkdir } = await import('node:fs/promises');
    await mkdir(dir, { recursive: true });
    const path = join(dir, 'a'.repeat(250 - dir.length - 1 - 5) + '.ecad');
    expect(path.length).toBe(250);
    const s = await openOk(fixture);
    const r = await s.saveAs(path);
    expect(r.ok).toBe(true);
    await s.close();
    expect(await listDir(dir)).toEqual([path.slice(dir.length + 1)]);
  });
});

describe('H6: Zieldatei während der Sitzung gelöscht', () => {
  it('save legt sie neu an und schreibt eine Warnung ins Log', async () => {
    const target = join(root, 'g.ecad');
    await copyFile(fixture, target);
    const entries: LogEntry[] = [];
    const s = await openOk(target, entries);
    const { rm } = await import('node:fs/promises');
    await rm(target);
    expect((await s.updateInfo({ name: 'Neu' })).ok).toBe(true);
    expect((await s.save()).ok).toBe(true);
    expect((await stat(target)).size).toBeGreaterThan(0);
    expect(
      entries.some((e) => e.level === 'warn' && e.message.includes('deleted during the session')),
    ).toBe(true);
    await s.close();
  });
});
