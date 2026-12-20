import { copyFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  EcadFile,
  canonicalJson,
  createDocumentEditor,
  createDocumentState,
  createObjects,
  createPage,
  setProjectProperty,
  type ChangeSet,
  type DocumentSnapshot,
  type ProjectDocumentSession,
} from '@ecad/core';
import { createSequentialIdGenerator } from '@ecad/core/test-support';
import { CURRENT_SCHEMA_VERSION, createProjectStore } from '../src/index';
import { inspectDb, listDir, makeTempDir, removeDir, storeOptions } from './helpers';

const v1Fixture = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures/schema-v1.ecad');

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

type Row = Record<string, unknown>;

function rows(path: string, sql: string): Row[] {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
}

async function open(path: string) {
  const r = await createProjectStore(storeOptions(root)).open(path);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

async function snapshotOf(session: ProjectDocumentSession): Promise<DocumentSnapshot> {
  const r = await session.loadDocument();
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

/** Bearbeitet das geladene Dokument im Editor und liefert das zusammengefasste ChangeSet. */
async function edit(session: ProjectDocumentSession): Promise<ChangeSet> {
  const state = createDocumentState(await snapshotOf(session));
  if (!state.ok) throw new Error('state');
  const editor = createDocumentEditor(state.value, {
    generateId: createSequentialIdGenerator('00000000-0000-4000-8000-9'),
    now: () => 0,
  });
  const changes: ChangeSet['changes'][number][] = [];
  editor.onCommitted((e) => changes.push(...e.changeSet.changes));
  const page = editor.execute(createPage({ title: 'Migrationsseite' }));
  if (!page.ok) throw new Error('page');
  const pageId = page.value.changes[0]?.id ?? '';
  const stroke = { color: null, width: null, lineType: null } as const;
  const objects = editor.execute(
    createObjects([
      { kind: 'line', pageId, start: { x: 0, y: 0 }, end: { x: 4000, y: 0 }, stroke },
      { kind: 'circle', pageId, center: { x: 2000, y: 2000 }, radius: 500, stroke, fill: null },
    ]),
  );
  if (!objects.ok) throw new Error('objects');
  const prop = editor.execute(setProjectProperty('customer', 'Müller & Söhne GmbH'));
  if (!prop.ok) throw new Error('prop');
  return { changes };
}

describe('Migration 1 -> aktuell: Datenerhalt', () => {
  it('die v1-Fixture hat das erwartete Ausgangsschema (Absicherung der Fixture selbst)', () => {
    const info = inspectDb(v1Fixture);
    expect(info.userVersion).toBe(1);
    expect(info.applicationId).toBe(EcadFile.applicationId);
    expect(info.tables).toEqual(['file_meta', 'project', 'schema_migrations']);
  });

  it('alle v1-Zeilen bleiben nach Migration und Speichern unverändert erhalten', async () => {
    const path = join(root, 'alt.ecad');
    await copyFile(v1Fixture, path);
    const projectBefore = rows(path, 'SELECT * FROM project');
    const historyBefore = rows(path, 'SELECT * FROM schema_migrations ORDER BY version');
    expect(projectBefore).toHaveLength(1);

    const { session, migration } = await open(path);
    expect(migration).toMatchObject({ fromVersion: 1, toVersion: CURRENT_SCHEMA_VERSION });
    expect((await session.save()).ok).toBe(true);
    await session.close();

    const projectAfter = rows(path, 'SELECT * FROM project');
    expect(projectAfter).toHaveLength(1);
    // modified_at darf sich ändern, alles andere nicht
    const strip = (r: Row) => ({ ...r, modified_at: undefined });
    expect(projectAfter.map(strip)).toEqual(projectBefore.map(strip));

    const historyAfter = rows(path, 'SELECT * FROM schema_migrations ORDER BY version');
    expect(historyAfter[0]).toEqual(historyBefore[0]);
    expect(historyAfter.map((r) => r['version'])).toEqual(
      Array.from({ length: CURRENT_SCHEMA_VERSION }, (_, i) => i + 1),
    );
    expect(inspectDb(path)).toMatchObject({
      userVersion: CURRENT_SCHEMA_VERSION,
      applicationId: EcadFile.applicationId,
      integrity: 'ok',
    });
  });

  it('Öffnen und Schließen ohne Speichern lässt die Datei bytegleich und legt kein Backup an', async () => {
    const path = join(root, 'alt.ecad');
    await copyFile(v1Fixture, path);
    const original = await readFile(path);
    const { session } = await open(path);
    await session.close();
    expect(await readFile(path)).toEqual(original);
    expect((await listDir(root)).filter((f) => f.includes('backup'))).toEqual([]);
  });

  it('migriertes Projekt lässt sich bearbeiten, speichern und ohne erneute Migration wieder öffnen (Umlaute, Sonderzeichen)', async () => {
    const path = join(root, 'alt.ecad');
    await copyFile(v1Fixture, path);
    const original = await readFile(path);
    const { session } = await open(path);
    const changeSet = await edit(session);
    const applied = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet,
    });
    expect(applied.ok).toBe(true);
    const expected = await snapshotOf(session);
    expect(expected.pages).toHaveLength(1);
    expect(expected.pageObjects).toHaveLength(2);
    await session.updateInfo({ description: 'Änderung: Größe ß €' });
    const saved = await session.save();
    expect(saved.ok && saved.value.backupPath).toBe(join(root, 'alt.v1-backup.ecad'));
    await session.close();
    expect(await readFile(join(root, 'alt.v1-backup.ecad'))).toEqual(original);

    const again = await open(path);
    expect(again.migration).toBeNull();
    const info = await again.session.getInfo();
    expect(info.ok && info.value).toMatchObject({
      projectId: '00000000-0000-4000-8000-000000000001',
      name: 'Fixture-Projekt',
      description: 'Änderung: Größe ß €',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const reloaded = await snapshotOf(again.session);
    const norm = (s: DocumentSnapshot) => canonicalJson({ ...s, sessionId: '', revision: 0 });
    expect(norm(reloaded)).toBe(norm(expected));
    expect(reloaded.properties.find((p) => p.key === 'customer')?.value).toBe(
      'Müller & Söhne GmbH',
    );
    await again.session.close();
  });

  it('das Backup ist selbst eine gültige v1-Datei, die erneut verlustfrei migriert werden kann', async () => {
    const path = join(root, 'alt.ecad');
    await copyFile(v1Fixture, path);
    const first = await open(path);
    await first.session.save();
    await first.session.close();
    const backup = join(root, 'alt.v1-backup.ecad');
    expect(inspectDb(backup).userVersion).toBe(1);
    const second = await open(backup);
    expect(second.migration).toMatchObject({ fromVersion: 1 });
    const snap = await snapshotOf(second.session);
    expect(snap.pages).toEqual([]);
    expect(snap.layers).toHaveLength(11);
    const info = await second.session.getInfo();
    expect(info.ok && info.value.name).toBe('Fixture-Projekt');
    await second.session.close();
  });

  it('Speichern unter nach Migration trennt die Datei vom Original und enthält alle Daten', async () => {
    const path = join(root, 'alt.ecad');
    await copyFile(v1Fixture, path);
    const original = await readFile(path);
    const { session } = await open(path);
    const target = join(root, 'neu.ecad');
    expect((await session.saveAs(target)).ok).toBe(true);
    await session.close();
    expect(await readFile(path)).toEqual(original);
    expect(inspectDb(target).userVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(rows(target, 'SELECT name FROM project')).toEqual([{ name: 'Fixture-Projekt' }]);
  });
});
