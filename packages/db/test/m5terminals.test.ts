import { copyFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DefaultArticleSettings,
  DefaultCabinetSettings,
  DefaultPlcSettings,
  DefaultReportSettings,
  DefaultTerminalSettings,
  canonicalJson,
  type ChangeSet,
  type DocumentSnapshot,
  type EntityChange,
  type ProjectDocumentSession,
} from '@ecad/core';
import { buildGoldenTerminalCableDocument } from '@ecad/core/test-support';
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
const v5Fixture = join(fixtures, 'schema-v5.ecad');
const v6Fixture = join(fixtures, 'schema-v6.ecad');

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

const emptyArticleArrays = {
  articles: [],
  articleAssignments: [],
  reportTemplates: [],
  reportDefinitions: [],
} as const;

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

/** Alle Entitäten des Beispielprojekts als ein ChangeSet gegen ein leeres Projekt. */
function insertAll(base: DocumentSnapshot, target: DocumentSnapshot): ChangeSet {
  const changes: EntityChange[] = [];
  const kinds = [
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
    ['pageObject', 'pageObjects'],
  ] as const;
  for (const [kind, key] of kinds) {
    const existing = new Set((base[key] as readonly { id: string }[]).map((e) => e.id));
    for (const e of target[key] as readonly { id: string }[]) {
      if (!existing.has(e.id))
        changes.push({ kind, id: e.id, before: null, after: e } as EntityChange);
    }
  }
  // „Neu“ legt eine leere Seite an; sie gehört nicht zum Beispielprojekt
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
    changeSet: insertAll(base, buildGoldenTerminalCableDocument()),
  });
  if (!w.ok) throw new Error(JSON.stringify(w.error));
  const path = join(root, name);
  const saved = await session.saveAs(path);
  if (!saved.ok) throw new Error(JSON.stringify(saved.error));
  await session.close();
  return path;
}

