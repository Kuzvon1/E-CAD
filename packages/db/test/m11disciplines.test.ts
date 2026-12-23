import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  canonicalJson,
  createDocumentState,
  type ChangeSet,
  type DocumentSnapshot,
  type EntityChange,
  type Page,
  type ProjectDocumentSession,
  type WireObject,
} from '@ecad/core';
import { createProjectStore } from '../src/index';
import { inspectDb, makeTempDir, removeDir, storeOptions } from './helpers';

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

/** Alle Zeilen aller Tabellen außer den Verwaltungstabellen. */
function dump(path: string): Map<string, unknown[]> {
  const db = new DatabaseSync(path, { readOnly: true });
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
    .all()
    .map((r) => String(r['name']))
    .filter((t) => t !== 'schema_migrations' && t !== 'file_meta');
  const out = new Map(
    tables.map((t) => [t, db.prepare(`SELECT * FROM "${t}" ORDER BY 1`).all() as unknown[]]),
  );
  db.close();
  return out;
}

/** Je eine Seite der neuen Arten mit einer Linie. */
function disciplinePages(state: DocumentSnapshot): ChangeSet {
  const changes: EntityChange[] = [];
  Kinds.forEach((kind, i) => {
    const n = String(i + 1);
    const template = state.pages[0];
    if (template === undefined) throw new Error('Fixture ohne Seite');
    const page: Page = {
      ...template,
      id: `00000000-0000-4000-8000-00000000b00${n}`,
      kind,
      number: 900 + i,
      title: kind,
    };
    const wire: WireObject = {
      id: `00000000-0000-4000-8000-00000000c00${n}`,
      pageId: page.id,
      layerId: BuiltinIds.layers.wires,
      z: 1,
      kind: 'wire',
      from: { type: 'free', point: { x: 1000, y: 1000 } },
      to: { type: 'free', point: { x: 5000, y: 1000 } },
      vertices: [],
      routing: 'manual',
      attributes: { number: kind, numberSource: 'manual', crossSection: null, color: null },
      stroke: { color: null, width: 35, lineType: 'dashed' },
      label: null,
    };
    changes.push(
      { kind: 'page', id: page.id, before: null, after: page },
      { kind: 'pageObject', id: wire.id, before: null, after: wire },
    );
  });
  return { changes };
}

describe('Schema v11 (M11, ADR 0070)', () => {
  it('v10 -> v11 ändert keine Zeile; Backup beim Speichern, Schnappschuss davor und danach gleich', async () => {
    const path = await copyFixture('schema-v10.ecad');
    const original = await readFile(path);
    const before = dump(path);
    const { session, migration } = await open(path);
    expect(migration).toMatchObject({
      fromVersion: 10,
      toVersion: 11,
      applied: [{ version: 11, name: 'page_disciplines' }],
    });
    const expected = await snapshotFixture('schema-v10.snapshot.json');
    expect(normalized(await loaded(session))).toBe(normalized(expected));
    // Der abgelegte Stand 10 bleibt lesbar.
    const states = await session.listStates();
    expect(states.ok && states.value.map((s) => s.documentVersion)).toEqual([10]);
    const saved = await session.save();
    const backup = join(root, 'schema-v10.v10-backup.ecad');
    expect(saved.ok && saved.value.backupPath).toBe(backup);
    expect(await readFile(backup)).toEqual(original);
    await session.close();
    expect(inspectDb(path)).toMatchObject({ userVersion: 11, integrity: 'ok' });
    expect(dump(path)).toEqual(before);
    const again = await open(path);
    expect(again.migration).toBeNull();
    expect(normalized(await loaded(again.session))).toBe(normalized(expected));
  });

  it('Fixture schema-v11 (eingefroren): öffnet ohne Migration, je eine Seite der neuen Arten', async () => {
    const path = await copyFixture('schema-v11.ecad');
    const original = await readFile(path);
    const { session, migration } = await open(path);
    expect(migration).toBeNull();
    const snapshot = await loaded(session);
    expect(normalized(snapshot)).toBe(
      normalized(await snapshotFixture('schema-v11.snapshot.json')),
    );
    for (const kind of Kinds) expect(snapshot.pages.some((p) => p.kind === kind)).toBe(true);
    expect(createDocumentState(snapshot).ok).toBe(true);
    await session.close();
    expect(await readFile(path)).toEqual(original);
  });
});

/** Erzeugt die Fixtures neu (`ECAD_WRITE_FIXTURES=1`); nur vor dem ersten Veröffentlichen von Schema 11. */
describe.runIf(process.env['ECAD_WRITE_FIXTURES'] === '1')('Fixture schema-v11 schreiben', () => {
  it('schreibt schema-v11.ecad und die Snapshot-JSON', async () => {
    const path = await copyFixture('schema-v10.ecad');
    const { session } = await open(path);
    const r = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: disciplinePages(await loaded(session)),
    });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect((await session.save()).ok).toBe(true);
    const snapshot = await loaded(session);
    await session.close();
    await copyFile(path, join(fixtures, 'schema-v11.ecad'));
    await writeFile(
      join(fixtures, 'schema-v11.snapshot.json'),
      `${JSON.stringify({ ...snapshot, sessionId: '', revision: 0 }, null, 2)}\n`,
    );
  });
});
