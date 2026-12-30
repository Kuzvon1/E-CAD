import { copyFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  DefaultCabinetSettings,
  canonicalJson,
  invertChangeSet,
  type ChangeSet,
  type DocumentSnapshot,
  type EntityChange,
  type ProjectDocumentSession,
} from '@ecad/core';
import { buildGoldenCabinetDocument } from '@ecad/core/test-support';
import { createProjectStore } from '../src/index';
import {
  inspectDb,
  makeTempDir,
  memoryLogger,
  removeDir,
  snapshotBeforeSchema9,
  snapshotBeforeSchema10,
  storeOptions,
  type LogEntry,
} from './helpers';

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

const CabinetKeys = [
  'cabinets',
  'cabinetSurfaces',
  'cabinetRails',
  'cabinetDucts',
  'cabinetPlacements',
] as const;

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

async function fixtureSnapshot(name: string): Promise<DocumentSnapshot> {
  return JSON.parse(await readFile(join(fixtures, name), 'utf8')) as DocumentSnapshot;
}

async function apply(session: ProjectDocumentSession, changeSet: ChangeSet): Promise<void> {
  const r = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet,
  });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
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
  ['plcStation', 'plcStations'],
  ['plcModule', 'plcModules'],
  ['plcChannel', 'plcChannels'],
  ['busNetwork', 'busNetworks'],
  ['busNode', 'busNodes'],
  ['article', 'articles'],
  ['articleAssignment', 'articleAssignments'],
  ['cabinet', 'cabinets'],
  ['cabinetSurface', 'cabinetSurfaces'],
  ['cabinetRail', 'cabinetRails'],
  ['cabinetDuct', 'cabinetDucts'],
  ['cabinetPlacement', 'cabinetPlacements'],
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

/** Speichert den Beispielschrank über den normalen Schreibweg. */
async function goldenFile(name: string): Promise<{ path: string; changes: ChangeSet }> {
  const r = await createProjectStore(storeOptions(root)).createNew({ name: 'Förderband' });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  const session = r.value;
  const changes = insertAll(await loaded(session), buildGoldenCabinetDocument());
  await apply(session, changes);
  const path = join(root, name);
  const saved = await session.saveAs(path);
  if (!saved.ok) throw new Error(JSON.stringify(saved.error));
  await session.close();
  return { path, changes };
}

/** Führt SQL an einer Kopie der v9-Fixture aus. */
async function tampered(sql: string): Promise<string> {
  const path = join(root, 'kaputt.ecad');
  await copyFile(join(fixtures, 'schema-v9.ecad'), path);
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(sql);
  db.close();
  return path;
}

/** Öffnen bzw. Laden muss scheitern. */
async function rejects(path: string): Promise<void> {
  const r = await createProjectStore(storeOptions(root)).open(path);
  if (!r.ok) return;
  const doc = await r.value.session.loadDocument();
  await r.value.session.close();
  expect(doc.ok).toBe(false);
}