describe('Schema v6 (M5, ADR 0031)', () => {
  it('Neu: 12 Layer inkl. cables, Standardeinstellungen, keine Typen/Leisten/Kabel', async () => {
    const r = await createProjectStore(storeOptions(root)).createNew({ name: 'Neu' });
    if (!r.ok) throw new Error('createNew');
    const snap = await loaded(r.value);
    expect(r.value.getSchemaVersion()).toBe(13);
    expect(snap.layers).toHaveLength(13);
    expect(snap.layers.find((l) => l.builtinKey === 'cables')).toMatchObject({
      id: '00000000-0000-4000-8000-000000000112',
      color: '#000000',
      lineWidth: 25,
      sortOrder: 11,
    });
    expect(snap.settings.terminals).toEqual(DefaultTerminalSettings);
    expect(snap.settings.reports).toEqual(DefaultReportSettings);
    for (const k of [
      'terminalTypes',
      'terminalStrips',
      'stripEntries',
      'terminalBridges',
      'cableTypes',
      'cables',
      'cableCores',
    ] as const) {
      expect(snap[k]).toEqual([]);
    }
    await r.value.close();
  });

  it('Fixture schema-v6 (eingefroren): öffnet ohne Migration, Snapshot-JSON stimmt mit dem Golden-Dokument', async () => {
    const path = join(root, 'v6.ecad');
    await copyFile(v6Fixture, path);
    const original = await readFile(path);
    const { session, migration } = await open(path);
    // Migration 7 ist additiv: nur leere Artikeltabellen und settings.articles kommen hinzu
    expect(migration).toMatchObject({ fromVersion: 6, toVersion: 13 });
    const expected = snapshotBeforeSchema8(
      await readFile(join(fixtures, 'schema-v6.snapshot.json'), 'utf8'),
    );
    const actual = await loaded(session);
    expect(actual.settings.articles).toEqual(DefaultArticleSettings);
    expect(
      normalized({
        ...actual,
        settings: expected.settings,
        articles: [],
        articleAssignments: [],
        reportTemplates: [],
        reportDefinitions: [],
      }),
    ).toBe(normalized({ ...expected, ...emptyArticleArrays }));
    expect(
      normalized({
        ...expected,
        ...emptyArticleArrays,
        settings: {
          ...expected.settings,
          articles: DefaultArticleSettings,
          plc: DefaultPlcSettings,
          cabinet: DefaultCabinetSettings,
        },
      }),
    ).toBe(normalized(buildGoldenTerminalCableDocument()));
    expect(inspectDb(v6Fixture).userVersion).toBe(6);
    await session.close();
    expect(await readFile(path)).toEqual(original);
  });

  it('Roundtrip Beispielprojekt: speichern, öffnen, kanonisch gleich; Spalten statt data', async () => {
    const path = await goldenFile('foerderband.ecad');
    const { session, migration } = await open(path);
    expect(migration).toBeNull();
    expect(normalized(await loaded(session))).toBe(normalized(buildGoldenTerminalCableDocument()));
    await session.close();

    const db = new DatabaseSync(path, { readOnly: true });
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    expect(count('SELECT COUNT(*) AS n FROM strip_entry')).toBe(30);
    expect(count('SELECT COUNT(*) AS n FROM cable_core')).toBe(12);
    expect(count('SELECT COUNT(*) AS n FROM page_object WHERE cable_core_id IS NOT NULL')).toBe(10);
    expect(
      count(
        "SELECT COUNT(*) AS n FROM page_object WHERE kind = 'cableDefinition' AND device_id IS NOT NULL",
      ),
    ).toBe(3);
    // Spaltenwerte stehen nicht zusätzlich in data
    expect(
      count(
        "SELECT COUNT(*) AS n FROM page_object WHERE json_extract(data, '$.cableCoreId') IS NOT NULL",
      ),
    ).toBe(0);
    expect(
      count(
        "SELECT COUNT(*) AS n FROM strip_entry WHERE json_extract(data, '$.terminalTypeId') IS NOT NULL",
      ),
    ).toBe(0);
    expect(
      count(
        "SELECT COUNT(*) AS n FROM strip_entry WHERE kind = 'terminal' AND terminal_type_id IS NULL",
      ),
    ).toBe(0);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    db.close();
  });

  it('Tausch zweier Klemmentypnamen und Kabel-Devices in einem ChangeSet (nicht verzögerbare Indizes)', async () => {
    const path = await goldenFile('swap.ecad');
    const { session } = await open(path);
    const snap = await loaded(session);
    const [a, b] = snap.terminalTypes;
    const [c1, c2] = snap.cables;
    if (a === undefined || b === undefined || c1 === undefined || c2 === undefined) {
      throw new Error('fixture');
    }
    const changes: EntityChange[] = [
      { kind: 'terminalType', id: a.id, before: a, after: { ...a, name: b.name } },
      { kind: 'terminalType', id: b.id, before: b, after: { ...b, name: a.name } },
      { kind: 'cable', id: c1.id, before: c1, after: { ...c1, deviceId: c2.deviceId } },
      { kind: 'cable', id: c2.id, before: c2, after: { ...c2, deviceId: c1.deviceId } },
    ];
    const w = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: { changes },
    });
    expect(w.ok).toBe(true);
    expect((await session.save()).ok).toBe(true);
    await session.close();
    const reopened = await open(path);
    const after = await loaded(reopened.session);
    expect(after.terminalTypes.find((t) => t.id === a.id)?.name).toBe(b.name);
    expect(after.cables.find((c) => c.id === c1.id)?.deviceId).toBe(c2.deviceId);
    await reopened.session.close();
  });

  it('Fixture schema-v5 -> v6 und v1 -> v6 in einem Lauf (Bericht)', async () => {
    const p5 = join(root, 'v5.ecad');
    await copyFile(v5Fixture, p5);
    const r5 = await open(p5);
    expect(r5.migration).toMatchObject({ fromVersion: 5, toVersion: 13 });
    expect((await loaded(r5.session)).layers).toHaveLength(13);
    await r5.session.close();
    const p1 = join(root, 'v1.ecad');
    await copyFile(v1Fixture, p1);
    const r1 = await open(p1);
    expect(r1.migration).toMatchObject({ fromVersion: 1, toVersion: 13 });
    expect(
      (r1.migration as unknown as { applied: { version: number }[] }).applied.map((m) => m.version),
    ).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    const s1 = await loaded(r1.session);
    expect(s1.settings.terminals).toEqual(DefaultTerminalSettings);
    await r1.session.close();
  });

  it('ladetolerant: fehlende/ungültige terminals- und reports-Felder → Standard, Warnung', async () => {
    const path = join(root, 'tolerant.ecad');
    await copyFile(v6Fixture, path);
    const db = new DatabaseSync(path);
    db.prepare(
      `UPDATE project_settings SET data = json_set(json_remove(data, '$.reports'), '$.terminals.labelMode', 'full', '$.terminals.entryNumbering', 'bogus', '$.terminals.futureOption', 1) WHERE id = 1`,
    ).run();
    db.close();
    const logs: LogEntry[] = [];
    const { session } = await open(path, logs);
    const snap = await loaded(session);
    expect(snap.settings.terminals).toEqual({ ...DefaultTerminalSettings, labelMode: 'full' });
    expect(snap.settings.reports).toEqual(DefaultReportSettings);
    const warnings = logs
      .filter((l) => l.level === 'warn' && l.message === 'project settings repaired on load')
      .map((l) => l.context?.['warning']);
    expect(warnings).toEqual(
      expect.arrayContaining([
        'settings.terminals.futureOption: unknownField',
        'settings.terminals.entryNumbering: invalid',
        'settings.reports: missing',
      ]),
    );
    await session.close();
  });

  it.each([
    [
      'Zuordnung auf unbekannten Eintrag',
      `UPDATE page_object SET data = json_set(data, '$.stripAssignments.c1.entryId', '00000000-0000-4000-8000-00000000dead') WHERE kind = 'symbol' AND json_extract(data, '$.stripAssignments.c1') IS NOT NULL`,
    ],
    [
      'Klemmenname doppelt in einer Leiste',
      `UPDATE strip_entry SET data = json_set(data, '$.name', 'X') WHERE kind = 'terminal'`,
    ],
    [
      'Ebenenzahl weicht vom Typ ab',
      `UPDATE strip_entry SET data = json_set(data, '$.levelCount', 3) WHERE kind = 'terminal'`,
    ],
    [
      'Ader an einem Nicht-Leitungsobjekt',
      `UPDATE page_object SET cable_core_id = (SELECT id FROM cable_core LIMIT 1) WHERE kind = 'junction' OR kind = 'potentialConnector'`,
    ],
    [
      'Ader gespeichert in data',
      `UPDATE page_object SET data = json_set(data, '$.cableCoreId', cable_core_id) WHERE cable_core_id IS NOT NULL`,
    ],
  ])('streng beim Laden: %s → FILE_CORRUPT', async (_name, sql) => {
    const path = join(root, 'bad.ecad');
    await copyFile(v6Fixture, path);
    const db = new DatabaseSync(path);
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(sql);
    db.close();
    const r = await createProjectStore(storeOptions(root)).open(path);
    const err = r.ok ? await r.value.session.loadDocument() : r;
    expect(!err.ok && err.error.code).toBe('FILE_CORRUPT');
    if (r.ok) await r.value.session.close();
  });
});
