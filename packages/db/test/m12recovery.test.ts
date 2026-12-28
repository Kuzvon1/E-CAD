/**
 * M12 T1: Begleitdatei und Wiederherstellung (ADR 0073). Ein Absturz wird nachgestellt, indem der Arbeitsordner
 * bei offener Sitzung kopiert wird; den echten harten Abbruch prüft apps/desktop/test/m12recoveryKill.
 */
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectDocumentSession, WorkCopyDescriptor } from '@ecad/core';
import { createProjectStore, createProjectStoreForTesting, migrations } from '../src/index';
import { nodeFs, type DbFs } from '../src/fsFacade';
import { makeTempDir, removeDir, storeOptions } from './helpers';

let root = '';
const sessions: ProjectDocumentSession[] = [];

beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  await removeDir(root);
});

const work = (): string => join(root, 'work');
const newStore = (dir = root) => createProjectStore(storeOptions(dir));

function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

function keep<T extends ProjectDocumentSession>(session: T): T {
  sessions.push(session);
  return session;
}

async function descriptor(session: ProjectDocumentSession): Promise<WorkCopyDescriptor> {
  const text = await readFile(join(work(), `${session.sessionId}.session.json`), 'utf8');
  return JSON.parse(text) as WorkCopyDescriptor;
}

/** Stand der Platte „nach dem Absturz“: alle Dateien des Arbeitsordners in einen neuen kopiert. */
async function crash(): Promise<string> {
  const dir = join(root, 'crashed');
  await mkdir(join(dir, 'work'), { recursive: true });
  for (const name of await readdir(work())) {
    if (!name.endsWith('-shm')) await copyFile(join(work(), name), join(dir, 'work', name));
  }
  return dir;
}

async function contents(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const name of (await readdir(dir)).sort()) {
    out[name] = (await readFile(join(dir, name))).toString('base64');
  }
  return out;
}

/** Gespeichertes Projekt mit einer ungespeicherten Änderung, dann Absturz. */
async function crashedProject(name = 'geändert') {
  const file = join(root, 'P.ecad');
  const session = keep(value(await newStore().createNew({ name: 'P' })));
  value(await session.saveAs(file));
  value(await session.updateInfo({ name }));
  return { file, session, dir: await crash() };
}

describe('Begleitdatei', () => {
  it('beim Anlegen, bei Änderungen und nach dem Speichern', async () => {
    const session = keep(value(await newStore().createNew({ name: 'P' })));
    expect(await descriptor(session)).toEqual({
      formatVersion: 1,
      sessionId: session.sessionId,
      filePath: null,
      knownStat: null,
      dirty: false,
      pendingBackup: null,
    });
    value(await session.updateInfo({ name: 'Q' }));
    expect((await descriptor(session)).dirty).toBe(true);
    const file = join(root, 'P.ecad');
    value(await session.saveAs(file));
    const s = await stat(file);
    expect(await descriptor(session)).toMatchObject({
      filePath: file,
      dirty: false,
      knownStat: { mtimeMs: s.mtimeMs, size: s.size },
    });
    await session.close();
    expect(await readdir(work())).toEqual([]);
  });

  it('nicht schreibbar und nicht löschbar: keine Änderung wird angenommen', async () => {
    let broken = false;
    const fail = () => Promise.reject(Object.assign(new Error('nein'), { code: 'EACCES' }));
    const fs: DbFs = {
      ...nodeFs,
      writeAtomic: (p, t) => (broken ? fail() : nodeFs.writeAtomic(p, t)),
      remove: (p) => (broken && p.endsWith('.json') ? fail() : nodeFs.remove(p)),
    };
    const store = createProjectStoreForTesting(storeOptions(root), { migrations, fs });
    const session = value(await store.createNew({ name: 'P' }));
    broken = true;
    const result = await session.updateInfo({ name: 'Q' });
    expect(result.ok).toBe(false);
    expect(value(await session.getInfo()).name).toBe('P');
    broken = false;
    await session.close();
  });

  it('nicht schreibbar, aber löschbar: Kopie gilt als geändert', async () => {
    let broken = false;
    const fs: DbFs = {
      ...nodeFs,
      writeAtomic: (p, t) =>
        broken ? Promise.reject(new Error('voll')) : nodeFs.writeAtomic(p, t),
    };
    const store = createProjectStoreForTesting(storeOptions(root), { migrations, fs });
    const session = keep(value(await store.createNew({ name: 'P' })));
    broken = true;
    value(await session.updateInfo({ name: 'Q' }));
    const dir = await crash();
    const [found] = value(await newStore(dir).listRecoverable());
    expect(found).toMatchObject({ projectName: 'Q', filePath: null });
  });
});