describe('Schema v9 (M8, ADR 0050)', () => {
  it('Neu: Schema 9, Layer und Standardeinstellung cabinet, kein Schrank', async () => {
    const r = await createProjectStore(storeOptions(root)).createNew({ name: 'Neu' });
    if (!r.ok) throw new Error('createNew');
    expect(r.value.getSchemaVersion()).toBe(13);
    const snap = await loaded(r.value);
    expect(snap.settings.cabinet).toEqual(DefaultCabinetSettings);
    expect(snap.layers.find((l) => l.id === BuiltinIds.layers.cabinet)).toMatchObject({
      builtinKey: 'cabinet',
      sortOrder: 12,
    });
    for (const k of CabinetKeys) expect(snap[k]).toEqual([]);
    await r.value.close();
  });

  it('Fixture schema-v9 (eingefroren): nach Migration 10 entspricht sie dem Golden-Dokument', async () => {
    const path = join(root, 'v9.ecad');
    await copyFile(join(fixtures, 'schema-v9.ecad'), path);
    const original = await readFile(path);
    const { session, migration } = await open(path);
    expect(migration).toMatchObject({ fromVersion: 9, toVersion: 13 });
    const expected = snapshotBeforeSchema10(await fixtureSnapshot('schema-v9.snapshot.json'));
    expect(normalized(await loaded(session))).toBe(normalized(expected));
    expect(normalized(expected)).toBe(normalized(buildGoldenCabinetDocument()));
    await session.close();
    expect(await readFile(path)).toEqual(original);
  });

  it('v8 -> v9: Inhalt kanonisch gleich, leere Schranktabellen, Backup beim Speichern', async () => {
    const path = join(root, 'v8.ecad');
    await copyFile(join(fixtures, 'schema-v8.ecad'), path);
    const original = await readFile(path);
    const { session, migration } = await open(path);
    expect(migration).toMatchObject({
      fromVersion: 8,
      toVersion: 13,
      applied: [
        { version: 9, name: 'cabinet_layout' },
        { version: 10, name: 'quality_and_collaboration' },
        { version: 11, name: 'page_disciplines' },
        { version: 12, name: 'article_functions' },
        { version: 13, name: 'images' },
      ],
    });
    const before = await fixtureSnapshot('schema-v8.snapshot.json');
    expect(normalized(await loaded(session))).toBe(normalized(snapshotBeforeSchema9(before)));
    const saved = await session.save();
    expect(saved.ok && saved.value.backupPath).toBe(join(root, 'v8.v8-backup.ecad'));
    expect(await readFile(join(root, 'v8.v8-backup.ecad'))).toEqual(original);
    expect(inspectDb(path).userVersion).toBe(13);
    await session.close();
  });

  it('v1 -> v9 in einem Lauf mit Backup', async () => {
    const path = join(root, 'v1.ecad');
    await copyFile(join(fixtures, 'schema-v1.ecad'), path);
    const original = await readFile(path);
    const { session, migration } = await open(path);
    expect(migration).toMatchObject({ fromVersion: 1, toVersion: 13 });
    const snap = await loaded(session);
    expect(snap.settings.cabinet).toEqual(DefaultCabinetSettings);
    for (const k of CabinetKeys) expect(snap[k]).toEqual([]);
    const saved = await session.save();
    expect(saved.ok && saved.value.backupPath).toBe(join(root, 'v1.v1-backup.ecad'));
    expect(await readFile(join(root, 'v1.v1-backup.ecad'))).toEqual(original);
    await session.close();
    const again = await open(path);
    expect(again.migration).toBeNull();
    expect(normalized(await loaded(again.session))).toBe(normalized(snap));
    await again.session.close();
  });

  it('Roundtrip Beispielschrank: speichern, öffnen, kanonisch gleich; Spalten und data', async () => {
    const { path } = await goldenFile('schrank.ecad');
    const { session, migration } = await open(path);
    expect(migration).toBeNull();
    expect(normalized(await loaded(session))).toBe(normalized(buildGoldenCabinetDocument()));
    await session.close();

    const db = new DatabaseSync(path, { readOnly: true });
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    expect(count('SELECT COUNT(*) AS n FROM cabinet_surface')).toBe(2);
    expect(count('SELECT COUNT(*) AS n FROM cabinet_placement WHERE rail_id IS NOT NULL')).toBe(12);
    expect(count('SELECT COUNT(*) AS n FROM cabinet_placement WHERE surface_id IS NOT NULL')).toBe(
      2,
    );
    expect(
      count('SELECT COUNT(*) AS n FROM page_object WHERE cabinet_surface_id IS NOT NULL'),
    ).toBe(2);
    expect(
      count(
        "SELECT COUNT(*) AS n FROM cabinet_placement WHERE json_type(data, '$.mount.railId') IS NOT NULL OR json_type(data, '$.mount.surfaceId') IS NOT NULL OR json_type(data, '$.deviceId') IS NOT NULL",
      ),
    ).toBe(0);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    db.close();
  });

  it('eindeutige Werte tauschen, notMounted und Undo des ganzen Projekts', async () => {
    const { path, changes } = await goldenFile('tausch.ecad');
    const { session } = await open(path);
    const snap = await loaded(session);
    const swap = <T extends { id: string }>(
      kind: EntityChange['kind'],
      a: T | undefined,
      b: T | undefined,
      key: keyof T,
    ): EntityChange[] => {
      if (a === undefined || b === undefined) throw new Error(kind);
      return [
        { kind, id: a.id, before: a, after: { ...a, [key]: b[key] } } as unknown as EntityChange,
        { kind, id: b.id, before: b, after: { ...b, [key]: a[key] } } as unknown as EntityChange,
      ];
    };
    const [first] = snap.cabinets;
    if (first === undefined) throw new Error('cabinet');
    const other = {
      ...first,
      id: '00000000-0000-4000-8000-00000000b001',
      name: 'S2',
      locationNodeId: null,
    };
    await apply(session, {
      changes: [{ kind: 'cabinet', id: other.id, before: null, after: other }],
    });
    const [m, n] = snap.cabinetPlacements;
    const unmounted = snap.cabinetPlacements[2];
    if (m === undefined || n === undefined || unmounted === undefined) throw new Error('placement');
    await apply(session, {
      changes: [
        {
          kind: 'cabinet',
          id: first.id,
          before: first,
          after: { ...first, name: 'S2', locationNodeId: null },
        },
        {
          kind: 'cabinet',
          id: other.id,
          before: other,
          after: { ...other, name: first.name, locationNodeId: first.locationNodeId },
        },
        ...swap('cabinetSurface', snap.cabinetSurfaces[0], snap.cabinetSurfaces[1], 'name'),
        ...swap('cabinetRail', snap.cabinetRails[0], snap.cabinetRails[1], 'name'),
        ...swap('cabinetDuct', snap.cabinetDucts[0], snap.cabinetDucts[1], 'name'),
        ...swap('cabinetPlacement', m, n, 'deviceId'),
        {
          kind: 'cabinetPlacement',
          id: unmounted.id,
          before: unmounted,
          after: { ...unmounted, mount: { type: 'notMounted' } },
        },
      ],
    });
    expect((await session.save()).ok).toBe(true);
    await session.close();

    const again = await open(path);
    const after = await loaded(again.session);
    expect(after.cabinets.find((c) => c.id === first.id)?.name).toBe('S2');
    expect(after.cabinetPlacements.find((p) => p.id === unmounted.id)?.mount).toEqual({
      type: 'notMounted',
    });
    await again.session.close();

    const fresh = await goldenFile('undo.ecad');
    const reopened = await open(fresh.path);
    await apply(reopened.session, invertChangeSet(fresh.changes));
    const empty = await loaded(reopened.session);
    for (const k of CabinetKeys) expect(empty[k]).toEqual([]);
    await reopened.session.close();
    expect(changes.changes.length).toBeGreaterThan(0);
  });

  it('ungültige Felder der Einstellung cabinet → je Feld Standard mit Warnung', async () => {
    const path = await tampered(
      "UPDATE project_settings SET data = json_set(data, '$.cabinet.ductMaxFillPercent', 0, '$.cabinet.fallbackWidth', 5000)",
    );
    const logs: LogEntry[] = [];
    const { session } = await open(path, logs);
    expect((await loaded(session)).settings.cabinet).toEqual({
      ...DefaultCabinetSettings,
      fallbackWidth: 5_000,
    });
    expect(JSON.stringify(logs)).toContain('settings.cabinet.ductMaxFillPercent');
    await session.close();
  });

  const cab = 'UPDATE cabinet_placement SET';
  it.each([
    [
      'Schrankname doppelt am Ort null',
      "DROP INDEX cabinet_by_name; INSERT INTO cabinet SELECT '00000000-0000-4000-8000-00000000b002', name, NULL, data FROM cabinet",
    ],
    [
      'zweiter Schrank am selben Ort',
      "DROP INDEX cabinet_by_location; INSERT INTO cabinet SELECT '00000000-0000-4000-8000-00000000b002', 'S9', location_node_id, data FROM cabinet",
    ],
    [
      'Schrankort unbekannt',
      "UPDATE cabinet SET location_node_id = '00000000-0000-4000-8000-00000000ffff'",
    ],
    ['Name mit Leerzeichen am Rand', "UPDATE cabinet_rail SET name = ' ' || name"],
    [
      'Flächenname doppelt',
      "DROP INDEX cabinet_surface_by_name; UPDATE cabinet_surface SET name = 'x'",
    ],
    ['Schienenname doppelt', "DROP INDEX cabinet_rail_by_name; UPDATE cabinet_rail SET name = 'x'"],
    ['Kanalname doppelt', "DROP INDEX cabinet_duct_by_name; UPDATE cabinet_duct SET name = 'x'"],
    ['Fläche zu klein', "UPDATE cabinet_surface SET data = json_set(data, '$.width', 1)"],
    ['Fläche ohne Schrank', 'UPDATE cabinet_surface SET cabinet_id = id'],
    ['Schiene ohne Fläche', 'UPDATE cabinet_rail SET surface_id = id'],
    ['Kanal ohne Fläche', 'UPDATE cabinet_duct SET surface_id = id'],
    [
      'Ansicht ohne Fläche',
      "UPDATE page_object SET cabinet_surface_id = id WHERE kind = 'cabinetView'",
    ],
    [
      'Fläche an Nicht-Ansicht',
      "UPDATE page_object SET cabinet_surface_id = (SELECT id FROM cabinet_surface LIMIT 1) WHERE kind = 'wire'",
    ],
    ['Platzierung ohne Ziel', `${cab} rail_id = NULL, surface_id = NULL`],
    ['unbekannte Schiene', `${cab} rail_id = id WHERE rail_id IS NOT NULL`],
    [
      'Device doppelt platziert',
      `DROP INDEX cabinet_placement_by_device; ${cab} device_id = (SELECT device_id FROM cabinet_placement ORDER BY id LIMIT 1)`,
    ],
    [
      'Kabel platziert',
      `${cab} device_id = (SELECT device_id FROM cable LIMIT 1) WHERE id = (SELECT MIN(id) FROM cabinet_placement)`,
    ],
    ['unbekanntes Feld', "UPDATE cabinet_duct SET data = json_set(data, '$.extra', 1)"],
  ])('strenges Laden: %s', async (_name, sql) => {
    await rejects(await tampered(sql));
  });
});
