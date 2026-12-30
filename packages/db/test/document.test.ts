import { copyFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  DefaultDesignationSettings,
  DefaultWireSettings,
  DefaultCrossReferenceSettings,
  DefaultProjectSettings,
  DefaultArticleSettings,
  DefaultCabinetSettings,
  DefaultPlcSettings,
  DefaultReportSettings,
  DefaultTerminalSettings,
  canonicalJson,
  createDocumentState,
  applyChangeSet,
  defaultTitleBlockTemplate,
  invertChangeSet,
  type ChangeSet,
  type DocumentSnapshot,
  type EntityChange,
  type PageObject,
  type ProjectDocumentSession,
} from '@ecad/core';
import {
  buildEmptySnapshot,
  buildGoldenDeviceDocument,
  buildGoldenWiringDocument,
  buildGoldenDocument,
  buildGoldenCrossReferenceDocument,
  createRng,
  createSequentialIdGenerator,
  generateRandomChangeSet,
} from '@ecad/core/test-support';
import { createProjectStore } from '../src/index';
import {
  inspectDb,
  listDir,
  makeTempDir,
  memoryLogger,
  removeDir,
  storeOptions,
  type LogEntry,
  snapshotBeforeSchema8,
} from './helpers';

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const v1Fixture = join(fixtures, 'schema-v1.ecad');
const v2Fixture = join(fixtures, 'schema-v2.ecad');
const v3Fixture = join(fixtures, 'schema-v3.ecad');
const v4Fixture = join(fixtures, 'schema-v4.ecad');

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

/** Tabellen ab Schema 6 (Migration 6 legt sie leer an; ältere Snapshot-JSON-Dateien kennen sie nicht). */
const TerminalCableArrays = [
  'terminalTypes',
  'terminalStrips',
  'stripEntries',
  'terminalBridges',
  'cableTypes',
  'cables',
  'cableCores',
  'articles',
  'articleAssignments',
  'reportTemplates',
  'reportDefinitions',
] as const;

/**
 * Schnappschuss ohne sitzungsabhängige Felder, kanonisch serialisiert. Fehlende Klemmen-/Kabeltabellen
 * (eingefrorene Snapshot-JSON bis v5) zählen als leer.
 */
function normalized(snapshot: DocumentSnapshot): string {
  const filled: Record<string, unknown> = { ...snapshot, sessionId: '', revision: 0 };
  for (const k of TerminalCableArrays) filled[k] ??= [];
  return canonicalJson(filled);
}