describe('Angebot zur Wiederherstellung', () => {
  it('nur verwaiste Kopien mit Änderungen, jüngste zuerst; verändert nichts', async () => {
    const store = newStore();
    const clean = keep(value(await store.createNew({ name: 'unverändert' })));
    const dirty = keep(value(await store.createNew({ name: 'eins' })));
    value(await dirty.updateInfo({ name: 'eins geändert' }));
    expect(value(await store.listRecoverable())).toEqual([]);

    const dir = await crash();
    const before = await contents(join(dir, 'work'));
    const list = value(await newStore(dir).listRecoverable());
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      sessionId: dirty.sessionId,
      projectName: 'eins geändert',
      filePath: null,
    });
    expect(Date.parse(list[0]?.lastModified ?? '')).toBeGreaterThan(0);
    expect(await contents(join(dir, 'work'))).toEqual(before);
    expect(clean.isDirty()).toBe(false);
  });

  it('offene Sitzung wird weder übernommen noch verworfen', async () => {
    const store = newStore();
    const session = keep(value(await store.createNew({ name: 'P' })));
    value(await session.updateInfo({ name: 'Q' }));
    for (const result of [
      await store.recover(session.sessionId),
      await store.discardRecoverable(session.sessionId),
    ]) {
      expect(result).toMatchObject({ error: { params: { reason: 'sessionInUse' } } });
    }
    expect(value(await session.getInfo()).name).toBe('Q');
  });

  it('wiederherstellen: Stand, Änderungsmerkmal und Pfad; Datei unverändert bis zum Speichern', async () => {
    const { file, session, dir } = await crashedProject();
    const onDisk = await readFile(file);
    const store = newStore(dir);
    const recovered = keep(value(await store.recover(session.sessionId)));
    expect(value(await recovered.getInfo()).name).toBe('geändert');
    expect(recovered.isDirty()).toBe(true);
    expect(recovered.getFilePath()).toBe(file);
    expect(await readFile(file)).toEqual(onDisk);
    // Die alte Kopie ist übernommen, nur die neue Sitzung liegt noch da.
    expect((await readdir(join(dir, 'work'))).filter((n) => n.includes(session.sessionId))).toEqual(
      [],
    );
    value(await recovered.save());
    expect(recovered.isDirty()).toBe(false);
    await recovered.close();
    const reopened = value(await store.open(file)).session;
    expect(value(await reopened.getInfo()).name).toBe('geändert');
    await reopened.close();
  });

  it('nach erneutem Absturz wieder wiederherstellbar', async () => {
    const { file, session, dir } = await crashedProject();
    const recovered = keep(value(await newStore(dir).recover(session.sessionId)));
    const found = value(await newStore(dir).listRecoverable());
    expect(found).toMatchObject([{ sessionId: recovered.sessionId, filePath: file }]);
  });

  it('Datei inzwischen geändert: Speichern fragt nach', async () => {
    const { file, session, dir } = await crashedProject();
    await writeFile(file, 'fremd');
    const recovered = keep(value(await newStore(dir).recover(session.sessionId)));
    expect(await recovered.save()).toMatchObject({ error: { code: 'FILE_CHANGED_EXTERNALLY' } });
    expect((await readFile(file)).toString()).toBe('fremd');
  });

  it('ausstehende Migrationssicherung wird nachgeholt', async () => {
    const file = join(root, 'alt.ecad');
    await copyFile(join(import.meta.dirname, 'fixtures', 'schema-v9.ecad'), file);
    const original = await readFile(file);
    const opened = value(await newStore().open(file)).session;
    keep(opened);
    value(await opened.updateInfo({ name: 'migriert' }));
    expect((await descriptor(opened)).pendingBackup).toEqual({ fromVersion: 9, sourcePath: file });
    const dir = await crash();
    const recovered = keep(value(await newStore(dir).recover(opened.sessionId)));
    const report = value(await recovered.save());
    expect(report.backupPath).not.toBeNull();
    expect(await readFile(report.backupPath ?? '')).toEqual(original);
  });

  it('erst die neue Programmversion migriert: Sicherung steht ebenfalls aus', async () => {
    const older = () =>
      createProjectStoreForTesting(storeOptions(root), { migrations: migrations.slice(0, -1) });
    const file = join(root, 'P.ecad');
    const first = value(await older().createNew({ name: 'P' }));
    keep(first);
    value(await first.saveAs(file));
    value(await first.updateInfo({ name: 'Q' }));
    const dir = await crash();
    const recovered = keep(value(await newStore(dir).recover(first.sessionId)));
    const report = value(await recovered.save());
    expect(report.backupPath).toContain(`.v${String(migrations.length - 1)}-backup`);
  });

  it('ohne Begleitdatei oder mit kaputter/fremder: angeboten ohne Pfad', async () => {
    const { session, dir } = await crashedProject();
    const json = join(dir, 'work', `${session.sessionId}.session.json`);
    const valid = await readFile(json, 'utf8');
    for (const text of [
      null,
      '{kaputt',
      'null',
      valid.replace(session.sessionId, '00000000-0000-4000-8000-000000000000'),
      JSON.stringify({ ...(JSON.parse(valid) as object), filePath: 'relativ.ecad' }),
    ]) {
      if (text === null) await nodeFs.remove(json);
      else await writeFile(json, text);
      expect(value(await newStore(dir).listRecoverable())).toMatchObject([
        { sessionId: session.sessionId, filePath: null, projectName: 'geändert' },
      ]);
    }
    const recovered = keep(value(await newStore(dir).recover(session.sessionId)));
    expect(recovered.getFilePath()).toBeNull();
    expect(recovered.isDirty()).toBe(true);
  });

  it('Begleitdatei ohne Kopie: Fehlerwert, nichts gelöscht', async () => {
    const { session, dir } = await crashedProject();
    for (const suffix of ['', '-wal']) {
      await nodeFs.remove(join(dir, 'work', `${session.sessionId}.sqlite${suffix}`));
    }
    const before = await contents(join(dir, 'work'));
    const store = newStore(dir);
    expect(value(await store.listRecoverable())).toEqual([]);
    const missing = { error: { code: 'FILE_NOT_FOUND' } };
    expect(await store.recover(session.sessionId)).toMatchObject(missing);
    expect(await store.discardRecoverable(session.sessionId)).toMatchObject(missing);
    expect(await contents(join(dir, 'work'))).toEqual(before);
  });

  it('Kennungen mit Pfadteilen werden abgewiesen', async () => {
    const { file, session, dir } = await crashedProject();
    const store = newStore(dir);
    for (const id of [
      '../P',
      '..\\P',
      `../work/${session.sessionId}`,
      file,
      '',
      `${session.sessionId}/x`,
      session.sessionId.toUpperCase(),
    ]) {
      const invalid = { error: { code: 'VALIDATION_FAILED' } };
      expect(await store.recover(id)).toMatchObject(invalid);
      expect(await store.discardRecoverable(id)).toMatchObject(invalid);
    }
    expect((await stat(file)).size).toBeGreaterThan(0);
  });

  it.each([
    ['neuerer Stand', 'SCHEMA_TOO_NEW', 'PRAGMA user_version = 999'],
    ['fremde Anwendung', 'NOT_AN_ECAD_FILE', 'PRAGMA application_id = 7'],
    ['ungültiges Dokument', 'FILE_CORRUPT', "UPDATE project_settings SET data = '{}'"],
    ['fremde Schemaobjekte', 'UNEXPECTED_SCHEMA_OBJECT', 'CREATE VIEW v AS SELECT 1'],
    ['kein SQLite', 'NOT_AN_ECAD_FILE', null],
    ['beschädigt', 'FILE_CORRUPT', 'damage'],
  ])('%s: Fehlerwert, Kopie bleibt liegen', async (_name, code, change) => {
    const { session, dir } = await crashedProject();
    const copy = join(dir, 'work', `${session.sessionId}.sqlite`);
    // Erst alles aus dem WAL in die Datei holen, dann dort verändern.
    const prepare = new DatabaseSync(copy);
    prepare.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    prepare.close();
    if (change === null || change === 'damage') {
      const bytes = await readFile(copy);
      if (change === null) bytes.fill(1, 0, 100);
      else bytes.fill(0xab, 4096);
      await writeFile(copy, bytes);
    } else {
      const db = new DatabaseSync(copy);
      db.exec(change);
      db.close();
    }
    const before = await contents(join(dir, 'work'));
    const store = newStore(dir);
    expect(await store.recover(session.sessionId)).toMatchObject({ error: { code } });
    expect(await contents(join(dir, 'work'))).toEqual(before);
    expect(value(await store.listRecoverable())).toHaveLength(1);
  });

  it('Begleitdatei der neuen Sitzung nicht schreibbar: alte Kopie bleibt', async () => {
    const { session, dir } = await crashedProject();
    const before = await contents(join(dir, 'work'));
    const fs: DbFs = { ...nodeFs, writeAtomic: () => Promise.reject(new Error('voll')) };
    const store = createProjectStoreForTesting(storeOptions(dir), { migrations, fs });
    expect((await store.recover(session.sessionId)).ok).toBe(false);
    expect(await contents(join(dir, 'work'))).toEqual(before);
  });

  it('verwerfen löscht genau diese Sitzung', async () => {
    const store = newStore();
    const a = keep(value(await store.createNew({ name: 'a' })));
    const b = keep(value(await store.createNew({ name: 'b' })));
    value(await a.updateInfo({ name: 'a2' }));
    value(await b.updateInfo({ name: 'b2' }));
    const dir = await crash();
    const other = newStore(dir);
    value(await other.discardRecoverable(a.sessionId));
    const names = await readdir(join(dir, 'work'));
    expect(names.filter((n) => n.startsWith(a.sessionId))).toEqual([]);
    expect(value(await other.listRecoverable())).toMatchObject([{ sessionId: b.sessionId }]);
  });

  it('nicht lesbare Kopie: angeboten ohne Namen', async () => {
    const { session, dir } = await crashedProject();
    await nodeFs.remove(join(dir, 'work', `${session.sessionId}.sqlite-wal`));
    await writeFile(join(dir, 'work', `${session.sessionId}.sqlite`), 'Schrott');
    expect(value(await newStore(dir).listRecoverable())).toMatchObject([{ projectName: null }]);
  });

  it('fehlgeschlagenes Öffnen hinterlässt nichts', async () => {
    const file = join(root, 'x.ecad');
    await writeFile(file, 'SQLite format 3\u0000 kaputt');
    expect((await newStore().open(file)).ok).toBe(false);
    expect(await readdir(work())).toEqual([]);
  });
});
