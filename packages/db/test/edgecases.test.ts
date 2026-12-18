import { chmod, copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectSession } from '@ecad/core';
import { ProjectInfoLimits } from '@ecad/core';
import { createProjectStore } from '../src/index';
import { inspectDb, listDir, makeTempDir, removeDir, storeOptions } from './helpers';

const fixture = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures/schema-v1.ecad');

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

async function create(name: string, description?: string): Promise<ProjectSession> {
  const store = createProjectStore(storeOptions(root));
  const r = await store.createNew(description === undefined ? { name } : { name, description });
  if (!r.ok) throw new Error(r.error.code);
  return r.value;
}

async function reopen(path: string): Promise<ProjectSession> {
  const r = await createProjectStore(storeOptions(root)).open(path);
  if (!r.ok) throw new Error(r.error.code);
  return r.value.session;
}

describe('Sonderzeichen in Name und Pfad', () => {
  const names = [
    'Schaltschrank Übergröße ÄÖÜ ß',
    'Anlage 日本語 العربية',
    'Emoji 🔧⚡ 𝔘𝔫𝔦',
    'Quote \' " ; -- DROP TABLE project; %s \\ /',
    'Zeile1\nZeile2\ttab',
  ];
  for (const name of names) {
    it(`Name roundtrip: ${JSON.stringify(name)}`, async () => {
      const s = await create(name, `Beschreibung ${name}`);
      const path = join(root, 'p.ecad');
      expect((await s.saveAs(path)).ok).toBe(true);
      await s.close();
      const o = await reopen(path);
      const info = await o.getInfo();
      expect(info.ok && info.value.name).toBe(name.trim());
      expect(info.ok && info.value.description).toBe(`Beschreibung ${name}`);
      await o.close();
    });
  }

  it('Ordner mit Leerzeichen, Umlauten und Emoji im Pfad: speichern, öffnen, erneut speichern', async () => {
    const dir = join(root, 'Mein Projekt ÄÖÜ äöü ß 🔧', 'Unterordner mit Leerzeichen');
    await mkdir(dir, { recursive: true });
    const path = join(dir, 'Schrank №1 ü.ecad');
    const s = await create('Pfadtest');
    expect((await s.saveAs(path)).ok).toBe(true);
    await s.close();
    const o = await reopen(path);
    expect((await o.updateInfo({ name: 'Geändert' })).ok).toBe(true);
    expect((await o.save()).ok).toBe(true);
    await o.close();
    expect(inspectDb(path).integrity).toBe('ok');
    expect(await listDir(dir)).toEqual(['Schrank №1 ü.ecad']);
  });

  async function longPathCase(target: number): Promise<{ path: string; dir: string }> {
    let dir = root;
    while (dir.length < target - 40) dir = join(dir, 'ordner-' + 'x'.repeat(20));
    await mkdir(dir, { recursive: true });
    const path = join(dir, 'a'.repeat(Math.max(1, target - dir.length - 1 - 5)) + '.ecad');
    return { path, dir };
  }

  it('langer Pfad (ca. 200 Zeichen) funktioniert', async () => {
    const { path } = await longPathCase(200);
    expect(path.length).toBeGreaterThanOrEqual(195);
    const s = await create('Lang');
    expect((await s.saveAs(path)).ok).toBe(true);
    await s.close();
    const o = await reopen(path);
    expect(o.getFilePath()).toBe(path);
    await o.close();
  });

  it('extrem langer Pfad (> MAX_PATH, Temp-Name ist kurz und fest, siehe companions.test): definierter Fehler statt Exception, keine Reste', async () => {
    const { path, dir } = await longPathCase(280);
    expect(path.length).toBeGreaterThan(260);
    const s = await create('Zu lang');
    const r = await s.saveAs(path);
    if (!r.ok) {
      expect(['SAVE_FAILED', 'FILE_ACCESS_DENIED']).toContain(r.error.code);
      expect(await listDir(dir)).toEqual([]);
    }
    await s.close();
  });
});

