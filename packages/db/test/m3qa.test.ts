import { copyFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  PotentialPresets,
  buildNetlist,
  canonicalJson,
  computeConnectivity,
  createDeviceDesignationFormatter,
  createDocumentEditor,
  createDocumentState,
  createPage,
  drawWire,
  getAnchorCandidates,
  placeContinuation,
  placePotentialConnector,
  placeSymbol,
  serializeNetlist,
  toDocumentSnapshot,
  type ChangeSet,
  type CircuitSchematicFixture,
  type Command,
  type DocumentEditor,
  type DocumentSnapshot,
  type DocumentState,
  type EntityChange,
  type EntityId,
  type ProjectDocumentSession,
  type SymbolInstanceObject,
  type WireObject,
} from '@ecad/core';
import {
  buildCircuitDocument,
  buildGoldenWiringDocument,
  createRng,
  createSequentialIdGenerator,
  testSymbols,
} from '@ecad/core/test-support';
import { builtinLibrary } from '../../symbols/src/index';
import motorStarterDevices from '../../core/test/fixtures/circuits/motor-starter.devices.json';
import motorStarterSchematic from '../../core/test/fixtures/circuits/motor-starter.schematic.json';
import { librarySource } from '../../core/test/m2helpers';
import { randomCommand } from '../../core/test/m3randomCommands';
import { CURRENT_SCHEMA_VERSION, createProjectStore } from '../src/index';
import { inspectDb, makeTempDir, removeDir, storeOptions } from './helpers';

/**
 * M3-Gesamtabnahme (T10), Robustheit über die Persistenz:
 * 1. Zufallsfolgen aus M1/M2/M3-Befehlen → applyChanges → speichern → öffnen → loadDocument: Zustand
 *    kanonisch gleich, Netzliste bytegleich, Netzliste unabhängig von den IDs (Neuvergabe aller IDs).
 * 2. Dateien der Schemata v1/v2/v3 → v4: Leitungen, Knoten und Verbinder auf den neuen Layern anlegen,
 *    speichern, ohne Migration wieder öffnen, verlustfrei samt Netzliste.
 */

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');

let root: string;
/** Offene Sitzungen; nach einem Fehlschlag sonst gesperrte Dateien beim Aufräumen (Windows). */
const open: ProjectDocumentSession[] = [];
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  for (const s of open.splice(0)) await s.close().catch(() => undefined);
  await removeDir(root);
});

function normalized(snapshot: DocumentSnapshot): string {
  return canonicalJson({ ...snapshot, sessionId: '', revision: 0 });
}

function stateNormalized(state: DocumentState): string {
  return normalized(toDocumentSnapshot(state, '', 0));
}

function netlistText(state: DocumentState): string {
  return serializeNetlist(
    buildNetlist({
      state,
      connectivity: computeConnectivity(state),
      formatDevice: createDeviceDesignationFormatter(
        state.structureNodes,
        state.settings.designationStyle,
      ),
    }),
  );
}

function stateOf(snapshot: DocumentSnapshot): DocumentState {
  const r = createDocumentState(snapshot);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

async function loaded(session: ProjectDocumentSession): Promise<DocumentSnapshot> {
  const r = await session.loadDocument();
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

async function apply(session: ProjectDocumentSession, changeSet: ChangeSet): Promise<void> {
  const r = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet,
  });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
}

async function reopen(
  path: string,
): Promise<{ session: ProjectDocumentSession; migrated: boolean }> {
  const r = await createProjectStore(storeOptions(root)).open(path);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  open.push(r.value.session);
  return { session: r.value.session, migrated: r.value.migration !== null };
}

/** Alle Entitäten von `target`, die in `base` fehlen oder abweichen, als ChangeSet. */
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

/**
 * Schnappschuss mit neu vergebenen IDs (umgekehrte Reihenfolge, damit sich auch die ID-Sortierung
 * ändert). Mitgelieferte IDs (Layer, Vorlage) bleiben.
 */
