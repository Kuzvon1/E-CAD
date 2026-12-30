import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DefaultProjectSettings,
  canonicalJson,
  createDocumentState,
  invertChangeSet,
  type ChangeSet,
  type DocumentSnapshot,
  type EntityChange,
  type ProjectDocumentSession,
} from '@ecad/core';
import {
  buildQualityChangeSet,
  createRng,
  createSequentialIdGenerator,
} from '@ecad/core/test-support';
import { createProjectStore } from '../src/index';
import {
  inspectDb,
  makeTempDir,
  memoryLogger,
  removeDir,
  snapshotBeforeSchema10,
  snapshotBeforeSchema12,
  storeOptions,
  type LogEntry,
} from './helpers';

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const QualityKeys = ['customRules', 'ruleExceptions', 'revisions', 'translations'] as const;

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

async function open(path: string, logs?: LogEntry[]) {
  const r = await createProjectStore(
    storeOptions(root, logs === undefined ? {} : { logger: memoryLogger(logs) }),
  ).open(path);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  openSessions.push(r.value.session);
  return r.value;
}

async function create(): Promise<ProjectDocumentSession> {
  const r = await createProjectStore(storeOptions(root)).createNew({ name: 'Förderband' });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  openSessions.push(r.value);
  return r.value;
}

async function apply(session: ProjectDocumentSession, changeSet: ChangeSet) {
  return session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet,
  });
}

async function mustApply(session: ProjectDocumentSession, changeSet: ChangeSet): Promise<void> {
  const r = await apply(session, changeSet);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
}

async function qualityChanges(session: ProjectDocumentSession): Promise<ChangeSet> {
  const state = createDocumentState(await loaded(session));
  if (!state.ok) throw new Error(JSON.stringify(state.error));
  return buildQualityChangeSet(state.value, createRng(10), createSequentialIdGenerator('db-m10'));
}

async function copyFixture(name: string, target = name): Promise<string> {
  const path = join(root, target);
  await copyFile(join(fixtures, name), path);
  return path;
}

/** Alle Zeilen aller Tabellen, je Tabelle sortiert. */
function dump(path: string): Map<string, Record<string, unknown>[]> {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
      .all()
      .map((r) => String(r['name']));
    return new Map(
      tables.map((t) => [
        t,
        db
          .prepare(`SELECT * FROM ${t}`)
          .all()
          .map((r) => ({ ...r }))
          .sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
      ]),
    );
  } finally {
    db.close();
  }
}