describe('Limits', () => {
  it('Beschreibung exakt an der Grenze wird gespeichert, Grenze+1 abgelehnt', async () => {
    const max = ProjectInfoLimits.descriptionMaxLength;
    const s = await create('Limit');
    const ok = await s.updateInfo({ description: 'ä'.repeat(max) });
    expect(ok.ok).toBe(true);
    const bad = await s.updateInfo({ description: 'ä'.repeat(max + 1) });
    expect(!bad.ok && bad.error.code).toBe('VALIDATION_FAILED');
    const path = join(root, 'l.ecad');
    expect((await s.saveAs(path)).ok).toBe(true);
    await s.close();
    const o = await reopen(path);
    const info = await o.getInfo();
    expect(info.ok && info.value.description.length).toBe(max);
    await o.close();
  });

  it('Name exakt 200 Zeichen ok, 201 abgelehnt', async () => {
    const max = ProjectInfoLimits.nameMaxLength;
    const s = await create('x');
    expect((await s.updateInfo({ name: 'n'.repeat(max) })).ok).toBe(true);
    const bad = await s.updateInfo({ name: 'n'.repeat(max + 1) });
    expect(!bad.ok && bad.error.code).toBe('VALIDATION_FAILED');
    await s.close();
  });

  it('Name nur aus Leerzeichen wird abgelehnt', async () => {
    const r = await createProjectStore(storeOptions(root)).createNew({ name: '   ' });
    expect(!r.ok && r.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('Speichern: Wiederholung und Ziel', () => {
  it('Speichern unter auf die gerade geöffnete Datei funktioniert und lässt keine Reste', async () => {
    const path = join(root, 'same.ecad');
    const s = await create('Same');
    expect((await s.saveAs(path)).ok).toBe(true);
    await s.updateInfo({ name: 'Same 2' });
    const again = await s.saveAs(path);
    expect(again.ok).toBe(true);
    expect(s.isDirty()).toBe(false);
    expect(s.getFilePath()).toBe(path);
    expect(await listDir(root)).toEqual(['same.ecad', 'work']);
    await s.close();
    const o = await reopen(path);
    const info = await o.getInfo();
    expect(info.ok && info.value.name).toBe('Same 2');
    await o.close();
  });

  it('50 Speichern-Vorgänge hintereinander (auch ohne Änderung) bleiben gültig, ohne Reste', async () => {
    const path = join(root, 'many.ecad');
    const s = await create('Viele');
    expect((await s.saveAs(path)).ok).toBe(true);
    for (let i = 0; i < 50; i++) {
      if (i % 2 === 0) await s.updateInfo({ description: `Stand ${i}` });
      const r = await s.save();
      if (!r.ok) throw new Error(`Save ${i}: ${r.error.code}`);
    }
    expect(await listDir(root)).toEqual(['many.ecad', 'work']);
    expect(inspectDb(path).integrity).toBe('ok');
    await s.close();
    const o = await reopen(path);
    const info = await o.getInfo();
    expect(info.ok && info.value.description).toBe('Stand 48');
    await o.close();
  });

  it('Datei während der Sitzung gelöscht: save legt sie neu an oder meldet definierten Fehler', async () => {
    const path = join(root, 'del.ecad');
    const s = await create('Gelöscht');
    expect((await s.saveAs(path)).ok).toBe(true);
    await rm(path);
    await s.updateInfo({ name: 'Nach Löschung' });
    const r = await s.save();
    // gemessen (Windows): Datei wird stillschweigend neu angelegt (Löschung gilt nicht als externe Änderung)
    if (r.ok) {
      expect(inspectDb(path).integrity).toBe('ok');
    } else {
      expect(['FILE_CHANGED_EXTERNALLY', 'SAVE_FAILED', 'FILE_NOT_FOUND']).toContain(r.error.code);
    }
    // Mit expliziter Bestätigung muss es in jedem Fall gelingen
    const forced = await s.save({ overwriteExternalChanges: true });
    expect(forced.ok).toBe(true);
    const o = await reopen(path);
    const info = await o.getInfo();
    expect(info.ok && info.value.name).toBe('Nach Löschung');
    await o.close();
    await s.close();
  });

  it('Zielordner schreibgeschützt: SAVE_FAILED/FILE_ACCESS_DENIED, Original unverändert, keine Reste', async () => {
    const dir = join(root, 'ro');
    await mkdir(dir);
    const path = join(dir, 'ro.ecad');
    const s = await create('ReadOnly');
    expect((await s.saveAs(path)).ok).toBe(true);
    const before = await readFile(path);
    await s.updateInfo({ name: 'Neu' });
    // Unter Windows sperrt das Readonly-Attribut eines Ordners keine Dateierzeugung; daher Zieldatei sperren.
    await chmod(path, 0o444);
    let r = await s.save();
    await chmod(path, 0o666);
    if (process.platform === 'win32') expect(r.ok).toBe(false); // gemessen: SAVE_FAILED
    if (r.ok) {
      // Plattform erzwingt Schreibschutz nicht (z. B. Windows, Rename über Readonly-Datei möglich)
      r = await s.save();
      expect(r.ok).toBe(true);
    } else {
      expect(['SAVE_FAILED', 'FILE_ACCESS_DENIED']).toContain(r.error.code);
      expect((await readFile(path)).equals(before)).toBe(true);
      expect(await listDir(dir)).toEqual(['ro.ecad']);
    }
    await s.close();
  });

  it('Öffnen einer schreibgeschützten Datei gelingt, Datei bleibt bytegleich', async () => {
    const path = join(root, 'ro-open.ecad');
    await copyFile(fixture, path);
    await chmod(path, 0o444);
    const before = await readFile(path);
    const o = await reopen(path);
    await o.close();
    await chmod(path, 0o666);
    expect((await readFile(path)).equals(before)).toBe(true);
  });
});

describe('Migration v1 -> aktuell mit Backup (Golden)', () => {
  it('Fixture öffnen, ändern, speichern: Backup bytegleich zum Original, Datei auf aktueller Version', async () => {
    const path = join(root, 'alt.ecad');
    await copyFile(fixture, path);
    const original = await readFile(path);
    const store = createProjectStore(storeOptions(root));
    const opened = await store.open(path);
    if (!opened.ok) throw new Error(opened.error.code);
    // Schema ist aktuell 1: die v1-Fixture darf nicht migriert werden; bei höheren Versionen muss from < to gelten
    expect(
      store.currentSchemaVersion === 1
        ? opened.value.migration === null
        : (opened.value.migration?.fromVersion ?? 99) < (opened.value.migration?.toVersion ?? 0),
    ).toBe(true);
    const s = opened.value.session;
    await s.updateInfo({ name: 'Nach Migration' });
    const saved = await s.save();
    expect(saved.ok).toBe(true);
    await s.close();
    expect(inspectDb(path).userVersion).toBe(store.currentSchemaVersion);
    if (opened.value.migration) {
      const names = await listDir(root);
      const backup = names.find((n) => n.includes('-backup'));
      expect(backup).toBeDefined();
      expect((await readFile(join(root, backup ?? ''))).equals(original)).toBe(true);
    }
    expect((await stat(path)).size).toBeGreaterThan(0);
  });
});

describe('Beschädigte Eingaben', () => {
  it('Datei mit SQLite-Header aber Müll danach -> FILE_CORRUPT oder NOT_AN_ECAD_FILE, nie Exception', async () => {
    const path = join(root, 'junk.ecad');
    const junk = Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(4096, 0xab)]);
    await writeFile(path, junk);
    const r = await createProjectStore(storeOptions(root)).open(path);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(['FILE_CORRUPT', 'NOT_AN_ECAD_FILE']).toContain(r.error.code);
    expect((await readFile(path)).equals(junk)).toBe(true);
    expect(await listDir(join(root, 'work'))).toEqual([]);
  });

  it('Pfad ist ein Verzeichnis -> definierter Fehler, keine Exception', async () => {
    const dir = join(root, 'ordner.ecad');
    await mkdir(dir);
    const r = await createProjectStore(storeOptions(root)).open(dir);
    expect(r.ok).toBe(false);
  });
});