function renewIds(
  state: DocumentState,
  prefix: string,
): { state: DocumentState; map: Map<string, string> } {
  const snap = toDocumentSnapshot(state, 's', 0);
  const old = [
    ...snap.pages,
    ...snap.pageObjects,
    ...snap.devices,
    ...snap.projectSymbols,
    ...snap.potentials,
    ...snap.structureNodes,
  ].map((e) => e.id);
  const gen = createSequentialIdGenerator(prefix);
  const fresh = old.map(() => gen()).reverse();
  const map = new Map(old.map((id, i) => [id, fresh[i] ?? id]));
  const re = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
  const next = JSON.parse(
    JSON.stringify(snap).replace(re, (id) => map.get(id) ?? id),
  ) as DocumentSnapshot;
  const byId = <T extends { readonly id: string }>(xs: readonly T[]): T[] =>
    [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    map,
    state: stateOf({
      ...next,
      pages: byId(next.pages),
      pageObjects: byId(next.pageObjects),
      devices: byId(next.devices),
      projectSymbols: byId(next.projectSymbols),
      potentials: byId(next.potentials),
      structureNodes: byId(next.structureNodes),
    }),
  };
}

/**
 * Symbole ohne Betriebsmittel und ohne Anschlussbezeichnung stehen in der Netzliste mit `#<ID>` (ADR 0020,
 * es gibt kein anderes Merkmal). Für den ID-unabhängigen Vergleich werden diese IDs zurückübersetzt.
 */
function mapBack(text: string, map: Map<string, string>): string {
  const back = new Map([...map].map(([a, b]) => [b, a]));
  return text.replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
    (id) => back.get(id) ?? id,
  );
}

function motorStarter(): DocumentSnapshot {
  const r = buildCircuitDocument({
    devices: motorStarterDevices,
    schematic: motorStarterSchematic as unknown as CircuitSchematicFixture,
    symbolByKey: (key) => builtinLibrary.symbols.find((s) => s.key === key),
    libraryId: builtinLibrary.libraryId,
    libraryVersion: builtinLibrary.version,
    connectionGrid: builtinLibrary.connectionGrid,
  });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return toDocumentSnapshot(r.value, '', 0);
}

describe('Zufallsfolgen M1/M2/M3 über Speichern/Laden (T10)', () => {
  const starts: readonly (readonly [string, () => DocumentSnapshot])[] = [
    ['Golden-Leitungsdokument', () => buildGoldenWiringDocument()],
    ['Motorstarter', motorStarter],
  ];
  for (const [name, start] of starts) {
    it(`${name}: 3 × 60 Commands, nach jeder Folge speichern/öffnen → Zustand und Netzliste gleich, ID-unabhängig`, async () => {
      const created = await createProjectStore(storeOptions(root)).createNew({ name });
      if (!created.ok) throw new Error(JSON.stringify(created.error));
      let session = created.value;
      open.push(session);
      const base = await loaded(session);
      await apply(session, diffChangeSet(base, { ...start(), sessionId: base.sessionId }));
      const path = join(root, `${name}.ecad`);
      const savedAs = await session.saveAs(path);
      expect(savedAs.ok).toBe(true);

      const rng = createRng(20_261_220 + name.length);
      let executed = 0;
      for (let round = 0; round < 3; round++) {
        const editor: DocumentEditor = createDocumentEditor(stateOf(await loaded(session)), {
          generateId: createSequentialIdGenerator(`m3qa-${name}-${String(round)}`),
          now: () => 0,
        });
        const committed: ChangeSet[] = [];
        const off = editor.onCommitted((e) => {
          committed.push(e.changeSet);
        });
        for (let i = 0; i < 60; i++) {
          const r = editor.execute(randomCommand(rng, editor.getState()));
          if (r.ok && r.value.changes.length > 0) executed++;
        }
        off();
        // Undo eines Teils: auch die Undo-ChangeSets gehen in die Datei
        for (let k = 0; k < 5 && editor.canUndo(); k++) {
          const r = editor.undo();
          if (r.ok && r.value !== null) committed.push(r.value);
        }
        for (const cs of committed) await apply(session, cs);
        const state = editor.getState();
        const expectedState = stateNormalized(state);
        const expectedNetlist = netlistText(state);

        const saved = await session.save();
        expect(saved.ok).toBe(true);
        await session.close();
        const opened = await reopen(path);
        expect(opened.migrated).toBe(false);
        session = opened.session;
        const reloaded = stateOf(await loaded(session));
        expect(stateNormalized(reloaded), `${name} Runde ${String(round)}`).toBe(expectedState);
        expect(netlistText(reloaded)).toBe(expectedNetlist);

        // ID-unabhängig: dieselbe Schaltung mit anderen IDs ergibt dieselbe Netzliste
        const renewed = renewIds(reloaded, `renew-${name}-${String(round)}`);
        expect(mapBack(netlistText(renewed.state), renewed.map)).toBe(expectedNetlist);
      }
      expect(executed).toBeGreaterThan(60);
      const db = new DatabaseSync(path, { readOnly: true });
      const orphan = db
        .prepare(
          `SELECT count(*) AS n FROM page_object w WHERE
             (w.from_object_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM page_object o WHERE o.id = w.from_object_id))
          OR (w.to_object_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM page_object o WHERE o.id = w.to_object_id))
          OR (w.potential_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM potential p WHERE p.id = w.potential_id))`,
        )
        .get() as { n: number };
      const fk = db.prepare('PRAGMA foreign_key_check').all();
      db.close();
      expect(orphan.n).toBe(0);
      expect(fk).toEqual([]);
      await session.close();
    });
  }
});

