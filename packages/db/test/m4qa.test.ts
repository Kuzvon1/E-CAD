import { copyFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  DefaultCrossReferenceSettings,
  assignDevice,
  canonicalJson,
  computeCrossReferences,
  createDocumentEditor,
  createDocumentState,
  createPage,
  deleteObjects,
  moveObjects,
  placeContinuation,
  placeSymbol,
  setMainSymbol,
  toDocumentSnapshot,
  transformObjects,
  updateConnector,
  updatePage,
  updateSettings,
  updateSymbolInstance,
  type ChangeSet,
  type Command,
  type CrossReferenceModel,
  type DocumentEditor,
  type DocumentSnapshot,
  type DocumentState,
  type EntityChange,
  type EntityId,
  type ProjectDocumentSession,
  type SymbolInstanceObject,
} from '@ecad/core';
import {
  buildGoldenCrossReferenceDocument,
  createRng,
  createSequentialIdGenerator,
  testSymbols,
  type Rng,
} from '@ecad/core/test-support';
import { librarySource } from '../../core/test/m2helpers';
import { randomCommand } from '../../core/test/m3randomCommands';
import { CURRENT_SCHEMA_VERSION, createProjectStore } from '../src/index';
import { inspectDb, makeTempDir, removeDir, storeOptions } from './helpers';

/**
 * M4-Gesamtabnahme (T8), Querverweise über die Persistenz:
 * 1. Zufallsfolgen aus Querverweis-Commands (Zuordnen, Hauptdarstellung, Verschieben, Umbenennen von
 *    Unterbrechungsstellen, Seitennummern/Vorlagen, Einstellungen, reservierte `textPlacements`) und
 *    M1–M3-Commands → speichern → öffnen: Zustand kanonisch gleich, Querverweismodell gleich.
 * 2. Dateien der Schemata v1–v4 → v5: Spule und Kontakte über Seiten anlegen, Querverweise prüfen,
 *    speichern, ohne Migration öffnen, Modell gleich.
 */

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');

let root: string;
const open: ProjectDocumentSession[] = [];
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  for (const s of open.splice(0)) await s.close().catch(() => undefined);
  await removeDir(root);
});

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function normalized(state: DocumentState): string {
  return canonicalJson({ ...toDocumentSnapshot(state, '', 0), sessionId: '', revision: 0 });
}