describe('Schema v10 (M10, ADR 0064)', () => {
  it('Neu: aktueller Stand, Standardeinstellungen, keine Entitäten aus M10', async () => {
    const session = await create();
    expect(session.getSchemaVersion()).toBe(13);
    const snap = await loaded(session);
    expect(snap.settings).toEqual(DefaultProjectSettings);
    for (const k of QualityKeys) expect(snap[k]).toEqual([]);
  });

  it('Fixture schema-v10 (eingefroren): nach der Migration entspricht der Snapshot-JSON', async () => {
    const path = await copyFixture('schema-v10.ecad');
    const original = await readFile(path);
    const { session, migration } = await open(path);
    expect(migration).toMatchObject({ fromVersion: 10, toVersion: 13 });
    const expected = snapshotBeforeSchema12(
      JSON.parse(
        await readFile(join(fixtures, 'schema-v10.snapshot.json'), 'utf8'),
      ) as DocumentSnapshot,
    );
    expect(normalized(await loaded(session))).toBe(normalized(expected));
    for (const k of QualityKeys) expect(expected[k].length).toBeGreaterThan(0);
    await session.close();
    expect(await readFile(path)).toEqual(original);
  });

  it('v9 -> v10 ist rein additiv: jede alte Zeile und Spalte bleibt, nur drei Einstellungsgruppen neu', async () => {
    const path = await copyFixture('schema-v9.ecad');
    const before = dump(path);
    const { session, migration } = await open(path);
    expect(migration).toMatchObject({
      fromVersion: 9,
      toVersion: 13,
      applied: [
        { version: 10, name: 'quality_and_collaboration' },
        { version: 11 },
        { version: 12 },
        { version: 13 },
      ],
    });
    const saved = await session.save();
    if (!saved.ok) throw new Error(JSON.stringify(saved.error));
    await session.close();
    const after = dump(path);
    for (const [table, rows] of before) {
      if (table === 'schema_migrations' || table === 'file_meta' || table === 'project') continue;
      if (table === 'project_settings') {
        const old = JSON.parse(String(rows[0]?.['data'])) as object;
        const next = JSON.parse(String(after.get(table)?.[0]?.['data'])) as Record<string, unknown>;
        expect(next).toMatchObject(old);
        expect(
          Object.keys(next)
            .filter((k) => !(k in old))
            .sort(),
        ).toEqual(['languages', 'revisions', 'ruleCheck']);
        continue;
      }
      expect(after.get(table), table).toEqual(rows);
    }
    expect(after.get('project')?.[0]?.['project_id']).toBe(
      before.get('project')?.[0]?.['project_id'],
    );
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9])(
    'v%i -> aktuell: öffnet, Backup beim Speichern, erneutes Öffnen liefert dasselbe',
    async (version) => {
      const path = await copyFixture(`schema-v${String(version)}.ecad`, 'alt.ecad');
      const original = await readFile(path);
      const { session, migration } = await open(path);
      expect(migration).toMatchObject({ fromVersion: version, toVersion: 13 });
      const first = await loaded(session);
      for (const k of QualityKeys) expect(first[k]).toEqual([]);
      expect(await readFile(path)).toEqual(original);
      const saved = await session.save();
      const backup = join(root, `alt.v${String(version)}-backup.ecad`);
      expect(saved.ok && saved.value.backupPath).toBe(backup);
      expect(await readFile(backup)).toEqual(original);
      await session.close();
      expect(inspectDb(path)).toMatchObject({ userVersion: 13, integrity: 'ok' });
      const again = await open(path);
      expect(again.migration).toBeNull();
      expect(normalized(await loaded(again.session))).toBe(normalized(first));
    },
  );

  it('alle neuen Arten: speichern, öffnen, Undo stellt den Ausgang her, Redo wieder', async () => {
    const session = await create();
    const start = normalized(await loaded(session));
    const changes = await qualityChanges(session);
    await mustApply(session, changes);
    const full = normalized(await loaded(session));
    const path = join(root, 'voll.ecad');
    expect((await session.saveAs(path)).ok).toBe(true);
    await session.close();
    const reopened = (await open(path)).session;
    expect(normalized(await loaded(reopened))).toBe(full);
    await mustApply(reopened, invertChangeSet(changes));
    expect(normalized(await loaded(reopened))).toBe(start);
    await mustApply(reopened, changes);
    expect(normalized(await loaded(reopened))).toBe(full);
  });

  it('createFromTemplate übernimmt weder Revisionen noch Stände', async () => {
    const path = await copyFixture('schema-v10.ecad');
    const original = await readFile(path);
    const r = await createProjectStore(storeOptions(root)).createFromTemplate(path, {
      name: 'Aus Vorlage',
    });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    openSessions.push(r.value);
    const snap = await loaded(r.value);
    expect(snap.revisions).toEqual([]);
    expect(snap.customRules.length).toBeGreaterThan(0);
    expect(snap.translations.length).toBeGreaterThan(0);
    const target = join(root, 'neu.ecad');
    expect((await r.value.saveAs(target)).ok).toBe(true);
    expect(dump(target).get('revision_state')).toEqual([]);
    expect(await readFile(path)).toEqual(original);
  });

  it('Einstellungen werden je Feld ladetolerant gelesen', async () => {
    const path = await copyFixture('schema-v10.ecad');
    const db = new DatabaseSync(path);
    db.exec(
      `UPDATE project_settings SET data = json_set(data,
         '$.ruleCheck.rules', json('{"future.rule":{"enabled":false},"connection.open":{"enabled":"x","severity":"info"}}'),
         '$.ruleCheck.minTextHeight', -1,
         '$.languages.targets', json('["de","en","xx_1"]'),
         '$.revisions', json('null'))`,
    );
    db.close();
    const logs: LogEntry[] = [];
    const { session } = await open(path, logs);
    const { settings } = await loaded(session);
    expect(settings.ruleCheck).toEqual({
      rules: { 'connection.open': { severity: 'info' } },
      minTextHeight: 250,
    });
    expect(settings.languages).toEqual({ source: 'de', targets: ['en'] });
    expect(settings.revisions).toEqual(DefaultProjectSettings.revisions);
    expect(logs.filter((l) => l.level === 'warn').length).toBeGreaterThan(4);
  });

  it.each([
    [
      'rule without conditions',
      "UPDATE custom_rule SET data = json_set(data, '$.conditions', json('[]'))",
    ],
    ['released revision without checksum', 'UPDATE revision SET state_checksum = NULL'],
    [
      'two open revisions',
      "UPDATE revision SET state_checksum = NULL, data = json_set(data, '$.status', 'open')",
    ],
    [
      'translation text is a number',
      "UPDATE translation SET data = json_set(data, '$.texts.en', 1)",
    ],
    [
      'column value repeated in data',
      "UPDATE rule_exception SET data = json_set(data, '$.key', 'x')",
    ],
    ['table dropped', 'DROP TABLE translation'],
  ])('beschädigt (%s): abgelehnt, Datei unverändert', async (_name, sql) => {
    const path = await copyFixture('schema-v10.ecad', 'kaputt.ecad');
    const db = new DatabaseSync(path);
    db.exec(sql);
    db.close();
    const damaged = await readFile(path);
    const opened = await createProjectStore(storeOptions(root)).open(path);
    if (opened.ok) {
      openSessions.push(opened.value.session);
      expect((await opened.value.session.loadDocument()).ok).toBe(false);
    }
    expect(await readFile(path)).toEqual(damaged);
  });

  it('Tausch eindeutiger Werte in einem ChangeSet, auch zweier Projektsymbole (UNIQUE_COLUMNS)', async () => {
    const path = await copyFixture('schema-v10.ecad');
    const { session } = await open(path);
    const snap = await loaded(session);
    const changes: EntityChange[] = [];
    const swap = <T extends { id: string }>(
      kind: EntityChange['kind'],
      list: readonly T[],
      exchange: (a: T, b: T) => T,
    ): void => {
      const [a, b] = list;
      if (a === undefined || b === undefined) throw new Error(`fixture needs two of ${kind}`);
      changes.push(
        { kind, id: a.id, before: a, after: exchange(a, b) } as unknown as EntityChange,
        { kind, id: b.id, before: b, after: exchange(b, a) } as unknown as EntityChange,
      );
    };
    swap('projectSymbol', snap.projectSymbols, (a, b) => ({
      ...a,
      libraryId: b.libraryId,
      definition: { ...a.definition, key: b.definition.key },
    }));
    swap('translation', snap.translations, (a, b) => ({ ...a, scope: b.scope, source: b.source }));
    const released = snap.revisions.find((r) => r.status === 'released');
    const open_ = snap.revisions.find((r) => r.status !== 'released');
    if (released === undefined || open_ === undefined) throw new Error('fixture');
    changes.push({
      kind: 'revision',
      id: open_.id,
      before: open_,
      after: { ...open_, label: 'C' },
    });
    await mustApply(session, { changes });
    const after = await loaded(session);
    expect((await session.saveAs(join(root, 'tausch.ecad'))).ok).toBe(true);
    const again = await open(join(root, 'tausch.ecad'));
    expect(normalized(await loaded(again.session))).toBe(normalized(after));
  });

  it('freigegebene Revision ist unveränderlich', async () => {
    const path = await copyFixture('schema-v10.ecad');
    const { session } = await open(path);
    const released = (await loaded(session)).revisions.find((r) => r.status === 'released');
    if (released === undefined) throw new Error('fixture');
    const r = await apply(session, {
      changes: [
        {
          kind: 'revision',
          id: released.id,
          before: released,
          after: { ...released, description: 'anders' },
        },
      ],
    });
    expect(!r.ok && r.error.params?.['reason']).toBe('revisionImmutable');
  });
});

