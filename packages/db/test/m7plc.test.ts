import { copyFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DefaultPlcSettings,
  canonicalJson,
  invertChangeSet,
  type ChangeSet,
  type DocumentSnapshot,
  type EntityChange,
  type ProjectDocumentSession,
} from '@ecad/core';
import { buildGoldenPlcDocument } from '@ecad/core/test-support';
import { createProjectStore } from '../src/index';
import {
  inspectDb,
  makeTempDir,
  memoryLogger,
  removeDir,
  snapshotBeforeSchema9,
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

const PlcKeys = ['plcStations', 'plcModules', 'plcChannels', 'busNetworks', 'busNodes'] as const;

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

/** Speichert das Beispielprojekt über den normalen Schreibweg. */
async function goldenFile(name: string): Promise<{ path: string; changes: ChangeSet }> {
  const r = await createProjectStore(storeOptions(root)).createNew({ name: 'Förderband' });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  const session = r.value;
  const changes = insertAll(await loaded(session), buildGoldenPlcDocument());
  await apply(session, changes);
  const path = join(root, name);
  const saved = await session.saveAs(path);
  if (!saved.ok) throw new Error(JSON.stringify(saved.error));
  await session.close();
  return { path, changes };
}

/** Führt SQL an einer Kopie der v8-Fixture aus. */
async function tampered(sql: string): Promise<string> {
  const path = join(root, 'kaputt.ecad');
  await copyFile(join(fixtures, 'schema-v8.ecad'), path);
  const db = new DatabaseSync(path);
  db.exec(sql);
  db.close();
  return path;
}

describe('Schema v8 (M7, ADR 0044)', () => {
  it('Neu: Schema 9, Standardeinstellung plc, keine SPS-Entitäten', async () => {
    const r = await createProjectStore(storeOptions(root)).createNew({ name: 'Neu' });
    if (!r.ok) throw new Error('createNew');
    expect(r.value.getSchemaVersion()).toBe(13);
    const snap = await loaded(r.value);
    expect(snap.settings.plc).toEqual(DefaultPlcSettings);
    for (const k of PlcKeys) expect(snap[k]).toEqual([]);
    await r.value.close();
  });

  it('Fixture schema-v8 (eingefroren): nach Migration 9 entspricht sie dem Golden-Dokument', async () => {
    const path = join(root, 'v8.ecad');
    await copyFile(join(fixtures, 'schema-v8.ecad'), path);
    const original = await readFile(path);
    const { session, migration } = await open(path);
    expect(migration).toMatchObject({ fromVersion: 8, toVersion: 13 });
    const expected = snapshotBeforeSchema9(await fixtureSnapshot('schema-v8.snapshot.json'));
    expect(normalized(await loaded(session))).toBe(normalized(expected));
    expect(normalized(expected)).toBe(normalized(buildGoldenPlcDocument()));
    await session.close();
    expect(await readFile(path)).toEqual(original);
  });

  it('v7 -> v8: Inhalt kanonisch gleich, leere SPS-Tabellen, Backup beim Speichern', async () => {
    const path = join(root, 'v7.ecad');
    await copyFile(join(fixtures, 'schema-v7.ecad'), path);
    const original = await readFile(path);
    const { session, migration } = await open(path);
    expect(migration).toMatchObject({
      fromVersion: 7,
      toVersion: 13,
      applied: [
        { version: 8, name: 'plc_and_bus' },
        { version: 9, name: 'cabinet_layout' },
        { version: 10, name: 'quality_and_collaboration' },
        { version: 11, name: 'page_disciplines' },
        { version: 12, name: 'article_functions' },
        { version: 13, name: 'images' },
      ],
    });
    const before = await fixtureSnapshot('schema-v7.snapshot.json');
    expect(normalized(await loaded(session))).toBe(
      normalized(
        snapshotBeforeSchema9({
          ...before,
          settings: { ...before.settings, plc: DefaultPlcSettings },
          plcStations: [],
          plcModules: [],
          plcChannels: [],
          busNetworks: [],
          busNodes: [],
        }),
      ),
    );
    const saved = await session.save();
    expect(saved.ok && saved.value.backupPath).toBe(join(root, 'v7.v7-backup.ecad'));
    expect(await readFile(join(root, 'v7.v7-backup.ecad'))).toEqual(original);
    expect(inspectDb(path).userVersion).toBe(13);
    await session.close();
  });

  it('v1 -> v8 in einem Lauf mit Backup', async () => {
    const path = join(root, 'v1.ecad');
    await copyFile(join(fixtures, 'schema-v1.ecad'), path);
    const original = await readFile(path);
    const { session, migration } = await open(path);
    expect(migration).toMatchObject({ fromVersion: 1, toVersion: 13 });
    const snap = await loaded(session);
    expect(snap.settings.plc).toEqual(DefaultPlcSettings);
    for (const k of PlcKeys) expect(snap[k]).toEqual([]);
    const saved = await session.save();
    expect(saved.ok && saved.value.backupPath).toBe(join(root, 'v1.v1-backup.ecad'));
    expect(await readFile(join(root, 'v1.v1-backup.ecad'))).toEqual(original);
    await session.close();
    const again = await open(path);
    expect(again.migration).toBeNull();
    expect(normalized(await loaded(again.session))).toBe(normalized(snap));
    await again.session.close();
  });

  it('Roundtrip Förderband mit SPS: speichern, öffnen, kanonisch gleich; Spalten und data', async () => {
    const { path } = await goldenFile('foerderband.ecad');
    const { session, migration } = await open(path);
    expect(migration).toBeNull();
    expect(normalized(await loaded(session))).toBe(normalized(buildGoldenPlcDocument()));
    await session.close();

    const db = new DatabaseSync(path, { readOnly: true });
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    expect(count('SELECT COUNT(*) AS n FROM plc_station WHERE controller_id IS NOT NULL')).toBe(1);
    expect(count('SELECT COUNT(*) AS n FROM plc_module')).toBe(5);
    expect(count('SELECT COUNT(*) AS n FROM plc_channel')).toBe(22);
    expect(count('SELECT COUNT(*) AS n FROM bus_node')).toBe(2);
    expect(
      count(
        "SELECT COUNT(*) AS n FROM page_object WHERE json_type(data, '$.channelAssignments') = 'object'",
      ),
    ).toBe(5);
    expect(
      count(
        "SELECT COUNT(*) AS n FROM plc_channel WHERE json_type(data, '$.name') IS NOT NULL OR json_type(data, '$.moduleId') IS NOT NULL",
      ),
    ).toBe(0);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    db.close();
  });

  it('eindeutige Werte tauschen und Undo des ganzen Projekts', async () => {
    const { path, changes } = await goldenFile('swap.ecad');
    const { session } = await open(path);
    const snap = await loaded(session);
    const swap = <T extends { id: string }>(
      kind: EntityChange['kind'],
      a: T | undefined,
      b: T | undefined,
      keys: readonly (keyof T)[],
    ): EntityChange[] => {
      if (a === undefined || b === undefined) throw new Error(kind);
      const take = (from: T) => Object.fromEntries(keys.map((k) => [k, from[k]]));
      return [
        { kind, id: a.id, before: a, after: { ...a, ...take(b) } } as unknown as EntityChange,
        { kind, id: b.id, before: b, after: { ...b, ...take(a) } } as unknown as EntityChange,
      ];
    };
    const a2 = snap.plcModules.find((m) => m.slot === 2);
    const [c0, c1] = snap.plcChannels.filter((c) => c.moduleId === a2?.id);
    const cpu = snap.plcModules.find((m) => m.typeLabel === 'Zentralbaugruppe');
    const second = { id: '00000000-0000-4000-8000-00000000b001', name: 'Feldbus2' };
    const network = { ...second, protocol: '', description: '' };
    await apply(session, {
      changes: [{ kind: 'busNetwork', id: network.id, before: null, after: network }],
    });
    const [n1] = snap.busNodes;
    await apply(session, {
      changes: [
        ...swap('plcStation', snap.plcStations[0], snap.plcStations[1], ['name']),
        ...swap('busNetwork', snap.busNetworks[0], network, ['name']),
        ...swap('plcChannel', c0, c1, ['name']),
        ...swap(
          'plcModule',
          cpu,
          snap.plcModules.find((m) => m.slot === 4),
          ['slot'],
        ),
        {
          kind: 'busNode',
          id: n1?.id ?? '',
          before: n1 ?? null,
          after: n1 === undefined ? null : { ...n1, networkId: network.id },
        },
      ],
    });
    const saved = await session.save();
    expect(saved.ok).toBe(true);
    await session.close();

    const again = await open(path);
    const after = await loaded(again.session);
    expect(after.plcChannels.find((c) => c.id === c0?.id)?.name).toBe(c1?.name);
    await again.session.close();

    // Alles wieder entfernen (Fremdschlüssel erst am Ende geprüft)
    const fresh = await goldenFile('undo.ecad');
    const reopened = await open(fresh.path);
    await apply(reopened.session, invertChangeSet(fresh.changes));
    const empty = await loaded(reopened.session);
    for (const k of PlcKeys) expect(empty[k]).toEqual([]);
    await reopened.session.close();
    expect(changes.changes.length).toBeGreaterThan(0);
  });

  it('ungültige Einstellung plc → Standard mit Warnung', async () => {
    const path = await tampered(
      'UPDATE project_settings SET data = json_set(data, \'$.plc\', json(\'{"addressStyle":"x"}\'))',
    );
    const logs: LogEntry[] = [];
    const { session } = await open(path, logs);
    expect((await loaded(session)).settings.plc).toEqual(DefaultPlcSettings);
    expect(JSON.stringify(logs)).toContain('settings.plc.addressStyle');
    await session.close();
  });

  it.each([
    [
      'Bit fehlt am digitalen Kanal',
      "UPDATE plc_channel SET data = json_set(data, '$.address.bit', NULL) WHERE json_extract(data, '$.signalType') = 'digitalInput'",
    ],
    [
      'Kanalzuordnung auf unbekannten Kanal',
      "UPDATE page_object SET data = json_set(data, '$.channelAssignments.c1.channelId', '00000000-0000-4000-8000-00000000ffff') WHERE json_type(data, '$.channelAssignments') IS NOT NULL",
    ],
    ['Station als eigene Steuerung', 'UPDATE plc_station SET controller_id = id'],
    ['unbekanntes Feld', "UPDATE bus_node SET data = json_set(data, '$.extra', 1)"],
  ])('strenges Laden: %s', async (_name, sql) => {
    const path = await tampered(sql);
    const r = await createProjectStore(storeOptions(root)).open(path);
    if (!r.ok) return;
    const doc = await r.value.session.loadDocument();
    expect(doc.ok).toBe(false);
    await r.value.session.close();
  });
});