/** Vergleichbare Form des Querverweismodells (Anzeige und Ort je Seitenobjekt, Gruppen sortiert). */
function modelText(model: CrossReferenceModel, state: DocumentState): string {
  const sorted = <K extends string, V>(m: ReadonlyMap<K, V>): [K, V][] =>
    [...m.entries()].sort((a, b) => cmp(a[0], b[0]));
  const ids = [...state.pageObjects.keys()].sort(cmp);
  return JSON.stringify({
    pathLayouts: sorted(model.pathLayouts),
    devices: sorted(model.devices),
    continuations: sorted(model.continuations),
    potentialConnectors: sorted(model.potentialConnectors),
    refs: ids.map((id) => [id, model.getLocation(id) ?? null, model.getObjectReferences(id)]),
  });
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

/** Querverweis-relevante Commands (wie core property.test.ts, ergänzt um reservierte Platzierungen). */
function xrefCommand(rng: Rng, state: DocumentState): Command {
  const pages = [...state.pages.keys()].sort(cmp);
  const page = rng.pick(pages);
  const objects = [...state.pageObjects.values()].sort((a, b) => cmp(a.id, b.id));
  const symbols = objects.filter((o): o is SymbolInstanceObject => o.kind === 'symbol');
  const connectors = objects.filter(
    (o) => o.kind === 'continuation' || o.kind === 'potentialConnector',
  );
  const devices = [...state.devices.keys()].sort(cmp);
  const projectSymbols = [...state.projectSymbols.keys()].sort(cmp);
  const point = () => ({ x: rng.int(0, 100) * 400, y: rng.int(0, 70) * 400 });
  const noop = deleteObjects([]);
  switch (rng.int(0, 12)) {
    case 0:
      return symbols.length > 0 && devices.length > 0
        ? assignDevice([rng.pick(symbols).id], { type: 'existing', deviceId: rng.pick(devices) })
        : noop;
    case 1:
      return symbols.length > 0 ? setMainSymbol(rng.pick(symbols).id) : noop;
    case 2: {
      if (symbols.length === 0) return noop;
      const s = rng.pick(symbols);
      const key = rng.pick(['crossReference', 'contactMirror'] as const);
      return updateSymbolInstance(s.id, {
        textPlacements: {
          ...s.textPlacements,
          [key]: {
            offset: { x: rng.int(-5, 5) * 100, y: rng.int(-5, 5) * 100 },
            visible: rng.bool(0.8),
          },
        },
      });
    }
    case 3:
    case 4:
      return placeSymbol({
        pageId: page,
        source: { type: 'project', projectSymbolId: rng.pick(projectSymbols) },
        placement: {
          position: point(),
          rotation: rng.pick([0, 90_000, 180_000, 270_000] as const),
          mirrored: rng.bool(),
        },
        device:
          devices.length > 0 && rng.bool(0.8)
            ? { type: 'existing', deviceId: rng.pick(devices) }
            : { type: 'new' },
      });
    case 5:
      return symbols.length + connectors.length > 0
        ? moveObjects(
            [rng.pick([...symbols, ...connectors]).id],
            rng.int(-20, 20) * 400,
            rng.int(-5, 5) * 400,
          )
        : noop;
    case 6: {
      const conts = connectors.filter((o) => o.kind === 'continuation');
      return conts.length > 0
        ? updateConnector(rng.pick(conts).id, { name: `X${String(rng.int(1, 3))}` })
        : placeContinuation({ pageId: page, position: point(), direction: 'left', name: 'X1' });
    }
    case 7:
      return placeContinuation({
        pageId: page,
        position: point(),
        direction: rng.pick(['up', 'right', 'down', 'left'] as const),
        name: `X${String(rng.int(1, 3))}`,
      });
    case 8:
      return updatePage(page, { number: rng.int(1, 30) });
    case 9: {
      const templates = [...state.titleBlockTemplates.keys()].sort(cmp);
      return updatePage(page, { templateId: rng.pick(templates) });
    }
    case 10:
      return updateSettings({
        crossReferences: {
          ...state.settings.crossReferences,
          contactMirror: rng.pick(['table', 'list', 'off'] as const),
          maxTargetsPerText: rng.int(1, 5),
          contactMirrorConnectionNames: rng.bool(),
        },
      });
    case 11:
      return symbols.length > 0
        ? transformObjects({
            objectIds: [rng.pick(symbols).id],
            pivot: point(),
            operation: rng.bool()
              ? { type: 'rotate', quarterTurns: rng.pick([1, 2, 3] as const) }
              : { type: 'mirror', axis: 'vertical' },
          })
        : createPage({});
    default:
      return symbols.length > 0 ? deleteObjects([rng.pick(symbols).id]) : noop;
  }
}

describe('Zufallsfolgen mit Querverweisen über Speichern/Laden (M4 T8)', () => {
  it('Golden-Querverweisdokument: 4 × 50 Commands, nach jeder Folge speichern/öffnen → Zustand und Querverweise gleich', async () => {
    const created = await createProjectStore(storeOptions(root)).createNew({ name: 'xref' });
    if (!created.ok) throw new Error(JSON.stringify(created.error));
    let session = created.value;
    open.push(session);
    const base = await loaded(session);
    await apply(
      session,
      diffChangeSet(base, { ...buildGoldenCrossReferenceDocument(), sessionId: base.sessionId }),
    );
    const path = join(root, 'xref.ecad');
    expect((await session.saveAs(path)).ok).toBe(true);

    const rng = createRng(20_261_220_8);
    let executed = 0;
    let reserved = 0;
    for (let round = 0; round < 4; round++) {
      const editor: DocumentEditor = createDocumentEditor(stateOf(await loaded(session)), {
        generateId: createSequentialIdGenerator(`m4qa-${String(round)}`),
        now: () => 0,
      });
      const committed: ChangeSet[] = [];
      const off = editor.onCommitted((e) => {
        committed.push(e.changeSet);
      });
      for (let i = 0; i < 50; i++) {
        const state = editor.getState();
        const cmd = rng.bool(0.7) ? xrefCommand(rng, state) : randomCommand(rng, state);
        const r = editor.execute(cmd);
        if (r.ok && r.value.changes.length > 0) executed++;
      }
      off();
      for (let k = 0; k < 4 && editor.canUndo(); k++) {
        const r = editor.undo();
        if (r.ok && r.value !== null) committed.push(r.value);
      }
      for (const cs of committed) await apply(session, cs);
      const state = editor.getState();
      reserved += [...state.pageObjects.values()].filter(
        (o) =>
          o.kind === 'symbol' &&
          (o.textPlacements['contactMirror'] !== undefined ||
            o.textPlacements['crossReference'] !== undefined),
      ).length;
      const expectedState = normalized(state);
      const expectedModel = modelText(computeCrossReferences(state), state);

      expect((await session.save()).ok).toBe(true);
      await session.close();
      const opened = await reopen(path);
      expect(opened.migrated).toBe(false);
      session = opened.session;
      const reloaded = stateOf(await loaded(session));
      expect(normalized(reloaded), `Runde ${String(round)}`).toBe(expectedState);
      expect(modelText(computeCrossReferences(reloaded), reloaded), `Runde ${String(round)}`).toBe(
        expectedModel,
      );
    }
    expect(executed).toBeGreaterThan(100);
    // reservierte Platzierungen (crossReference/contactMirror) kamen vor und überlebten die Datei
    expect(reserved).toBeGreaterThan(0);
    await session.close();
  });
});

/** Seiten 3, 5, 7 mit Spule (Seite 3) und Schließer (5) / Öffner (7) desselben Betriebsmittels. */
function coilWithContacts(editor: DocumentEditor): {
  coil: EntityId;
  no: EntityId;
  nc: EntityId;
} {
  const run = (cmd: Command): void => {
    const r = editor.execute(cmd);
    if (!r.ok) throw new Error(`${cmd.labelKey}: ${JSON.stringify(r.error)}`);
  };
  const pageNo = (n: number): EntityId => {
    const p = [...editor.getState().pages.values()].find(
      (x) => x.number === n && x.functionNodeId === null && x.locationNodeId === null,
    );
    if (p === undefined) throw new Error(`Seite ${String(n)} fehlt`);
    return p.id;
  };
  const existing = new Set(
    [...editor.getState().pages.values()]
      .filter((p) => p.functionNodeId === null && p.locationNodeId === null)
      .map((p) => p.number),
  );
  for (const n of [3, 5, 7])
    if (!existing.has(n)) run(createPage({ number: n, title: `S${String(n)}` }));
  const place = (
    sym: Parameters<typeof librarySource>[0],
    page: number,
    x: number,
    device: EntityId | null,
  ) => {
    run(
      placeSymbol({
        pageId: pageNo(page),
        source: librarySource(sym),
        placement: { position: { x, y: 20_000 }, rotation: 0, mirrored: false },
        device: device === null ? { type: 'new' } : { type: 'existing', deviceId: device },
      }),
    );
    const placed = [...editor.getState().pageObjects.values()].filter(
      (o): o is SymbolInstanceObject =>
        o.kind === 'symbol' &&
        o.pageId === pageNo(page) &&
        o.position.x === x &&
        o.position.y === 20_000,
    );
    const last = placed.at(-1);
    if (last === undefined) throw new Error('Symbol fehlt');
    return last;
  };
  const coil = place(testSymbols.coil, 3, 9_200, null);
  const deviceId = coil.deviceId;
  if (deviceId === null) throw new Error('Spule ohne Betriebsmittel');
  const no = place(testSymbols.contactNO, 5, 14_000, deviceId);
  const nc = place(testSymbols.contactNC, 7, 4_000, deviceId);
  return { coil: coil.id, no: no.id, nc: nc.id };
}

describe('Migration v1–v4 → v5 mit Querverweisen (M4 T8)', () => {
  for (const version of [1, 2, 3, 4] as const) {
    it(`schema-v${String(version)}: migrieren, Spule/Kontakte über Seiten, speichern, ohne Migration öffnen → Querverweise gleich`, async () => {
      const path = join(root, `v${String(version)}.ecad`);
      await copyFile(join(fixtures, `schema-v${String(version)}.ecad`), path);
      const first = await reopen(path);
      expect(first.migrated).toBe(true);
      let session = first.session;
      const before = await loaded(session);
      // Migration 5: Layer und Einstellungen (Standard), sonst nichts
      expect(before.layers.some((l) => l.id === BuiltinIds.layers.crossReferences)).toBe(true);
      expect(before.settings.crossReferences).toEqual(DefaultCrossReferenceSettings);
      const editor = createDocumentEditor(stateOf(before), {
        generateId: createSequentialIdGenerator(`m4qa-v${String(version)}`),
        now: () => 0,
      });
      // Altbestand: Querverweise berechenbar, kein Objekt liegt auf dem Layer crossReferences
      const oldModel = computeCrossReferences(editor.getState());
      expect(
        [...editor.getState().pageObjects.values()].some(
          (o) => o.layerId === BuiltinIds.layers.crossReferences,
        ),
      ).toBe(false);
      expect(oldModel.pathLayouts.size).toBe(editor.getState().pages.size);
      const committed: ChangeSet[] = [];
      editor.onCommitted((e) => {
        committed.push(e.changeSet);
      });
      const ids = coilWithContacts(editor);
      for (const cs of committed) await apply(session, cs);
      const state = editor.getState();
      const model = computeCrossReferences(state);
      const mirror = model.getObjectReferences(ids.coil)?.contactMirror;
      expect(mirror?.auxiliary.no.map((e) => e.target.text)).toEqual(['/5.3']);
      expect(mirror?.auxiliary.nc.map((e) => e.target.text)).toEqual(['/7.1']);
      expect(model.getObjectReferences(ids.no)?.targets.map((t) => t.text)).toEqual(['/3.2']);
      expect(model.getObjectReferences(ids.nc)?.targets.map((t) => t.text)).toEqual(['/3.2']);
      const expectedModel = modelText(model, state);

      const saved = await session.save();
      expect(saved.ok && saved.value.backupPath).toBe(
        join(root, `v${String(version)}.v${String(version)}-backup.ecad`),
      );
      await session.close();
      expect(inspectDb(path).userVersion).toBe(CURRENT_SCHEMA_VERSION);
      const second = await reopen(path);
      expect(second.migrated).toBe(false);
      session = second.session;
      const reloaded = stateOf(await loaded(session));
      expect(normalized(reloaded)).toBe(normalized(state));
      expect(modelText(computeCrossReferences(reloaded), reloaded)).toBe(expectedModel);
      // Altbestand unverändert
      const after = toDocumentSnapshot(reloaded, '', 0);
      for (const o of before.pageObjects) {
        expect(after.pageObjects.find((x) => x.id === o.id)).toEqual(o);
      }
      await session.close();
    });
  }
});