/** Erzeugt die Fixtures neu (`ECAD_WRITE_FIXTURES=1`); nur vor dem ersten Veröffentlichen von Schema 10. */
describe.runIf(process.env['ECAD_WRITE_FIXTURES'] === '1')('Fixture schema-v10 schreiben', () => {
  it('schreibt schema-v10.ecad und die Snapshot-JSON', async () => {
    const path = await copyFixture('schema-v9.ecad');
    const { session } = await open(path);
    await mustApply(session, await qualityChanges(session));
    expect((await session.save()).ok).toBe(true);
    const snapshot = await loaded(session);
    await session.close();
    const db = new DatabaseSync(path);
    const checksum = snapshot.revisions.find((r) => r.stateChecksum !== null)?.stateChecksum;
    db.prepare(
      'INSERT INTO revision_state (checksum, document_version, created_at, data) VALUES (?, 10, ?, ?)',
    ).run(String(checksum), '2026-12-02T10:00:00.000Z', new Uint8Array([1, 2, 3]));
    db.close();
    await copyFile(path, join(fixtures, 'schema-v10.ecad'));
    await writeFile(
      join(fixtures, 'schema-v10.snapshot.json'),
      `${JSON.stringify({ ...snapshot, sessionId: '', revision: 0 }, null, 2)}\n`,
    );
  });
});

describe('Hilfsfunktion', () => {
  it('snapshotBeforeSchema10 entspricht dem migrierten Stand v9', async () => {
    const { session } = await open(await copyFixture('schema-v9.ecad'));
    const old = JSON.parse(
      await readFile(join(fixtures, 'schema-v9.snapshot.json'), 'utf8'),
    ) as DocumentSnapshot;
    expect(normalized(await loaded(session))).toBe(normalized(snapshotBeforeSchema10(old)));
  });
});