async function loaded(session: ProjectDocumentSession): Promise<DocumentSnapshot> {
  const r = await session.loadDocument();
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

async function newSession(): Promise<ProjectDocumentSession> {
  const r = await createProjectStore(storeOptions(root)).createNew({ name: 'Doc' });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

async function openSession(path: string): Promise<{
  session: ProjectDocumentSession;
  migration: { fromVersion: number; toVersion: number } | null;
}> {
  const r = await createProjectStore(storeOptions(root)).open(path);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

/** Alle Entitäten von `target`, die in `base` fehlen oder abweichen, als ChangeSet (anlegen/ändern/löschen). */
function diffChangeSet(base: DocumentSnapshot, target: DocumentSnapshot): ChangeSet {
  const changes: EntityChange[] = [];
  const pairs = [
    ['property', base.properties, target.properties, (e: { key: string }) => e.key],
    ['structureNode', base.structureNodes, target.structureNodes, (e: { id: string }) => e.id],
    ['layer', base.layers, target.layers, (e: { id: string }) => e.id],
    [
      'titleBlockTemplate',
      base.titleBlockTemplates,
      target.titleBlockTemplates,
      (e: { id: string }) => e.id,
    ],
    ['page', base.pages, target.pages, (e: { id: string }) => e.id],
    ['pageObject', base.pageObjects, target.pageObjects, (e: { id: string }) => e.id],
    ['device', base.devices, target.devices, (e: { id: string }) => e.id],
    ['projectSymbol', base.projectSymbols, target.projectSymbols, (e: { id: string }) => e.id],
    ['potential', base.potentials, target.potentials, (e: { id: string }) => e.id],
    ['terminalType', base.terminalTypes, target.terminalTypes, (e: { id: string }) => e.id],
    ['terminalStrip', base.terminalStrips, target.terminalStrips, (e: { id: string }) => e.id],
    ['stripEntry', base.stripEntries, target.stripEntries, (e: { id: string }) => e.id],
    ['terminalBridge', base.terminalBridges, target.terminalBridges, (e: { id: string }) => e.id],
    ['cableType', base.cableTypes, target.cableTypes, (e: { id: string }) => e.id],
    ['cable', base.cables, target.cables, (e: { id: string }) => e.id],
    ['cableCore', base.cableCores, target.cableCores, (e: { id: string }) => e.id],
  ] as const;
  for (const [kind, a, b, key] of pairs) {
    const before = new Map<string, unknown>(
      (a as readonly never[]).map((e) => [(key as (x: never) => string)(e), e]),
    );
    const after = new Map<string, unknown>(
      (b as readonly never[]).map((e) => [(key as (x: never) => string)(e), e]),
    );
    for (const [id, value] of after) {
      const old = before.get(id) ?? null;
      if (old === null || canonicalJson(old) !== canonicalJson(value)) {
        changes.push({ kind, id, before: old, after: value } as EntityChange);
      }
    }
    for (const [id, value] of before) {
      if (!after.has(id)) changes.push({ kind, id, before: value, after: null } as EntityChange);
    }
  }
  if (canonicalJson(base.settings) !== canonicalJson(target.settings)) {
    changes.push({
      kind: 'settings',
      id: 'settings',
      before: base.settings,
      after: target.settings,
    });
  }
  return { changes };
}

describe('Migration v1 -> aktuell', () => {
  it('öffnet die v1-Fixture: Bericht, ProjectInfo, Standardinhalte, Backup beim Speichern', async () => {
    const path = join(root, 'alt.ecad');
    await copyFile(v1Fixture, path);
    const original = await readFile(path);
    const { session, migration } = await openSession(path);
    expect(migration).toMatchObject({ fromVersion: 1, toVersion: 13 });
    const info = await session.getInfo();
    expect(info.ok && info.value).toMatchObject({
      projectId: '00000000-0000-4000-8000-000000000001',
      name: 'Fixture-Projekt',
      description: 'Golden-Fixture Schema v1',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const snapshot = await loaded(session);
    expect(snapshot.pages).toEqual([]);
    expect(snapshot.pageObjects).toEqual([]);
    expect(snapshot.settings).toEqual(DefaultProjectSettings);
    expect(snapshot.layers.map((l) => l.builtinKey).sort()).toEqual([
      'cabinet',
      'cables',
      'connectionNames',
      'connectors',
      'crossReferences',
      'deviceTexts',
      'dimensions',
      'frame',
      'graphics',
      'symbols',
      'text',
      'wireLabels',
      'wires',
    ]);
    expect(snapshot.layers.map((l) => l.id).sort()).toEqual(
      Object.values(BuiltinIds.layers).sort(),
    );
    // Die eingefrorene Migrationsvorlage entspricht heute der Standardvorlage aus core.
    expect(normalized(snapshot)).toBe(normalized(buildEmptySnapshot()));
    expect(await readFile(path)).toEqual(original);
    const saved = await session.save();
    expect(saved.ok && saved.value.backupPath).toBe(join(root, 'alt.v1-backup.ecad'));
    expect(await readFile(join(root, 'alt.v1-backup.ecad'))).toEqual(original);
    expect(inspectDb(path).userVersion).toBe(13);
    await session.close();
  });
});

describe('Neu', () => {
  it('createNew legt genau Seite 1 an (Schaltplan, A3 quer, Standardvorlage)', async () => {
    const session = await newSession();
    const snapshot = await loaded(session);
    expect(snapshot.pages).toHaveLength(1);
    expect(snapshot.pages[0]).toMatchObject({
      kind: 'schematic',
      number: 1,
      format: 'A3',
      orientation: 'landscape',
      templateId: BuiltinIds.defaultTitleBlockTemplate,
      functionNodeId: null,
      locationNodeId: null,
      gridSize: null,
    });
    expect(snapshot.titleBlockTemplates).toEqual([defaultTitleBlockTemplate]);
    expect(snapshot.settings).toEqual(DefaultProjectSettings);
    expect(session.isDirty()).toBe(false);
    expect(session.getRevision()).toBe(0);
    await session.close();
  });
});

describe('Roundtrip', () => {
  it('Golden-Dokument per applyChanges, saveAs, open, loadDocument: kanonisch gleich', async () => {
    const session = await newSession();
    const golden = buildGoldenDocument();
    const start = await loaded(session);
    const cs = diffChangeSet(start, golden);
    expect(cs.changes.some((c) => c.kind === 'pageObject')).toBe(true);
    const applied = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: 0,
      changeSet: cs,
    });
    expect(applied).toEqual({ ok: true, value: { revision: 1 } });
    expect(session.isDirty()).toBe(true);
    expect(session.getRevision()).toBe(1);
    expect(normalized(await loaded(session))).toBe(normalized(golden));

    const path = join(root, 'golden.ecad');
    expect((await session.saveAs(path)).ok).toBe(true);
    await session.close();
    const reopened = await openSession(path);
    expect(reopened.migration).toBeNull();
    expect(normalized(await loaded(reopened.session))).toBe(normalized(golden));
    await reopened.session.close();
  });

  it('Persistenz-Äquivalenz: zufällige ChangeSet-Folgen, speichern, neu öffnen', async () => {
    const session = await newSession();
    const golden = buildGoldenDocument();
    const first = diffChangeSet(await loaded(session), golden);
    expect(
      (
        await session.applyChanges({
          sessionId: session.sessionId,
          baseRevision: 0,
          changeSet: first,
        })
      ).ok,
    ).toBe(true);
    let state = createDocumentState(await loaded(session));
    if (!state.ok) throw new Error('state');
    let memory = state.value;
    const rng = createRng(20_261_218);
    const nextId = createSequentialIdGenerator('persist');
    let revision = 1;
    let applied = 0;
    for (let i = 0; i < 150; i++) {
      const cs = generateRandomChangeSet(memory, rng, nextId);
      const next = applyChangeSet(memory, cs);
      if (!next.ok) continue; // Generator liefert gültige Sets; Ausnahmen würden Persistenz verfälschen
      const r = await session.applyChanges({
        sessionId: session.sessionId,
        baseRevision: revision,
        changeSet: cs,
      });
      expect(r.ok).toBe(true);
      revision++;
      applied++;
      memory = next.value;
    }
    expect(applied).toBeGreaterThan(100);
    const expected = {
      ...(await loaded(session)),
    };
    state = createDocumentState(expected);
    if (!state.ok) throw new Error('state');
    // In-Memory-Zustand == Zustand der Arbeitskopie
    const memorySnapshot = {
      ...expected,
      properties: [...memory.properties.values()].sort((a, b) => (a.key < b.key ? -1 : 1)),
      structureNodes: [...memory.structureNodes.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
      layers: [...memory.layers.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
      titleBlockTemplates: [...memory.titleBlockTemplates.values()].sort((a, b) =>
        a.id < b.id ? -1 : 1,
      ),
      pages: [...memory.pages.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
      pageObjects: [...memory.pageObjects.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
      settings: memory.settings,
    };
    expect(normalized(expected)).toBe(normalized(memorySnapshot));
    const path = join(root, 'random.ecad');
    expect((await session.saveAs(path)).ok).toBe(true);
    await session.close();
    const reopened = await openSession(path);
    expect(normalized(await loaded(reopened.session))).toBe(normalized(expected));
    await reopened.session.close();
  });
});

describe('Fehler und Atomarität', () => {
  async function prepared(): Promise<{
    session: ProjectDocumentSession;
    snapshot: DocumentSnapshot;
    line: PageObject;
  }> {
    const session = await newSession();
    const snapshot = await loaded(session);
    const page = snapshot.pages[0];
    if (page === undefined) throw new Error('page');
    const line: PageObject = {
      id: '00000000-0000-4000-8000-0000000000a1',
      pageId: page.id,
      layerId: BuiltinIds.layers.graphics,
      z: 0,
      kind: 'line',
      start: { x: 0, y: 0 },
      end: { x: 1000, y: 0 },
      stroke: { color: null, width: null, lineType: null },
    };
    const add: ChangeSet = {
      changes: [{ kind: 'pageObject', id: line.id, before: null, after: line }],
    };
    expect(
      (
        await session.applyChanges({
          sessionId: session.sessionId,
          baseRevision: 0,
          changeSet: add,
        })
      ).ok,
    ).toBe(true);
    return { session, snapshot: await loaded(session), line };
  }

  async function expectRejected(
    session: ProjectDocumentSession,
    before: DocumentSnapshot,
    request: { sessionId: string; baseRevision: number; changeSet: ChangeSet },
    code: string,
  ): Promise<void> {
    const r = await session.applyChanges(request);
    expect(!r.ok && r.error.code).toBe(code);
    expect(session.getRevision()).toBe(before.revision);
    expect(canonicalJson(await loaded(session))).toBe(canonicalJson(before));
  }

  it('falsche sessionId/baseRevision, abweichendes before -> REVISION_CONFLICT', async () => {
    const { session, snapshot, line } = await prepared();
    const ok: ChangeSet = {
      changes: [
        { kind: 'pageObject', id: line.id, before: line, after: { ...line, z: 5 } as PageObject },
      ],
    };
    await expectRejected(
      session,
      snapshot,
      { sessionId: 'andere', baseRevision: 1, changeSet: ok },
      'REVISION_CONFLICT',
    );
    await expectRejected(
      session,
      snapshot,
      { sessionId: session.sessionId, baseRevision: 0, changeSet: ok },
      'REVISION_CONFLICT',
    );
    const stale: ChangeSet = {
      changes: [
        {
          kind: 'pageObject',
          id: line.id,
          before: { ...line, z: 3 } as PageObject,
          after: { ...line, z: 5 } as PageObject,
        },
      ],
    };
    await expectRejected(
      session,
      snapshot,
      { sessionId: session.sessionId, baseRevision: 1, changeSet: stale },
      'REVISION_CONFLICT',
    );
    const createExisting: ChangeSet = {
      changes: [{ kind: 'pageObject', id: line.id, before: null, after: line }],
    };
    await expectRejected(
      session,
      snapshot,
      { sessionId: session.sessionId, baseRevision: 1, changeSet: createExisting },
      'REVISION_CONFLICT',
    );
    await session.close();
  });

  it('ungültiger Wert, verwaiste Referenz, Löschen mitgelieferter Layer -> INVALID_DOCUMENT_CHANGE', async () => {
    const { session, snapshot, line } = await prepared();
    const req = (changes: EntityChange[]) => ({
      sessionId: session.sessionId,
      baseRevision: 1,
      changeSet: { changes },
    });
    const badValue = { ...line, id: '00000000-0000-4000-8000-0000000000a2', z: 1.5 } as PageObject;
    await expectRejected(
      session,
      snapshot,
      req([{ kind: 'pageObject', id: badValue.id, before: null, after: badValue }]),
      'INVALID_DOCUMENT_CHANGE',
    );
    const orphan = {
      ...line,
      id: '00000000-0000-4000-8000-0000000000a3',
      layerId: '00000000-0000-4000-8000-00000000ffff',
    } as PageObject;
    await expectRejected(
      session,
      snapshot,
      req([{ kind: 'pageObject', id: orphan.id, before: null, after: orphan }]),
      'INVALID_DOCUMENT_CHANGE',
    );
    // Seite löschen, Objekt bleibt verwaist
    const page = snapshot.pages[0];
    if (page === undefined) throw new Error('page');
    await expectRejected(
      session,
      snapshot,
      req([{ kind: 'page', id: page.id, before: page, after: null }]),
      'INVALID_DOCUMENT_CHANGE',
    );
    const layer = snapshot.layers.find((l) => l.builtinKey === 'graphics');
    if (layer === undefined) throw new Error('layer');
    await expectRejected(
      session,
      snapshot,
      req([{ kind: 'layer', id: layer.id, before: layer, after: null }]),
      'INVALID_DOCUMENT_CHANGE',
    );
    // Teilweise gültig, teilweise ungültig: nichts wird geschrieben
    const fine = { ...line, id: '00000000-0000-4000-8000-0000000000a4' } as PageObject;
    await expectRejected(
      session,
      snapshot,
      req([
        { kind: 'pageObject', id: fine.id, before: null, after: fine },
        { kind: 'pageObject', id: orphan.id, before: null, after: orphan },
      ]),
      'INVALID_DOCUMENT_CHANGE',
    );
    await session.close();
  });

  it('Änderung und ihre Inverse hintereinander: Schnappschuss wie vorher', async () => {
    const { session, snapshot, line } = await prepared();
    const cs: ChangeSet = {
      changes: [
        { kind: 'pageObject', id: line.id, before: line, after: { ...line, z: 9 } as PageObject },
        {
          kind: 'property',
          id: 'customer',
          before: null,
          after: { key: 'customer', value: 'X' },
        },
        {
          kind: 'settings',
          id: 'settings',
          before: snapshot.settings,
          after: { ...snapshot.settings, gridSize: 500 },
        },
      ],
    };
    expect(
      (await session.applyChanges({ sessionId: session.sessionId, baseRevision: 1, changeSet: cs }))
        .ok,
    ).toBe(true);
    expect(canonicalJson((await loaded(session)).settings)).not.toBe(
      canonicalJson(snapshot.settings),
    );
    expect(
      (
        await session.applyChanges({
          sessionId: session.sessionId,
          baseRevision: 2,
          changeSet: invertChangeSet(cs),
        })
      ).ok,
    ).toBe(true);
    expect(normalized(await loaded(session))).toBe(normalized(snapshot));
    expect(session.getRevision()).toBe(3);
    await session.close();
  });

  it('geschlossene Sitzung -> NO_PROJECT_OPEN; parallele Aufrufe werden serialisiert', async () => {
    const { session, snapshot, line } = await prepared();
    const mk = (z: number, base: number) => ({
      sessionId: session.sessionId,
      baseRevision: base,
      changeSet: {
        changes: [
          {
            kind: 'pageObject',
            id: line.id,
            before: { ...line, z: z - 1 } as PageObject,
            after: { ...line, z } as PageObject,
          } as EntityChange,
        ],
      },
    });
    // line.z ist 0; die Folge 1,2 passt nur, wenn die Reihenfolge eingehalten wird.
    const [a, b] = await Promise.all([
      session.applyChanges(mk(1, 1)),
      session.applyChanges(mk(2, 2)),
    ]);
    expect(a.ok && b.ok).toBe(true);
    expect(snapshot.revision).toBe(1);
    await session.close();
    const closed = await session.applyChanges(mk(3, 3));
    expect(!closed.ok && closed.error.code).toBe('NO_PROJECT_OPEN');
    const closedLoad = await session.loadDocument();
    expect(!closedLoad.ok && closedLoad.error.code).toBe('NO_PROJECT_OPEN');
  });

  it('leeres ChangeSet erhöht die Revision, ändert aber nichts und setzt nicht dirty', async () => {
    const session = await newSession();
    const r = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: 0,
      changeSet: { changes: [] },
    });
    expect(r).toEqual({ ok: true, value: { revision: 1 } });
    expect(session.isDirty()).toBe(false);
    await session.close();
  });
});

describe('createFromTemplate', () => {
  it('neue Projekt-ID, Name aus Eingabe, Inhalt gleich, Vorlage unverändert, nicht dirty', async () => {
    const template = join(root, 'vorlage.ecad');
    const first = await newSession();
    const golden = buildGoldenDocument();
    await first.applyChanges({
      sessionId: first.sessionId,
      baseRevision: 0,
      changeSet: diffChangeSet(await loaded(first), golden),
    });
    await first.saveAs(template);
    const templateInfo = await first.getInfo();
    await first.close();
    const bytes = await readFile(template);

    const store = createProjectStore(
      storeOptions(root, { generateId: () => '00000000-0000-4000-8000-0000000000ff' }),
    );
    const created = await store.createFromTemplate(template, {
      name: '  Neues Projekt ',
      description: 'd',
    });
    if (!created.ok) throw new Error(JSON.stringify(created.error));
    const s = created.value;
    expect(s.getFilePath()).toBeNull();
    expect(s.isDirty()).toBe(false);
    const info = await s.getInfo();
    expect(info.ok && info.value.name).toBe('Neues Projekt');
    expect(info.ok && info.value.description).toBe('d');
    expect(
      info.ok && templateInfo.ok && info.value.projectId !== templateInfo.value.projectId,
    ).toBe(true);
    expect(normalized(await loaded(s))).toBe(normalized(golden));
    await s.close();
    expect(await readFile(template)).toEqual(bytes);
    expect((await listDir(root)).filter((f) => f.endsWith('.ecad'))).toEqual(['vorlage.ecad']);
  });

  it('Vorlage älterer Version wird migriert; Fehler wie open', async () => {
    const store = createProjectStore(storeOptions(root));
    const ok = await store.createFromTemplate(v1Fixture, { name: 'Aus v1' });
    if (!ok.ok) throw new Error('createFromTemplate');
    expect(ok.value.getSchemaVersion()).toBe(13);
    await ok.value.close();
    const missing = await store.createFromTemplate(join(root, 'nix.ecad'), { name: 'x' });
    expect(!missing.ok && missing.error.code).toBe('FILE_NOT_FOUND');
    const badName = await store.createFromTemplate(v1Fixture, { name: '  ' });
    expect(!badName.ok && badName.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('Fixture schema-v2 (eingefroren)', () => {
  it('öffnet ohne Migration und liefert die erwartete Snapshot-JSON', async () => {
    const path = join(root, 'v2.ecad');
    await copyFile(v2Fixture, path);
    const { session, migration } = await openSession(path);
    expect(migration).toMatchObject({ fromVersion: 2, toVersion: 13 });
    expect(migration).toMatchObject({
      applied: [
        { version: 3, name: 'devices_and_symbols' },
        { version: 4, name: 'wires_and_potentials' },
        { version: 5, name: 'cross_references' },
        { version: 6, name: 'terminals_and_cables' },
        { version: 7, name: 'articles_and_report_pages' },
        { version: 8, name: 'plc_and_bus' },
        { version: 9, name: 'cabinet_layout' },
        { version: 10, name: 'quality_and_collaboration' },
        { version: 11, name: 'page_disciplines' },
        { version: 12, name: 'article_functions' },
        { version: 13, name: 'images' },
      ],
    });
    const expected = snapshotBeforeSchema8(
      await readFile(join(fixtures, 'schema-v2.snapshot.json'), 'utf8'),
    );
    // Objekte kanonisch identisch; Migration 3–5 ergänzen nur Layer, Einstellungen und leere Tabellen.
    const actual = await loaded(session);
    const empty = buildEmptySnapshot();
    expect(actual.layers).toHaveLength(expected.layers.length + 8);
    expect(normalized({ ...actual, layers: [], settings: expected.settings })).toBe(
      normalized({
        ...expected,
        layers: [],
        devices: [],
        projectSymbols: [],
        potentials: [],
        sessionId: '',
        revision: 0,
      }),
    );
    expect(actual.layers.filter((l) => !expected.layers.some((e) => e.id === l.id))).toEqual(
      empty.layers.filter((l) => !expected.layers.some((e) => e.id === l.id)),
    );
    expect(actual.layers.filter((l) => expected.layers.some((e) => e.id === l.id))).toEqual(
      expected.layers,
    );
    expect(actual.settings).toEqual({
      ...expected.settings,
      designation: DefaultDesignationSettings,
      wires: DefaultWireSettings,
      crossReferences: DefaultCrossReferenceSettings,
      terminals: DefaultTerminalSettings,
      reports: DefaultReportSettings,
      articles: DefaultArticleSettings,
      plc: DefaultPlcSettings,
      cabinet: DefaultCabinetSettings,
    });
    expect(inspectDb(v2Fixture).userVersion).toBe(2);
    await session.close();
  });

  it('v2 -> v7: Objekte bleiben kanonisch identisch, Backup beim Speichern', async () => {
    const path = join(root, 'v2b.ecad');
    await copyFile(v2Fixture, path);
    const original = await readFile(path);
    const { session, migration } = await openSession(path);
    expect(migration).toMatchObject({ fromVersion: 2, toVersion: 13 });
    const saved = await session.save();
    expect(saved.ok && saved.value.backupPath).toBe(join(root, 'v2b.v2-backup.ecad'));
    expect(await readFile(join(root, 'v2b.v2-backup.ecad'))).toEqual(original);
    expect(inspectDb(path).userVersion).toBe(13);
    await session.close();
  });

  it('Fixture schema-v3 (eingefroren) -> v7: Bericht, Objekte kanonisch gleich, 12 Layer, Backup', async () => {
    const path = join(root, 'v3.ecad');
    await copyFile(v3Fixture, path);
    const original = await readFile(path);
    const { session, migration } = await openSession(path);
    expect(migration).toMatchObject({
      fromVersion: 3,
      toVersion: 13,
      applied: [
        { version: 4, name: 'wires_and_potentials' },
        { version: 5, name: 'cross_references' },
        { version: 6, name: 'terminals_and_cables' },
        { version: 7, name: 'articles_and_report_pages' },
        { version: 8, name: 'plc_and_bus' },
        { version: 9, name: 'cabinet_layout' },
        { version: 10, name: 'quality_and_collaboration' },
        { version: 11, name: 'page_disciplines' },
        { version: 12, name: 'article_functions' },
        { version: 13, name: 'images' },
      ],
    });
    const expected = snapshotBeforeSchema8(
      await readFile(join(fixtures, 'schema-v3.snapshot.json'), 'utf8'),
    );
    expect(expected.devices.length).toBeGreaterThan(0);
    expect(expected.pageObjects.some((o) => o.kind === 'symbol')).toBe(true);
    // Migration 4 und 5 ergänzen nur vier Layer, settings.wires/crossReferences und die leere Tabelle potential.
    const actual = await loaded(session);
    const empty = buildEmptySnapshot();
    expect(actual.layers).toHaveLength(13);
    expect(actual.settings.wires).toEqual(DefaultWireSettings);
    expect(actual.potentials).toEqual([]);
    expect(normalized({ ...actual, layers: [], settings: expected.settings })).toBe(
      normalized({ ...expected, layers: [], potentials: [], sessionId: '', revision: 0 }),
    );
    expect(actual.layers.filter((l) => expected.layers.some((e) => e.id === l.id))).toEqual(
      expected.layers,
    );
    expect(actual.layers.filter((l) => !expected.layers.some((e) => e.id === l.id))).toEqual(
      empty.layers.filter((l) => !expected.layers.some((e) => e.id === l.id)),
    );
    expect(actual.settings).toEqual({
      ...expected.settings,
      wires: DefaultWireSettings,
      crossReferences: DefaultCrossReferenceSettings,
      terminals: DefaultTerminalSettings,
      reports: DefaultReportSettings,
      articles: DefaultArticleSettings,
      plc: DefaultPlcSettings,
      cabinet: DefaultCabinetSettings,
    });
    expect(inspectDb(v3Fixture).userVersion).toBe(3);
    const saved = await session.save();
    expect(saved.ok && saved.value.backupPath).toBe(join(root, 'v3.v3-backup.ecad'));
    expect(await readFile(join(root, 'v3.v3-backup.ecad'))).toEqual(original);
    expect(inspectDb(path).userVersion).toBe(13);
    await session.close();
  });

  it('Roundtrip des Geräte-Golden-Dokuments: kanonisch gleich, symbol_id/device_id als Spalten', async () => {
    const session = await newSession();
    const base = await loaded(session);
    const golden = buildGoldenDeviceDocument();
    const cs = diffChangeSet(base, golden);
    const w = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: cs,
    });
    expect(w.ok).toBe(true);
    const path = join(root, 'dev.ecad');
    const saved = await session.saveAs(path);
    expect(saved.ok).toBe(true);
    await session.close();
    const db = new DatabaseSync(path);
    const row = db
      .prepare(
        "SELECT data, symbol_id, device_id FROM page_object WHERE kind = 'symbol' AND device_id IS NOT NULL LIMIT 1",
      )
      .get() as { data: string; symbol_id: string; device_id: string };
    expect(row.symbol_id).toBeTruthy();
    expect(row.data).not.toContain('symbolId');
    expect(row.data).not.toContain('deviceId');
    const nonSymbol = db
      .prepare(
        "SELECT count(*) AS n FROM page_object WHERE kind <> 'symbol' AND (symbol_id IS NOT NULL OR device_id IS NOT NULL)",
      )
      .get() as { n: number };
    expect(nonSymbol.n).toBe(0);
    db.close();
    const reopened = await openSession(path);
    expect(reopened.migration).toBeNull();
    const snap = await loaded(reopened.session);
    expect(normalized({ ...snap, layers: golden.layers })).toBe(
      normalized({ ...golden, layers: golden.layers }),
    );
    await reopened.session.close();
  });

  it('Verstöße gegen Invarianten und alte Revision hinterlassen keine Teiländerung', async () => {
    const session = await newSession();
    const base = await loaded(session);
    const golden = buildGoldenDeviceDocument();
    const cs = diffChangeSet(base, golden);
    // zweites Hauptsymbol für K1 -> INVALID_DOCUMENT_CHANGE
    const bad = structuredClone(cs) as { changes: EntityChange[] };
    const main = golden.pageObjects.find(
      (o) => o.kind === 'symbol' && o.role === 'secondary' && o.deviceId !== null,
    );
    if (main?.kind !== 'symbol') throw new Error('golden');
    const idx = bad.changes.findIndex((c) => c.kind === 'pageObject' && c.id === main.id);
    bad.changes[idx] = {
      kind: 'pageObject',
      id: main.id,
      before: null,
      after: { ...main, role: 'main' },
    };
    const r = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: bad,
    });
    expect(!r.ok && r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
    expect(session.getRevision()).toBe(0);
    expect(normalized(await loaded(session))).toBe(normalized(base));
    const stale = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: 5,
      changeSet: cs,
    });
    expect(!stale.ok && stale.error.code).toBe('REVISION_CONFLICT');
    expect(normalized(await loaded(session))).toBe(normalized(base));
    await session.close();
  });

  it('beschädigter Inhalt -> FILE_CORRUPT beim Laden; Trigger -> Öffnen abgelehnt', async () => {
    const bad = join(root, 'bad.ecad');
    await copyFile(v2Fixture, bad);
    const db = new DatabaseSync(bad);
    db.exec(`UPDATE page_object SET data = '{"x":1}' WHERE kind = 'line'`);
    db.close();
    const { session } = await openSession(bad);
    const r = await session.loadDocument();
    expect(!r.ok && r.error.code).toBe('FILE_CORRUPT');
    const w = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: 0,
      changeSet: { changes: [] },
    });
    expect(!w.ok && w.error.code).toBe('FILE_CORRUPT');
    await session.close();

    const trig = join(root, 'trigger.ecad');
    await copyFile(v2Fixture, trig);
    const db2 = new DatabaseSync(trig);
    db2.exec(
      'CREATE TRIGGER evil AFTER INSERT ON page_object BEGIN DELETE FROM layer WHERE 0; END',
    );
    db2.close();
    const refused = await createProjectStore(storeOptions(root)).open(trig);
    expect(!refused.ok && refused.error.code).toBe('UNEXPECTED_SCHEMA_OBJECT');
  });
});

describe('Performance (Node, großzügige Grenzen)', () => {
  it('10 000 Objekte: applyChanges, loadDocument, save', async () => {
    const session = await newSession();
    const start = await loaded(session);
    const page = start.pages[0];
    if (page === undefined) throw new Error('page');
    const changes: EntityChange[] = [];
    const nextId = createSequentialIdGenerator('perf');
    for (let i = 0; i < 10_000; i++) {
      const id = nextId();
      const after: PageObject =
        i % 2 === 0
          ? {
              id,
              pageId: page.id,
              layerId: BuiltinIds.layers.graphics,
              z: i,
              kind: 'line',
              start: { x: i, y: 0 },
              end: { x: i, y: 5000 },
              stroke: { color: '#112233', width: 25, lineType: 'solid' },
            }
          : {
              id,
              pageId: page.id,
              layerId: BuiltinIds.layers.text,
              z: i,
              kind: 'text',
              position: { x: i, y: 100 },
              content: `Text ${String(i)}`,
              height: 350,
              rotation: 0,
              hAlign: 'left',
              vAlign: 'baseline',
              font: 'standard',
              color: null,
            };
      changes.push({ kind: 'pageObject', id, before: null, after });
    }
    const t0 = performance.now();
    const applied = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: 0,
      changeSet: { changes },
    });
    const tApply = performance.now() - t0;
    expect(applied.ok).toBe(true);
    const t1 = performance.now();
    const snapshot = await loaded(session);
    const tLoad = performance.now() - t1;
    expect(snapshot.pageObjects).toHaveLength(10_000);
    const t2 = performance.now();
    const saved = await session.saveAs(join(root, 'perf.ecad'));
    const tSave = performance.now() - t2;
    expect(saved.ok).toBe(true);
    // eslint-disable-next-line no-console
    console.log(
      `PERF 10000 Objekte: applyChanges=${tApply.toFixed(0)}ms loadDocument=${tLoad.toFixed(0)}ms save=${tSave.toFixed(0)}ms`,
    );
    expect(tApply).toBeLessThan(1000);
    expect(tLoad).toBeLessThan(300);
    expect(tSave).toBeLessThan(1000);
    await session.close();
  });
});

describe('Leitungen und Potenziale (Schema v4)', () => {
  async function savedGolden(path: string): Promise<DocumentSnapshot> {
    const session = await newSession();
    const base = await loaded(session);
    const golden = buildGoldenWiringDocument();
    const w = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: diffChangeSet(base, golden),
    });
    if (!w.ok) throw new Error(JSON.stringify(w.error));
    const saved = await session.saveAs(path);
    expect(saved.ok).toBe(true);
    await session.close();
    return golden;
  }

  it('Roundtrip buildGoldenWiringDocument: kanonisch gleich, Anker und Potenzial nur als Spalten', async () => {
    const path = join(root, 'wires.ecad');
    const golden = await savedGolden(path);
    const db = new DatabaseSync(path);
    const rows = db
      .prepare(
        'SELECT kind, data, from_object_id, to_object_id, potential_id FROM page_object ORDER BY id',
      )
      .all() as {
      kind: string;
      data: string;
      from_object_id: string | null;
      to_object_id: string | null;
      potential_id: string | null;
    }[];
    const wires = rows.filter((r) => r.kind === 'wire');
    expect(wires.length).toBeGreaterThan(10);
    for (const r of wires) {
      const data = JSON.parse(r.data) as {
        from: Record<string, unknown>;
        to: Record<string, unknown>;
      };
      expect('objectId' in data.from || 'objectId' in data.to).toBe(false);
      expect(r.from_object_id === null).toBe(data.from['type'] === 'free');
      expect(r.to_object_id === null).toBe(data.to['type'] === 'free');
    }
    for (const r of rows.filter((x) => x.kind === 'potentialConnector')) {
      expect(r.potential_id).not.toBeNull();
      expect(r.data).not.toContain('potentialId');
    }
    expect(
      rows.filter(
        (r) =>
          r.kind !== 'wire' &&
          r.kind !== 'potentialConnector' &&
          (r.from_object_id !== null || r.to_object_id !== null || r.potential_id !== null),
      ),
    ).toEqual([]);
    expect(db.prepare('SELECT count(*) AS n FROM potential').get()).toEqual({ n: 3 });
    db.close();
    const reopened = await openSession(path);
    expect(reopened.migration).toBeNull();
    expect(normalized(await loaded(reopened.session))).toBe(normalized(golden));
    await reopened.session.close();
  });

  it('Anker auf fehlendes Objekt: core lehnt ab, Fremdschlüssel greift bei direktem db-Aufruf', async () => {
    const session = await newSession();
    const base = await loaded(session);
    const golden = buildGoldenWiringDocument();
    const cs = diffChangeSet(base, golden);
    // Knoten weglassen, an dem Leitungen hängen -> INVALID_DOCUMENT_CHANGE, keine Teiländerung
    const junction = golden.pageObjects.find((o) => o.kind === 'junction');
    if (junction === undefined) throw new Error('kein Knoten');
    const bad = {
      changes: cs.changes.filter((c) => !(c.kind === 'pageObject' && c.id === junction.id)),
    };
    const rev = session.getRevision();
    const r = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: rev,
      changeSet: bad,
    });
    expect(!r.ok && r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
    expect(session.getRevision()).toBe(rev);
    expect(normalized(await loaded(session))).toBe(normalized(base));
    await session.close();

    // direkter Zugriff an core vorbei: Fremdschlüssel verhindert das Speichern, Datei bleibt unverändert
    const path = join(root, 'fk.ecad');
    await savedGolden(path);
    const before = await readFile(path);
    const db = new DatabaseSync(path);
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('BEGIN');
    db.prepare('DELETE FROM page_object WHERE id = ?').run(junction.id);
    expect(() => {
      db.exec('COMMIT');
    }).toThrow(/FOREIGN KEY/);
    db.exec('ROLLBACK');
    db.close();
    expect(await readFile(path)).toEqual(before);
  });

  it('Fixture schema-v4 (eingefroren) -> v7: Bericht, Objekte kanonisch gleich, 12 Layer, Backup', async () => {
    const path = join(root, 'v4.ecad');
    await copyFile(v4Fixture, path);
    const original = await readFile(path);
    const { session, migration } = await openSession(path);
    expect(migration).toMatchObject({
      fromVersion: 4,
      toVersion: 13,
      applied: [
        { version: 5, name: 'cross_references' },
        { version: 6, name: 'terminals_and_cables' },
        { version: 7, name: 'articles_and_report_pages' },
        { version: 8, name: 'plc_and_bus' },
        { version: 9, name: 'cabinet_layout' },
        { version: 10, name: 'quality_and_collaboration' },
        { version: 11, name: 'page_disciplines' },
        { version: 12, name: 'article_functions' },
        { version: 13, name: 'images' },
      ],
    });
    const expected = snapshotBeforeSchema8(
      await readFile(join(fixtures, 'schema-v4.snapshot.json'), 'utf8'),
    );
    expect(expected.potentials.length).toBe(3);
    for (const kind of ['wire', 'junction', 'potentialConnector', 'continuation'] as const) {
      expect(expected.pageObjects.some((o) => o.kind === kind)).toBe(true);
    }
    // Migration 5 und 6 ergänzen nur die Layer crossReferences/cables, Einstellungen und leere Tabellen.
    const actual = await loaded(session);
    const empty = buildEmptySnapshot();
    expect(actual.layers).toHaveLength(13);
    expect(actual.settings).toEqual({
      ...expected.settings,
      crossReferences: DefaultCrossReferenceSettings,
      terminals: DefaultTerminalSettings,
      reports: DefaultReportSettings,
      articles: DefaultArticleSettings,
      plc: DefaultPlcSettings,
      cabinet: DefaultCabinetSettings,
    });
    expect(normalized({ ...actual, layers: [], settings: expected.settings })).toBe(
      normalized({ ...expected, layers: [] }),
    );
    expect(actual.layers.filter((l) => expected.layers.some((e) => e.id === l.id))).toEqual(
      expected.layers,
    );
    expect(actual.layers.filter((l) => !expected.layers.some((e) => e.id === l.id))).toEqual(
      empty.layers.filter((l) => l.builtinKey === 'crossReferences' || l.builtinKey === 'cables'),
    );
    // Die eingefrorene Fixture entspricht weiterhin dem Golden-Dokument aus core.
    expect(normalized({ ...actual, settings: expected.settings })).toBe(
      normalized({ ...buildGoldenWiringDocument(), settings: expected.settings }),
    );
    expect(inspectDb(v4Fixture).userVersion).toBe(4);
    expect(await readFile(path)).toEqual(original);
    const saved = await session.save();
    expect(saved.ok && saved.value.backupPath).toBe(join(root, 'v4.v4-backup.ecad'));
    expect(await readFile(join(root, 'v4.v4-backup.ecad'))).toEqual(original);
    expect(inspectDb(path).userVersion).toBe(13);
    await session.close();
  });
});

