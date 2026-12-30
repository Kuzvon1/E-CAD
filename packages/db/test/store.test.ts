import { copyFile, readFile, truncate, utimes, writeFile, appendFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EcadFile, type ProjectSession } from '@ecad/core';
import {
  CURRENT_SCHEMA_VERSION,
  createProjectStore,
  createProjectStoreForTesting,
  migrations,
} from '../src/index';
import { nodeFs, type DbFs } from '../src/fsFacade';
import { fixedNow, inspectDb, listDir, makeTempDir, removeDir, storeOptions } from './helpers';

const fixture = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures/schema-v1.ecad');

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

async function newSaved(
  name = 'Anlage 1',
  file = 'a.ecad',
): Promise<{ session: ProjectSession; path: string }> {
  const store = createProjectStore(storeOptions(root));
  const created = await store.createNew({ name, description: 'Beschreibung' });
  if (!created.ok) throw new Error(created.error.code);
  const path = join(root, file);
  const saved = await created.value.saveAs(path);
  if (!saved.ok) throw new Error(saved.error.code);
  return { session: created.value, path };
}

describe('Abnahme 1-3: neu, speichern, öffnen', () => {
  it('createNew -> saveAs erzeugt genau eine gültige Datei', async () => {
    const store = createProjectStore(storeOptions(root));
    expect(store.currentSchemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    const created = await store.createNew({ name: '  Anlage  ' });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const s = created.value;
    expect(s.getFilePath()).toBeNull();
    expect(s.isDirty()).toBe(false);
    const saved = await s.saveAs(join(root, 'a'));
    expect(saved.ok && saved.value.filePath).toBe(join(root, 'a.ecad'));
    expect(await listDir(root)).toEqual(['a.ecad', 'work']);
    const info = inspectDb(join(root, 'a.ecad'));
    expect(info.applicationId).toBe(EcadFile.applicationId);
    expect(info.userVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(info.journalMode).toBe('delete');
    expect(info.integrity).toBe('ok');
    expect(info.tables).toEqual([
      'article',
      'article_assignment',
      'bus_network',
      'bus_node',
      'cabinet',
      'cabinet_duct',
      'cabinet_placement',
      'cabinet_rail',
      'cabinet_surface',
      'cable',
      'cable_core',
      'cable_type',
      'custom_rule',
      'device',
      'file_meta',
      'image_blob',
      'layer',
      'page',
      'page_object',
      'plc_channel',
      'plc_module',
      'plc_station',
      'potential',
      'project',
      'project_property',
      'project_settings',
      'project_symbol',
      'report_definition',
      'report_template',
      'revision',
      'revision_state',
      'revision_state_image',
      'rule_exception',
      'schema_migrations',
      'strip_entry',
      'structure_node',
      'terminal_bridge',
      'terminal_strip',
      'terminal_type',
      'title_block_template',
      'translation',
    ]);
    await s.close();
  });

  it('open liefert identisches ProjectInfo, nicht dirty, ohne Migration', async () => {
    const { session, path } = await newSaved();
    const before = await session.getInfo();
    await session.close();
    const opened = await createProjectStore(storeOptions(root)).open(path);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.value.migration).toBeNull();
    expect(opened.value.session.isDirty()).toBe(false);
    expect(opened.value.session.getFilePath()).toBe(path);
    expect(await opened.value.session.getInfo()).toEqual(before);
    await opened.value.session.close();
  });

  it('updateInfo setzt dirty und modifiedAt, save setzt zurück, Änderung bleibt erhalten', async () => {
    const { session, path } = await newSaved();
    const later = new Date('2027-01-01T00:00:00.000Z');
    const store = createProjectStore(storeOptions(root, { clock: () => later }));
    await session.close();
    const opened = await store.open(path);
    if (!opened.ok) throw new Error('open');
    const s = opened.value.session;
    const upd = await s.updateInfo({ name: ' Neu ', description: 'x' });
    expect(upd.ok && upd.value.name).toBe('Neu');
    expect(upd.ok && upd.value.modifiedAt).toBe(later.toISOString());
    expect(s.isDirty()).toBe(true);
    expect((await s.save()).ok).toBe(true);
    expect(s.isDirty()).toBe(false);
    await s.close();
    const again = await store.open(path);
    if (!again.ok) throw new Error('reopen');
    const info = await again.value.session.getInfo();
    expect(info.ok && info.value.name).toBe('Neu');
    await again.value.session.close();
  });

  it('Validierung: Name leer/zu lang, Beschreibung zu lang; Fehler ändern nichts', async () => {
    const { session } = await newSaved();
    for (const patch of [
      { name: '   ' },
      { name: 'x'.repeat(201) },
      { description: 'y'.repeat(4001) },
    ]) {
      const r = await session.updateInfo(patch);
      expect(!r.ok && r.error.code).toBe('VALIDATION_FAILED');
    }
    expect(session.isDirty()).toBe(false);
    const ok200 = await session.updateInfo({
      name: 'x'.repeat(200),
      description: 'y'.repeat(4000),
    });
    expect(ok200.ok).toBe(true);
    const store = createProjectStore(storeOptions(root));
    expect((await store.createNew({ name: '' })).ok).toBe(false);
    await session.close();
  });

  it('save ohne Pfad -> NO_FILE_PATH', async () => {
    const created = await createProjectStore(storeOptions(root)).createNew({ name: 'x' });
    if (!created.ok) throw new Error('create');
    const r = await created.value.save();
    expect(!r.ok && r.error.code).toBe('NO_FILE_PATH');
    await created.value.close();
  });

  it('saveAs behält die Projekt-ID und ersetzt den Pfad', async () => {
    const { session } = await newSaved();
    const id = await session.getInfo();
    const r = await session.saveAs(join(root, 'b.ecad'));
    expect(r.ok).toBe(true);
    expect(session.getFilePath()).toBe(join(root, 'b.ecad'));
    expect(await session.getInfo()).toEqual(id);
    await session.close();
  });
});

describe('Abnahme 4: fehlerhafte Dateien', () => {
  const bytes = async (p: string) => readFile(p);

  it('fehlende Datei', async () => {
    const r = await createProjectStore(storeOptions(root)).open(join(root, 'nope.ecad'));
    expect(!r.ok && r.error.code).toBe('FILE_NOT_FOUND');
  });

  it('relativer Pfad', async () => {
    const r = await createProjectStore(storeOptions(root)).open('rel.ecad');
    expect(!r.ok && r.error.code).toBe('VALIDATION_FAILED');
  });

  it('Textdatei und leere Datei -> NOT_AN_ECAD_FILE, bytegleich', async () => {
    for (const [name, content] of [
      ['t.ecad', 'hello world, no sqlite here'],
      ['e.ecad', ''],
    ] as const) {
      const p = join(root, name);
      await writeFile(p, content);
      const before = await bytes(p);
      const r = await createProjectStore(storeOptions(root)).open(p);
      expect(!r.ok && r.error.code).toBe('NOT_AN_ECAD_FILE');
      expect(await bytes(p)).toEqual(before);
    }
  });

  it('SQLite ohne application_id -> NOT_AN_ECAD_FILE', async () => {
    const p = join(root, 'foreign.ecad');
    const db = new DatabaseSync(p);
    db.exec('CREATE TABLE t (a INTEGER); INSERT INTO t VALUES (1)');
    db.close();
    const before = await bytes(p);
    const r = await createProjectStore(storeOptions(root)).open(p);
    expect(!r.ok && r.error.code).toBe('NOT_AN_ECAD_FILE');
    expect(await bytes(p)).toEqual(before);
  });

  it('abgeschnittene und überschriebene Datei -> FILE_CORRUPT', async () => {
    for (const size of [100, 6000]) {
      const p = join(root, `trunc${String(size)}.ecad`);
      await copyFile(fixture, p);
      await truncate(p, size);
      const before = await bytes(p);
      const r = await createProjectStore(storeOptions(root)).open(p);
      expect(!r.ok && r.error.code, `size ${String(size)}`).toBe('FILE_CORRUPT');
      expect(await bytes(p)).toEqual(before);
    }
    const p = join(root, 'garbled.ecad');
    const data = await readFile(fixture);
    data.fill(0xab, 4096, 8192);
    await writeFile(p, data);
    const r = await createProjectStore(storeOptions(root)).open(p);
    expect(!r.ok && r.error.code).toBe('FILE_CORRUPT');
  });

  it('neuere Schemaversion -> SCHEMA_TOO_NEW, Datei unverändert', async () => {
    const p = join(root, 'new.ecad');
    await copyFile(fixture, p);
    const db = new DatabaseSync(p);
    db.exec(`PRAGMA user_version = ${String(CURRENT_SCHEMA_VERSION + 4)}`);
    db.close();
    const before = await bytes(p);
    const r = await createProjectStore(storeOptions(root)).open(p);
    expect(!r.ok && r.error.code).toBe('SCHEMA_TOO_NEW');
    expect(!r.ok && r.error.params).toMatchObject({
      fileVersion: CURRENT_SCHEMA_VERSION + 4,
      appVersion: CURRENT_SCHEMA_VERSION,
    });
    expect(await bytes(p)).toEqual(before);
    expect(await listDir(join(root, 'work'))).toEqual([]);
  });
});

describe('Abnahme 6: externe Änderung', () => {
  it('FILE_CHANGED_EXTERNALLY, dann mit overwriteExternalChanges ok', async () => {
    const { session, path } = await newSaved();
    await session.updateInfo({ name: 'lokal' });
    await appendFile(path, 'x');
    const t = new Date(Date.now() + 5000);
    await utimes(path, t, t);
    const r = await session.save();
    expect(!r.ok && r.error.code).toBe('FILE_CHANGED_EXTERNALLY');
    expect(session.isDirty()).toBe(true);
    const r2 = await session.save({ overwriteExternalChanges: true });
    expect(r2.ok).toBe(true);
    expect(session.isDirty()).toBe(false);
    expect((await session.save()).ok).toBe(true);
    await session.close();
  });
});

describe('Abnahme 7: Fehler beim Speichern', () => {
  it('Rename schlägt dauerhaft fehl -> SAVE_FAILED, Ziel unverändert, keine Temp-Datei', async () => {
    const { session, path } = await newSaved();
    await session.close();
    const failing: DbFs = {
      ...nodeFs,
      rename: () => Promise.reject(Object.assign(new Error('nope'), { code: 'EPERM' })),
    };
    const sleeps: number[] = [];
    const store = createProjectStoreForTesting(storeOptions(root), {
      migrations,
      fs: failing,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    });
    const opened = await store.open(path);
    if (!opened.ok) throw new Error('open');
    const s = opened.value.session;
    await s.updateInfo({ name: 'geändert' });
    const before = await readFile(path);
    const r = await s.save();
    expect(!r.ok && r.error.code).toBe('SAVE_FAILED');
    expect(sleeps.length).toBe(5);
    expect(await readFile(path)).toEqual(before);
    expect((await listDir(root)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    expect(s.isDirty()).toBe(true);
    await s.close();
  });

  it('Rename gelingt nach vorübergehendem EBUSY (Retry)', async () => {
    const { session, path } = await newSaved();
    await session.close();
    let calls = 0;
    const flaky: DbFs = {
      ...nodeFs,
      rename: (a, b) => {
        if (++calls <= 2)
          return Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' }));
        return nodeFs.rename(a, b);
      },
    };
    const store = createProjectStoreForTesting(storeOptions(root), {
      migrations,
      fs: flaky,
      sleep: () => Promise.resolve(),
    });
    const opened = await store.open(path);
    if (!opened.ok) throw new Error('open');
    await opened.value.session.updateInfo({ name: 'retry' });
    expect((await opened.value.session.save()).ok).toBe(true);
    expect(calls).toBe(3);
    await opened.value.session.close();
  });

  it('Zielordner existiert nicht -> SAVE_FAILED ohne Reste', async () => {
    const created = await createProjectStore(storeOptions(root)).createNew({ name: 'x' });
    if (!created.ok) throw new Error('create');
    const r = await created.value.saveAs(join(root, 'missing-dir', 'a.ecad'));
    expect(!r.ok && r.error.code).toBe('SAVE_FAILED');
    expect(await listDir(root)).toEqual(['work']);
    await created.value.close();
  });
});

describe('Abnahme 8: close', () => {
  it('Operationen nach close -> NO_PROJECT_OPEN, Arbeitskopie weg, idempotent', async () => {
    const { session } = await newSaved();
    expect((await listDir(join(root, 'work'))).length).toBeGreaterThan(0);
    await session.close();
    await session.close();
    expect(await listDir(join(root, 'work'))).toEqual([]);
    for (const r of [
      await session.getInfo(),
      await session.updateInfo({ name: 'x' }),
      await session.save(),
      await session.saveAs(join(root, 'z.ecad')),
    ]) {
      expect(!r.ok && r.error.code).toBe('NO_PROJECT_OPEN');
    }
    expect(session.getFilePath()).toBeNull();
    expect(session.isDirty()).toBe(false);
  });
});

describe('Abnahme 9: Serialisierung', () => {
  it('parallele Aufrufe laufen ohne Fehler und in Reihenfolge', async () => {
    const { session } = await newSaved();
    const results = await Promise.all([
      session.updateInfo({ name: 'A' }),
      session.save(),
      session.updateInfo({ name: 'B' }),
      session.getInfo(),
      session.close(),
      session.getInfo(),
    ]);
    expect(results[0].ok).toBe(true);
    expect(results[1].ok).toBe(true);
    expect(results[2].ok).toBe(true);
    const last = results[3];
    expect(last.ok && last.value.name).toBe('B');
    const after = results[5];
    expect(!after.ok && after.error.code).toBe('NO_PROJECT_OPEN');
  });
});

describe('Golden-Fixture schema-v1', () => {
  it('öffnet mit realer Migrationsliste, Inhalt erhalten, speichern, erneut öffnen', async () => {
    const p = join(root, 'copy.ecad');
    await copyFile(fixture, p);
    const store = createProjectStore(storeOptions(root));
    const opened = await store.open(p);
    if (!opened.ok) throw new Error(JSON.stringify(opened.error));
    expect(opened.value.session.getSchemaVersion()).toBe(CURRENT_SCHEMA_VERSION);
    const info = await opened.value.session.getInfo();
    expect(info.ok && info.value).toMatchObject({
      projectId: '00000000-0000-4000-8000-000000000001',
      name: 'Fixture-Projekt',
      description: 'Golden-Fixture Schema v1',
    });
    if (CURRENT_SCHEMA_VERSION === 1) expect(opened.value.migration).toBeNull();
    else expect(opened.value.migration?.fromVersion).toBe(1);
    await opened.value.session.updateInfo({ description: 'geändert' });
    const saved = await opened.value.session.save();
    expect(saved.ok).toBe(true);
    await opened.value.session.close();
    if (CURRENT_SCHEMA_VERSION > 1) {
      expect(saved.ok && saved.value.backupPath).toBe(join(root, 'copy.v1-backup.ecad'));
    }
    const again = await store.open(p);
    expect(again.ok && again.value.migration).toBeNull();
    if (again.ok) await again.value.session.close();
  });

  it('Fixture ist unverändert (Größe/Version eingefroren)', () => {
    const info = inspectDb(fixture);
    expect(info.userVersion).toBe(1);
    expect(info.applicationId).toBe(EcadFile.applicationId);
    expect(fixedNow).toBeInstanceOf(Date);
  });
});
