import { copyFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DefaultArticleSettings,
  DefaultCabinetSettings,
  DefaultPlcSettings,
  canonicalJson,
  type ChangeSet,
  type DocumentSnapshot,
  type EntityChange,
  type ProjectDocumentSession,
  type ReportDefinition,
  type ReportTemplate,
} from '@ecad/core';
import { buildGoldenArticleDocument } from '@ecad/core/test-support';
import { createProjectStore } from '../src/index';
import {
  inspectDb,
  makeTempDir,
  memoryLogger,
  removeDir,
  storeOptions,
  type LogEntry,
  snapshotBeforeSchema8,
} from './helpers';

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const v1Fixture = join(fixtures, 'schema-v1.ecad');
const v6Fixture = join(fixtures, 'schema-v6.ecad');
const v7Fixture = join(fixtures, 'schema-v7.ecad');

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

function normalized(snapshot: DocumentSnapshot): string {
  return canonicalJson({ ...snapshot, sessionId: '', revision: 0 });
}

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
  return r.value;
}

const KindKeys = [
  ['structureNode', 'structureNodes'],
  ['page', 'pages'],
  ['projectSymbol', 'projectSymbols'],
  ['device', 'devices'],
  ['potential', 'potentials'],
  ['terminalType', 'terminalTypes'],
  ['terminalStrip', 'terminalStrips'],
  ['stripEntry', 'stripEntries'],
  ['terminalBridge', 'terminalBridges'],
  ['cableType', 'cableTypes'],
  ['cable', 'cables'],
  ['cableCore', 'cableCores'],
  ['article', 'articles'],
  ['articleAssignment', 'articleAssignments'],
  ['pageObject', 'pageObjects'],
] as const;

function insertAll(base: DocumentSnapshot, target: DocumentSnapshot): ChangeSet {
  const changes: EntityChange[] = [];
  for (const [kind, key] of KindKeys) {
    const existing = new Set((base[key] as readonly { id: string }[]).map((e) => e.id));
    for (const e of target[key] as readonly { id: string }[]) {
      if (!existing.has(e.id))
        changes.push({ kind, id: e.id, before: null, after: e } as EntityChange);
    }
  }
  const targetPages = new Set(target.pages.map((p) => p.id));
  for (const p of base.pages) {
    if (!targetPages.has(p.id)) changes.push({ kind: 'page', id: p.id, before: p, after: null });
  }
  return { changes };
}

async function goldenFile(name: string): Promise<string> {
  const r = await createProjectStore(storeOptions(root)).createNew({ name: 'Förderband' });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  const session = r.value;
  const base = await loaded(session);
  const w = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet: insertAll(base, buildGoldenArticleDocument()),
  });
  if (!w.ok) throw new Error(JSON.stringify(w.error));
  const path = join(root, name);
  const saved = await session.saveAs(path);
  if (!saved.ok) throw new Error(JSON.stringify(saved.error));
  await session.close();
  return path;
}

const reportTemplate: ReportTemplate = {
  id: '00000000-0000-4000-8000-00000000a001',
  name: 'Meine Stückliste',
  description: '',
  reportKind: 'billOfMaterials',
  columns: [
    { key: 'position', visible: true, width: null, header: '' },
    { key: 'orderNumber', visible: true, width: 3_000, header: 'Best.-Nr.' },
  ],
  sort: [{ column: 'orderNumber', direction: 'asc' }],
  groupBy: null,
  filters: [],
  sums: ['totalPrice'],
  newPagePerGroup: false,
  options: {},
  coverSheet: null,
};
const reportDefinition: ReportDefinition = {
  id: '00000000-0000-4000-8000-00000000a002',
  reportKind: 'billOfMaterials',
  section: 'back',
  sortIndex: 10,
  title: '',
  templateId: reportTemplate.id,
  filter: {},
  pageFormat: null,
  orientation: null,
  frameTemplateId: null,
  designationPrefix: '',
};