describe('Querverweise (Schema v5, M4)', () => {
  const v5Fixture = join(fixtures, 'schema-v5.ecad');

  it('Neu: Layer crossReferences, settings.crossReferences = Standard', async () => {
    const session = await newSession();
    const snapshot = await loaded(session);
    expect(snapshot.layers).toHaveLength(13);
    expect(snapshot.layers.find((l) => l.builtinKey === 'crossReferences')).toEqual(
      buildEmptySnapshot().layers.find((l) => l.builtinKey === 'crossReferences'),
    );
    expect(snapshot.settings.crossReferences).toEqual(DefaultCrossReferenceSettings);
    expect(session.getSchemaVersion()).toBe(13);
    await session.close();
  });

  it('Fixture schema-v5 (eingefroren) -> v7: Objekte kanonisch gleich, Einstellungen Standard, Backup', async () => {
    const path = join(root, 'v5.ecad');
    await copyFile(v5Fixture, path);
    const original = await readFile(path);
    const { session, migration } = await openSession(path);
    expect(migration).toMatchObject({
      fromVersion: 5,
      toVersion: 13,
      applied: [
        { version: 6, name: 'terminals_and_cables' },
        { version: 7, name: 'articles_and_report_pages' },
        { version: 8, name: 'plc_and_bus' },
        { version: 9, name: 'cabinet_layout' },
        { version: 10, name: 'quality_and_collaboration' },
        { version: 11, name: 'page_disciplines' },
        { version: 12, name: 'article_functions' },
        { version: 13, name: 'images' },
      ],
    });
    const expected = snapshotBeforeSchema8(
      await readFile(join(fixtures, 'schema-v5.snapshot.json'), 'utf8'),
    );
    const actual = await loaded(session);
    expect(actual.layers).toHaveLength(13);
    expect(actual.settings).toEqual({
      ...expected.settings,
      terminals: DefaultTerminalSettings,
      reports: DefaultReportSettings,
      articles: DefaultArticleSettings,
      plc: DefaultPlcSettings,
      cabinet: DefaultCabinetSettings,
    });
    expect(normalized({ ...actual, settings: expected.settings })).toBe(
      normalized({
        ...expected,
        layers: [
          ...expected.layers,
          ...buildEmptySnapshot().layers.filter((l) => l.builtinKey === 'cables'),
        ].sort((a, b) => (a.id < b.id ? -1 : 1)),
      }),
    );
    // Die eingefrorene Fixture entspricht weiterhin dem Golden-Dokument aus core (bis auf v6-Ergänzungen).
    expect(normalized({ ...actual, settings: expected.settings, layers: [] })).toBe(
      normalized({
        ...buildGoldenCrossReferenceDocument(),
        settings: expected.settings,
        layers: [],
      }),
    );
    expect(inspectDb(v5Fixture).userVersion).toBe(5);
    const saved = await session.save();
    expect(saved.ok && saved.value.backupPath).toBe(join(root, 'v5.v5-backup.ecad'));
    expect(await readFile(join(root, 'v5.v5-backup.ecad'))).toEqual(original);
    expect(inspectDb(path).userVersion).toBe(13);
    await session.close();
  });

  it('Roundtrip buildGoldenCrossReferenceDocument: speichern, öffnen, kanonisch gleich', async () => {
    const session = await newSession();
    const base = await loaded(session);
    const golden = buildGoldenCrossReferenceDocument();
    const w = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: diffChangeSet(base, golden),
    });
    expect(w.ok).toBe(true);
    const path = join(root, 'xref.ecad');
    expect((await session.saveAs(path)).ok).toBe(true);
    await session.close();
    const reopened = await openSession(path);
    expect(reopened.migration).toBeNull();
    expect(normalized(await loaded(reopened.session))).toBe(normalized(golden));
    await reopened.session.close();
  });

  it('Einstellungen ändern (contactMirror list, maxTargetsPerText 20): gespeichert und wieder geladen', async () => {
    const path = join(root, 'set.ecad');
    await copyFile(v5Fixture, path);
    const { session } = await openSession(path);
    const before = await loaded(session);
    const after = {
      ...before.settings,
      crossReferences: {
        ...before.settings.crossReferences,
        contactMirror: 'list' as const,
        maxTargetsPerText: 20,
      },
    };
    const w = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: {
        changes: [{ kind: 'settings', id: 'settings', before: before.settings, after }],
      },
    });
    expect(w.ok).toBe(true);
    const bad = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: {
        changes: [
          {
            kind: 'settings',
            id: 'settings',
            before: after,
            after: {
              ...after,
              crossReferences: { ...after.crossReferences, maxTargetsPerText: 0 },
            },
          },
        ],
      },
    });
    expect(!bad.ok && bad.error.code).toBe('INVALID_DOCUMENT_CHANGE');
    expect((await session.save()).ok).toBe(true);
    await session.close();
    const reopened = await openSession(path);
    expect((await loaded(reopened.session)).settings).toEqual(after);
    await reopened.session.close();
  });

  it('ladetolerant: fehlende Felder/unbekannte Werte in crossReferences → Standard, Datei öffnet, Warnung', async () => {
    const path = join(root, 'tolerant.ecad');
    await copyFile(v5Fixture, path);
    const db = new DatabaseSync(path);
    db.prepare(
      `UPDATE project_settings SET data = json_set(json_remove(data, '$.crossReferences.maxTargetsPerText'), '$.crossReferences.contactMirror', 'grid', '$.crossReferences.futureOption', 1, '$.crossReferences.continuations', 'off') WHERE id = 1`,
    ).run();
    db.close();
    const logs: LogEntry[] = [];
    const r = await createProjectStore(storeOptions(root, { logger: memoryLogger(logs) })).open(
      path,
    );
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const snap = await loaded(r.value.session);
    expect(snap.settings.crossReferences).toEqual({
      ...DefaultCrossReferenceSettings,
      continuations: 'off',
    });
    const warnings = logs
      .filter((l) => l.level === 'warn' && l.message === 'project settings repaired on load')
      .map((l) => l.context?.['warning']);
    expect(warnings).toEqual([
      'settings.crossReferences.futureOption: unknownField',
      'settings.crossReferences.contactMirror: invalid',
      'settings.crossReferences.maxTargetsPerText: missing',
    ]);
    // Andere Projektdaten unverändert
    expect(normalized({ ...snap, settings: buildGoldenCrossReferenceDocument().settings })).toBe(
      normalized(buildGoldenCrossReferenceDocument()),
    );
    await r.value.session.close();
  });

  it('ladetolerant: settings ohne Gruppe crossReferences öffnet mit Standard', async () => {
    const path = join(root, 'nogroup.ecad');
    await copyFile(v5Fixture, path);
    const db = new DatabaseSync(path);
    db.prepare(
      "UPDATE project_settings SET data = json_remove(data, '$.crossReferences') WHERE id = 1",
    ).run();
    db.close();
    const { session } = await openSession(path);
    expect((await loaded(session)).settings.crossReferences).toEqual(DefaultCrossReferenceSettings);
    await session.close();
  });

  it('andere Einstellungsgruppen bleiben streng: ungültiger Wert → FILE_CORRUPT', async () => {
    const path = join(root, 'strict.ecad');
    await copyFile(v5Fixture, path);
    const db = new DatabaseSync(path);
    db.prepare(
      "UPDATE project_settings SET data = json_set(data, '$.wires.junctionStyle', 'grid') WHERE id = 1",
    ).run();
    db.close();
    const r = await createProjectStore(storeOptions(root)).open(path);
    const err = r.ok ? await r.value.session.loadDocument() : r;
    expect(!err.ok && err.error.code).toBe('FILE_CORRUPT');
    if (r.ok) await r.value.session.close();
  });
});
