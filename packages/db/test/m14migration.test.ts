/** M14 T1 Abnahme 1 und 7: Migration 12 `article_functions` (ADR 0090), Funktionen in der Projektdatei. */
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  canonicalJson,
  createDocumentState,
  invertChangeSet,
  type ChangeSet,
  type DocumentSnapshot,
  type EcadResult,
  type ProjectDocumentSession,
} from '@ecad/core';
import { buildArticleFunctionChanges, sampleFunctions } from '@ecad/core/test-support';
import { createProjectStore } from '../src/index';
import { inspectDb, makeTempDir, removeDir, snapshotBeforeSchema12, storeOptions } from './helpers';

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');

let root: string;
const openSessions: ProjectDocumentSession[] = [];
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  for (const s of openSessions.splice(0)) await s.close();
  await removeDir(root);
});

function must<T>(r: EcadResult<T>): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}
const normalized = (s: DocumentSnapshot): string =>
  canonicalJson({ ...s, sessionId: '', revision: 0 });

async function open(path: string) {
  const opened = must(await createProjectStore(storeOptions(root)).open(path));
  openSessions.push(opened.session);
  return opened;
}
const loaded = async (s: ProjectDocumentSession): Promise<DocumentSnapshot> =>
  must(await s.loadDocument());

async function apply(session: ProjectDocumentSession, changeSet: ChangeSet): Promise<void> {
  must(
    await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet,
    }),
  );
}

async function copyFixture(name: string): Promise<string> {
  const path = join(root, 'p.ecad');
  await copyFile(join(fixtures, name), path);
  return path;
}

const snapshotFixture = async (name: string): Promise<DocumentSnapshot> =>
  JSON.parse(await readFile(join(fixtures, name), 'utf8')) as DocumentSnapshot;

/** Alle Zeilen der genannten Tabelle; `null`, wenn es sie in diesem Stand nicht gibt. */
function rows(path: string, table: string): unknown[] | null {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const known = db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?")
      .get(table);
    if (known === undefined) return null;
    return db.prepare(`SELECT * FROM "${table}" ORDER BY 1`).all();
  } finally {
    db.close();
  }
}

describe('Migration 12 article_functions', () => {
  it.each(Array.from({ length: 11 }, (_, i) => i + 1))(
    'v%i -> 12: Sicherungskopie bytegleich, Artikel und Objekte unverändert',
    async (version) => {
      const path = await copyFixture(`schema-v${String(version)}.ecad`);
      const original = await readFile(path);
      const before = new Map(
        ['article', 'article_assignment', 'page_object', 'terminal_type', 'project_symbol'].map(
          (t) => [t, rows(path, t)],
        ),
      );
      const { session, migration } = await open(path);
      expect(migration).toMatchObject({ fromVersion: version, toVersion: 12 });
      expect(migration?.applied.at(-1)).toEqual({ version: 12, name: 'article_functions' });
      const first = await loaded(session);
      expect(first.settings.crossReferences.contactMirrorFreeContacts).toBe(false);
      for (const a of first.articles) expect('functions' in a).toBe(false);
      expect(await readFile(path)).toEqual(original);
      const saved = must(await session.save());
      expect(await readFile(saved.backupPath ?? '')).toEqual(original);
      await session.close();
      expect(inspectDb(path)).toMatchObject({ userVersion: 12, integrity: 'ok' });
      for (const [table, old] of before) {
        // Ältere Migrationen ergänzen nur Spalten; jede alte Zeile bleibt mit allen Werten stehen.
        if (old !== null) expect(rows(path, table), table).toMatchObject(old);
      }
      const again = await open(path);
      expect(again.migration).toBeNull();
      expect(normalized(await loaded(again.session))).toBe(normalized(first));
    },
  );

  it('v11: genau eine Einstellung kommt dazu', async () => {
    const { session } = await open(await copyFixture('schema-v11.ecad'));
    const old = await snapshotFixture('schema-v11.snapshot.json');
    expect(old.articles.length).toBeGreaterThan(0);
    expect('contactMirrorFreeContacts' in old.settings.crossReferences).toBe(false);
    expect(normalized(await loaded(session))).toBe(normalized(snapshotBeforeSchema12(old)));
  });

  it('fehlt die Einstellungsgruppe, öffnet die Datei mit den Vorgaben', async () => {
    const path = await copyFixture('schema-v11.ecad');
    const db = new DatabaseSync(path);
    db.exec("UPDATE project_settings SET data = json_remove(data, '$.crossReferences')");
    db.close();
    const { session } = await open(path);
    expect((await loaded(session)).settings.crossReferences).toMatchObject({
      contactMirror: 'table',
      contactMirrorFreeContacts: false,
    });
  });

  it('neuerer Stand: klare Meldung, Datei unverändert', async () => {
    const path = await copyFixture('schema-v11.ecad');
    const db = new DatabaseSync(path);
    db.exec('PRAGMA user_version = 13');
    db.close();
    const bytes = await readFile(path);
    const r = await createProjectStore(storeOptions(root)).open(path);
    expect(!r.ok && r.error).toMatchObject({
      code: 'SCHEMA_TOO_NEW',
      params: { fileVersion: 13, appVersion: 12 },
    });
    expect(await readFile(path)).toEqual(bytes);
  });
});