/** Leitungen, Knoten und Verbinder per Commands auf der ersten Schaltplanseite anlegen. */
function wireUp(editor: DocumentEditor): void {
  const run = (cmd: Command): void => {
    const r = editor.execute(cmd);
    if (!r.ok) throw new Error(`${cmd.labelKey}: ${JSON.stringify(r.error)}`);
  };
  const schematicPage = (): EntityId | undefined =>
    [...editor.getState().pages.values()]
      .filter((p) => p.kind === 'schematic')
      .sort((a, b) => a.number - b.number)[0]?.id;
  if (schematicPage() === undefined) run(createPage({ title: 'Leitungen' }));
  const pageId = schematicPage();
  if (pageId === undefined) throw new Error('keine Seite');
  for (const [x, y] of [
    [36_000, 4000],
    [36_000, 12_000],
    [40_000, 8000],
  ] as const) {
    run(
      placeSymbol({
        pageId,
        source: librarySource(testSymbols.contactNO),
        placement: { position: { x, y }, rotation: 0, mirrored: false },
        device: { type: 'new' },
      }),
    );
  }
  const state = editor.getState();
  const placed = [...state.pageObjects.values()]
    .filter((o): o is SymbolInstanceObject => o.kind === 'symbol' && o.pageId === pageId)
    .filter((o) => o.position.x >= 36_000);
  const ends = (o: SymbolInstanceObject) =>
    [...getAnchorCandidates(state, o.id)].sort((a, b) => a.position.y - b.position.y);
  const [a, b, c] = placed.sort(
    (p, q) => p.position.x - q.position.x || p.position.y - q.position.y,
  );
  if (a === undefined || b === undefined || c === undefined) throw new Error('Symbole fehlen');
  const aBottom = ends(a).at(-1);
  const bTop = ends(b)[0];
  const cTop = ends(c)[0];
  const aTop = ends(a)[0];
  if (aBottom === undefined || bTop === undefined || cTop === undefined || aTop === undefined)
    throw new Error('Anschlüsse fehlen');
  run(
    drawWire({
      pageId,
      from: aBottom.end,
      to: bTop.end,
      attributes: { color: 'BK', crossSection: 1500 },
    }),
  );
  const wire = [...editor.getState().pageObjects.values()].find(
    (o): o is WireObject => o.kind === 'wire' && o.pageId === pageId,
  );
  if (wire === undefined) throw new Error('Leitung fehlt');
  // Abzweig von C auf die Leitungsmitte → Knoten
  run(
    drawWire({
      pageId,
      from: cTop.end,
      to: { type: 'onWire', wireId: wire.id, point: { x: 36_000, y: 9600 } },
    }),
  );
  const l1 = PotentialPresets.find((p) => p.name === 'L1');
  if (l1 === undefined) throw new Error('Vorlage L1 fehlt');
  run(
    placePotentialConnector({
      pageId,
      position: { x: 36_000, y: 1600 },
      direction: 'down',
      potential: { type: 'new', definition: l1 },
    }),
  );
  run(
    placeContinuation({ pageId, position: { x: 44_000, y: 1600 }, direction: 'down', name: 'X9' }),
  );
  const now = editor.getState();
  const connectorEnd = (kind: 'potentialConnector' | 'continuation') => {
    const o = [...now.pageObjects.values()].find((x) => x.kind === kind && x.pageId === pageId);
    if (o === undefined) throw new Error(`${kind} fehlt`);
    const anchor = getAnchorCandidates(now, o.id)[0];
    if (anchor === undefined) throw new Error(`${kind} ohne Anker`);
    return anchor.end;
  };
  run(drawWire({ pageId, from: connectorEnd('potentialConnector'), to: aTop.end }));
  run(
    drawWire({
      pageId,
      from: connectorEnd('continuation'),
      to: { type: 'free', point: { x: 44_000, y: 6000 } },
    }),
  );
}