describe('Schema v7 (M6, ADR 0038)', () => {
  it('Neu: Schema 7, Standardeinstellung articles, keine Artikel und Berichtsdefinitionen', async () => {
    const r = await createProjectStore(storeOptions(root)).createNew({ name: 'Neu' });
    if (!r.ok) throw new Error('createNew');
    const snap = await loaded(r.value);
    expect(r.value.getSchemaVersion()).toBe(13);
    expect(snap.layers).toHaveLength(13);
    expect(snap.settings.articles).toEqual(DefaultArticleSettings);
    for (const k of [
      'articles',
      'articleAssignments',
      'reportTemplates',
      'reportDefinitions',
    ] as const) {
      expect(snap[k]).toEqual([]);
    }
    await r.value.close();
  });

  it('Fixture schema-v7 (eingefroren): nach Migration 8 Snapshot-JSON stimmt mit dem Golden-Dokument', async () => {
    const path = join(root, 'v7.ecad');
    await copyFile(v7Fixture, path);
    const original = await readFile(path);
    const { session, migration } = await open(path);
    expect(migration).toMatchObject({ fromVersion: 7, toVersion: 13 });
    const expected = snapshotBeforeSchema8(
      await readFile(join(fixtures, 'schema-v7.snapshot.json'), 'utf8'),
    );
    const actual = await loaded(session);
    expect(normalized(actual)).toBe(normalized(expected));
    expect(normalized(expected)).toBe(normalized(buildGoldenArticleDocument()));
    expect(actual.articles).toHaveLength(31);
    expect(inspectDb(v7Fixture).userVersion).toBe(7);
    await session.close();
    expect(await readFile(path)).toEqual(original);
  });

  it('v6 -> v7: Bericht, Objekte kanonisch gleich, leere Artikeltabellen, Backup beim Speichern', async () => {
    const path = join(root, 'v6.ecad');
    await copyFile(v6Fixture, path);
    const original = await readFile(path);
    const { session, migration } = await open(path);
    expect(migration).toMatchObject({
      fromVersion: 6,
      toVersion: 13,
      applied: [
        { version: 7, name: 'articles_and_report_pages' },
        { version: 8, name: 'plc_and_bus' },
        { version: 9, name: 'cabinet_layout' },
        { version: 10, name: 'quality_and_collaboration' },
        { version: 11, name: 'page_disciplines' },
        { version: 12, name: 'article_functions' },
        { version: 13, name: 'images' },
      ],
    });
    const before = snapshotBeforeSchema8(
      await readFile(join(fixtures, 'schema-v6.snapshot.json'), 'utf8'),
    );
    const after = await loaded(session);
    expect(after.settings).toEqual({
      ...before.settings,
      articles: DefaultArticleSettings,
      plc: DefaultPlcSettings,
      cabinet: DefaultCabinetSettings,
    });
    expect(after.articles).toEqual([]);
    expect(
      canonicalJson({
        ...after,
        settings: before.settings,
        articles: undefined,
        articleAssignments: undefined,
        reportTemplates: undefined,
        reportDefinitions: undefined,
        sessionId: '',
        revision: 0,
      }),
    ).toBe(
      canonicalJson({
        ...before,
        articles: undefined,
        articleAssignments: undefined,
        reportTemplates: undefined,
        reportDefinitions: undefined,
        sessionId: '',
        revision: 0,
      }),
    );
    const saved = await session.save();
    expect(saved.ok && saved.value.backupPath).toBe(join(root, 'v6.v6-backup.ecad'));
    expect(await readFile(join(root, 'v6.v6-backup.ecad'))).toEqual(original);
    expect(inspectDb(path).userVersion).toBe(13);
    await session.close();
  });

  it('v1 -> v7 in einem Lauf', async () => {
    const path = join(root, 'v1.ecad');
    await copyFile(v1Fixture, path);
    const { session, migration } = await open(path);
    expect(migration).toMatchObject({ fromVersion: 1, toVersion: 13 });
    expect(
      (migration as unknown as { applied: { version: number }[] }).applied.map((m) => m.version),
    ).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    const snap = await loaded(session);
    expect(snap.settings.articles).toEqual(DefaultArticleSettings);
    expect(snap.articles).toEqual([]);
    await session.close();
  });

  it('Roundtrip Förderband mit Artikeln: speichern, öffnen, kanonisch gleich; Spalten statt data', async () => {
    const path = await goldenFile('foerderband.ecad');
    const { session, migration } = await open(path);
    expect(migration).toBeNull();
    expect(normalized(await loaded(session))).toBe(normalized(buildGoldenArticleDocument()));
    await session.close();

    const db = new DatabaseSync(path, { readOnly: true });
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    expect(count('SELECT COUNT(*) AS n FROM article')).toBe(31);
    expect(count('SELECT COUNT(*) AS n FROM article_assignment')).toBe(38);
    expect(
      count(
        "SELECT COUNT(*) AS n FROM article_assignment WHERE json_extract(data, '$.articleId') IS NOT NULL OR json_extract(data, '$.owner') IS NOT NULL OR json_extract(data, '$.sortIndex') IS NOT NULL",
      ),
    ).toBe(0);
    expect(
      count(
        "SELECT COUNT(*) AS n FROM article WHERE json_extract(data, '$.manufacturer') IS NOT NULL OR json_extract(data, '$.orderNumber') IS NOT NULL",
      ),
    ).toBe(0);
    expect(
      count(
        "SELECT COUNT(*) AS n FROM article_assignment WHERE owner_kind = 'terminalType' AND terminal_type_id IS NULL",
      ),
    ).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM article_assignment WHERE owner_kind = 'device'")).toBe(
      17,
    );
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    db.close();
  });

  it('Berichtsvorlagen und -definitionen: speichern und wieder laden', async () => {
    const r = await createProjectStore(storeOptions(root)).createNew({ name: 'Berichte' });
    if (!r.ok) throw new Error('createNew');
    const session = r.value;
    const w = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: {
        changes: [
          { kind: 'reportTemplate', id: reportTemplate.id, before: null, after: reportTemplate },
          {
            kind: 'reportDefinition',
            id: reportDefinition.id,
            before: null,
            after: reportDefinition,
          },
        ],
      },
    });
    expect(w.ok).toBe(true);
    const path = join(root, 'berichte.ecad');
    const saved = await session.saveAs(path);
    expect(saved.ok).toBe(true);
    await session.close();
    const reopened = await open(path);
    const snap = await loaded(reopened.session);
    expect(snap.reportTemplates).toEqual([reportTemplate]);
    expect(snap.reportDefinitions).toEqual([reportDefinition]);
    await reopened.session.close();
  });

  it('Artikelschlüssel tauschen in einem ChangeSet (eindeutiger Index)', async () => {
    const path = await goldenFile('swap.ecad');
    const { session } = await open(path);
    const snap = await loaded(session);
    const [a, b] = snap.articles;
    if (a === undefined || b === undefined) throw new Error('articles');
    const w = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: {
        changes: [
          {
            kind: 'article',
            id: a.id,
            before: a,
            after: { ...a, orderNumber: b.orderNumber, manufacturer: b.manufacturer },
          },
          {
            kind: 'article',
            id: b.id,
            before: b,
            after: { ...b, orderNumber: a.orderNumber, manufacturer: a.manufacturer },
          },
        ],
      },
    });
    expect(w.ok).toBe(true);
    await session.save();
    await session.close();
    const again = await open(path);
    const after = await loaded(again.session);
    expect(after.articles.find((x) => x.id === a.id)?.orderNumber).toBe(b.orderNumber);
    expect(after.articles.find((x) => x.id === b.id)?.orderNumber).toBe(a.orderNumber);
    await again.session.close();
  });

  it('ladetolerant: fehlende/ungültige articles-Einstellung → Standard, Warnung', async () => {
    const path = join(root, 'tolerant.ecad');
    await copyFile(v7Fixture, path);
    const db = new DatabaseSync(path);
    db.prepare(
      "UPDATE project_settings SET data = json_set(data, '$.articles.activeVariant', 'ü ber', '$.articles.future', 1) WHERE id = 1",
    ).run();
    db.close();
    const logs: LogEntry[] = [];
    const { session } = await open(path, logs);
    expect((await loaded(session)).settings.articles).toEqual(DefaultArticleSettings);
    const warnings = logs
      .filter((l) => l.level === 'warn' && l.message === 'project settings repaired on load')
      .map((l) => l.context?.['warning']);
    expect(warnings).toEqual(
      expect.arrayContaining([
        'settings.articles.future: unknownField',
        'settings.articles.activeVariant: invalid',
      ]),
    );
    await session.close();

    const path2 = join(root, 'missing.ecad');
    await copyFile(v7Fixture, path2);
    const db2 = new DatabaseSync(path2);
    db2
      .prepare("UPDATE project_settings SET data = json_remove(data, '$.articles') WHERE id = 1")
      .run();
    db2.close();
    const logs2: LogEntry[] = [];
    const second = await open(path2, logs2);
    expect((await loaded(second.session)).settings.articles).toEqual(DefaultArticleSettings);
    expect(
      logs2.map((l) => l.context?.['warning']).filter((w) => w === 'settings.articles: missing'),
    ).toHaveLength(1);
    await second.session.close();
  });

  it('ladetolerant: unbekannte Spaltenschlüssel einer Berichtsvorlage entfallen mit Warnung', async () => {
    const path = join(root, 'template.ecad');
    await copyFile(v7Fixture, path);
    const db = new DatabaseSync(path);
    const { id, name, reportKind, ...data } = reportTemplate;
    data.columns = [...data.columns, { key: 'zukunft', visible: true, width: null, header: '' }];
    db.prepare('INSERT INTO report_template VALUES (?, ?, ?, ?)').run(
      id,
      name,
      reportKind,
      JSON.stringify(data),
    );
    db.close();
    const logs: LogEntry[] = [];
    const { session } = await open(path, logs);
    const snap = await loaded(session);
    expect(snap.reportTemplates.map((t) => t.columns.map((c) => c.key))).toEqual([
      ['position', 'orderNumber'],
    ]);
    expect(JSON.stringify(logs)).toContain('unknownColumn');
    await session.close();
  });

  it.each([
    [
      'Zuordnung auf unbekannten Artikel',
      "UPDATE article_assignment SET article_id = '00000000-0000-4000-8000-00000000dead' WHERE rowid = 1",
    ],
    [
      'zwei Besitzerspalten gesetzt',
      "UPDATE article_assignment SET terminal_type_id = (SELECT id FROM terminal_type LIMIT 1) WHERE owner_kind = 'device' AND rowid = (SELECT MIN(rowid) FROM article_assignment WHERE owner_kind = 'device')",
    ],
    [
      'Besitzerart passt nicht zur Spalte',
      "UPDATE article_assignment SET owner_kind = 'cableType' WHERE owner_kind = 'device' AND rowid = (SELECT MIN(rowid) FROM article_assignment WHERE owner_kind = 'device')",
    ],
    [
      'Besitzer in data wiederholt',
      "UPDATE article_assignment SET data = json_set(data, '$.articleId', article_id) WHERE rowid = 1",
    ],
    [
      'Endplatte an einem Gerät',
      "UPDATE article_assignment SET data = json_set(data, '$.purpose', 'endPlate') WHERE owner_kind = 'device'",
    ],
    [
      'Artikel nicht normalisiert',
      "UPDATE article SET manufacturer = ' ' || manufacturer WHERE rowid = 1",
    ],
    [
      'Definition mit unbekannter Vorlage',
      `INSERT INTO report_definition VALUES ('00000000-0000-4000-8000-00000000b001', 'billOfMaterials', 'back', 1, '00000000-0000-4000-8000-00000000dead', NULL, '${JSON.stringify(
        {
          title: '',
          filter: {},
          pageFormat: null,
          orientation: null,
          designationPrefix: '',
        },
      )}')`,
    ],
  ])('streng beim Laden: %s → FILE_CORRUPT', async (_name, sql) => {
    const path = join(root, 'bad.ecad');
    await copyFile(v7Fixture, path);
    // Erst auf den aktuellen Stand bringen, sonst scheitert schon die Migration an den Verweisen
    const current = await open(path);
    const migrated = await current.session.save();
    expect(migrated.ok).toBe(true);
    await current.session.close();
    const db = new DatabaseSync(path);
    db.exec('PRAGMA foreign_keys = OFF; PRAGMA ignore_check_constraints = ON');
    db.exec(sql);
    db.close();
    const r = await createProjectStore(storeOptions(root)).open(path);
    const err = r.ok ? await r.value.session.loadDocument() : r;
    expect(!err.ok && err.error.code).toBe('FILE_CORRUPT');
    if (r.ok) await r.value.session.close();
  });

  it('doppelter Artikelschlüssel in der Datei → FILE_CORRUPT', async () => {
    const path = join(root, 'dup.ecad');
    await copyFile(v7Fixture, path);
    const db = new DatabaseSync(path);
    db.exec('DROP INDEX article_by_key');
    db.exec(
      "INSERT INTO article SELECT '00000000-0000-4000-8000-00000000b002', manufacturer, order_number, data FROM article LIMIT 1",
    );
    db.close();
    const r = await createProjectStore(storeOptions(root)).open(path);
    const err = r.ok ? await r.value.session.loadDocument() : r;
    expect(!err.ok && err.error.code).toBe('FILE_CORRUPT');
    if (r.ok) await r.value.session.close();
  });
});