describe('Projektdatei Stand 12', () => {
  it('Funktionen speichern, öffnen, Undo: fehlend, leer und gefüllt bleiben unterscheidbar', async () => {
    const path = await copyFixture('schema-v11.ecad');
    const { session } = await open(path);
    const start = await loaded(session);
    const changes = buildArticleFunctionChanges(must(createDocumentState(start)));
    await apply(session, changes);
    const edited = await loaded(session);
    must(await session.save());
    await session.close();
    const again = await open(path);
    const reopened = await loaded(again.session);
    expect(normalized(reopened)).toBe(normalized(edited));
    const forms = reopened.articles.map((a) =>
      !('functions' in a) ? 'fehlt' : a.functions?.length === 0 ? 'leer' : 'gefüllt',
    );
    expect(new Set(forms)).toEqual(new Set(['fehlt', 'leer', 'gefüllt']));
    expect(reopened.articles.find((a) => (a.functions?.length ?? 0) > 0)?.functions).toEqual(
      sampleFunctions,
    );
    expect(reopened.terminalTypes.some((t) => t.levelFunctions !== undefined)).toBe(true);
    await apply(again.session, invertChangeSet(changes));
    expect(normalized(await loaded(again.session))).toBe(normalized(start));
  });

  it('undefined als Schlüssel wird nicht gespeichert', async () => {
    const path = await copyFixture('schema-v11.ecad');
    const { session } = await open(path);
    const [before] = (await loaded(session)).articles;
    if (before === undefined) throw new Error('fixture');
    const after = { ...before, description: 'neu', functions: undefined };
    await apply(session, { changes: [{ kind: 'article', id: before.id, before, after }] });
    must(await session.save());
    await session.close();
    const row = rows(path, 'article')?.find((r) => (r as { id: string }).id === before.id);
    expect((row as { data: string }).data).toContain('"description":"neu"');
    expect((row as { data: string }).data).not.toContain('functions');
  });

  it('Fixture schema-v12 (eingefroren): öffnet ohne Migration, Inhalt wie die Snapshot-JSON', async () => {
    const path = await copyFixture('schema-v12.ecad');
    const original = await readFile(path);
    const { session, migration } = await open(path);
    expect(migration).toBeNull();
    const expected = await snapshotFixture('schema-v12.snapshot.json');
    expect(normalized(await loaded(session))).toBe(normalized(expected));
    expect(expected.articles.some((a) => a.functions?.length === 0)).toBe(true);
    expect(expected.articles.some((a) => (a.functions?.length ?? 0) > 0)).toBe(true);
    expect(expected.articles.some((a) => a.functions === undefined)).toBe(true);
    expect(expected.terminalTypes.some((t) => t.levelFunctions !== undefined)).toBe(true);
    expect(expected.projectSymbols.some((s) => s.definition.pathContactKinds !== undefined)).toBe(
      true,
    );
    await session.close();
    expect(await readFile(path)).toEqual(original);
  });
});

/** Erzeugt die Fixture (`ECAD_WRITE_FIXTURES=1`); nur vor dem ersten Veröffentlichen von Schema 12. */
describe.runIf(process.env['ECAD_WRITE_FIXTURES'] === '1')('Fixture schema-v12 schreiben', () => {
  it('schreibt schema-v12.ecad und die Snapshot-JSON', async () => {
    const path = await copyFixture('schema-v11.ecad');
    const { session } = await open(path);
    await apply(
      session,
      buildArticleFunctionChanges(must(createDocumentState(await loaded(session)))),
    );
    must(await session.save());
    const snapshot = await loaded(session);
    await session.close();
    await copyFile(path, join(fixtures, 'schema-v12.ecad'));
    await writeFile(
      join(fixtures, 'schema-v12.snapshot.json'),
      `${JSON.stringify({ ...snapshot, sessionId: '', revision: 0 }, null, 2)}\n`,
    );
  });
});