describe('Migration v1/v2/v3 → aktuell mit Leitungs-Layern (T10)', () => {
  for (const version of [1, 2, 3] as const) {
    it(`schema-v${String(version)}: migrieren, verdrahten, speichern, ohne Migration öffnen → verlustfrei samt Netzliste`, async () => {
      const path = join(root, `v${String(version)}.ecad`);
      const fixture = join(fixtures, `schema-v${String(version)}.ecad`);
      await copyFile(fixture, path);
      const original = await readFile(path);
      const first = await reopen(path);
      expect(first.migrated).toBe(true);
      let session = first.session;
      const before = await loaded(session);
      const editor = createDocumentEditor(stateOf(before), {
        generateId: createSequentialIdGenerator(`m3qa-v${String(version)}`),
        now: () => 0,
      });
      const committed: ChangeSet[] = [];
      editor.onCommitted((e) => {
        committed.push(e.changeSet);
      });
      wireUp(editor);
      for (const cs of committed) await apply(session, cs);
      const state = editor.getState();
      const wires = [...state.pageObjects.values()].filter((o) => o.kind === 'wire');
      expect(wires.length).toBe(5);
      expect(wires.every((w) => w.layerId === BuiltinIds.layers.wires)).toBe(true);
      expect(
        [...state.pageObjects.values()]
          .filter((o) => o.kind === 'potentialConnector' || o.kind === 'continuation')
          .every((o) => o.layerId === BuiltinIds.layers.connectors),
      ).toBe(true);
      const netlist = netlistText(state);
      expect(netlist).toContain('"L1"');
      expect(netlist).toContain('"X9"');

      const saved = await session.save();
      expect(saved.ok && saved.value.backupPath).toBe(
        join(root, `v${String(version)}.v${String(version)}-backup.ecad`),
      );
      expect(await readFile(saved.ok ? (saved.value.backupPath ?? '') : '')).toEqual(original);
      await session.close();
      expect(inspectDb(path).userVersion).toBe(CURRENT_SCHEMA_VERSION);

      // Anker und Potenzial als Spalten auf den mitgelieferten Layern
      const db = new DatabaseSync(path, { readOnly: true });
      const rows = db
        .prepare(
          "SELECT kind, layer_id, from_object_id, to_object_id, potential_id, data FROM page_object WHERE kind IN ('wire','junction','potentialConnector','continuation')",
        )
        .all() as {
        kind: string;
        layer_id: string;
        from_object_id: string | null;
        to_object_id: string | null;
        potential_id: string | null;
        data: string;
      }[];
      const fk = db.prepare('PRAGMA foreign_key_check').all();
      db.close();
      expect(fk).toEqual([]);
      expect(rows.filter((r) => r.kind === 'junction')).toHaveLength(1);
      for (const r of rows) {
        if (r.kind === 'wire') {
          expect(r.layer_id).toBe(BuiltinIds.layers.wires);
          expect(r.from_object_id).not.toBeNull();
          expect(r.data).not.toContain('objectId');
        }
        if (r.kind === 'potentialConnector') {
          expect(r.potential_id).not.toBeNull();
          expect(r.data).not.toContain('potentialId');
        }
      }
      // freies Ende → keine Spalte
      expect(rows.filter((r) => r.kind === 'wire' && r.to_object_id === null)).toHaveLength(1);

      const second = await reopen(path);
      expect(second.migrated).toBe(false);
      session = second.session;
      const reloaded = stateOf(await loaded(session));
      expect(stateNormalized(reloaded)).toBe(stateNormalized(state));
      expect(netlistText(reloaded)).toBe(netlist);
      // Altbestand unverändert
      const after = toDocumentSnapshot(reloaded, '', 0);
      for (const o of before.pageObjects) {
        expect(after.pageObjects.find((x) => x.id === o.id)).toEqual(o);
      }
      expect(after.layers.filter((l) => before.layers.some((b) => b.id === l.id))).toEqual(
        before.layers,
      );
      await session.close();
    });
  }
});
