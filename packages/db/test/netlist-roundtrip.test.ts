import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildNetlist,
  canonicalJson,
  computeConnectivity,
  createDeviceDesignationFormatter,
  createDocumentState,
  serializeNetlist,
  toDocumentSnapshot,
  type ChangeSet,
  type CircuitSchematicFixture,
  type DocumentSnapshot,
  type DocumentState,
  type EntityChange,
} from '@ecad/core';
import { buildCircuitDocument } from '@ecad/core/test-support';
import { builtinLibrary } from '../../symbols/src/index';
import motorStarterDevices from '../../core/test/fixtures/circuits/motor-starter.devices.json';
import motorStarterSchematic from '../../core/test/fixtures/circuits/motor-starter.schematic.json';
import { createProjectStore } from '../src/index';
import { makeTempDir, removeDir, storeOptions } from './helpers';

/**
 * Abnahme T3-3 (ADR 0020, Golden-Test 4): Motorstarter → applyChanges → saveAs → open → loadDocument →
 * Netzliste bytegleich zur von Hand erstellten Golden-Datei.
 */

const goldenPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../core/test/fixtures/circuits/motor-starter.netlist.json',
);

let root: string;
beforeEach(async () => {
  root = await makeTempDir();
});
afterEach(async () => {
  await removeDir(root);
});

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

/**
 * Neues Projekt → Schaltung: Seiten (samt Objekten) von `base` entfernen, die `target` nicht hat (die
 * Startseite von „Neu“), dann Seiten, Objekte, Betriebsmittel, Projektsymbole und Potenziale anlegen.
 */
function additions(base: DocumentSnapshot, target: DocumentSnapshot): ChangeSet {
  const changes: EntityChange[] = [];
  const targetPages = new Set(target.pages.map((p) => p.id));
  for (const o of base.pageObjects) {
    if (!targetPages.has(o.pageId))
      changes.push({ kind: 'pageObject', id: o.id, before: o, after: null });
  }
  for (const p of base.pages) {
    if (!targetPages.has(p.id)) changes.push({ kind: 'page', id: p.id, before: p, after: null });
  }
  const add = (
    kind: 'page' | 'pageObject' | 'device' | 'projectSymbol' | 'potential',
    before: readonly { readonly id: string }[],
    after: readonly { readonly id: string }[],
  ) => {
    const known = new Set(before.map((e) => e.id));
    for (const e of after) {
      if (!known.has(e.id))
        changes.push({ kind, id: e.id, before: null, after: e } as EntityChange);
    }
  };
  add('page', base.pages, target.pages);
  add('projectSymbol', base.projectSymbols, target.projectSymbols);
  add('device', base.devices, target.devices);
  add('potential', base.potentials, target.potentials);
  add('pageObject', base.pageObjects, target.pageObjects);
  return { changes };
}

describe('Netzliste über Speichern/Laden (T3-3)', () => {
  it('Motorstarter: Netzliste nach saveAs → open → loadDocument bytegleich zur Golden-Datei', async () => {
    const golden = await readFile(goldenPath, 'utf8');
    const built = buildCircuitDocument({
      devices: motorStarterDevices,
      schematic: motorStarterSchematic as unknown as CircuitSchematicFixture,
      symbolByKey: (key) => builtinLibrary.symbols.find((s) => s.key === key),
      libraryId: builtinLibrary.libraryId,
      libraryVersion: builtinLibrary.version,
      connectionGrid: builtinLibrary.connectionGrid,
    });
    if (!built.ok) throw new Error(JSON.stringify(built.error));
    expect(netlistText(built.value)).toBe(golden);

    const store = createProjectStore(storeOptions(root));
    const created = await store.createNew({ name: 'Motorstarter' });
    if (!created.ok) throw new Error(JSON.stringify(created.error));
    const session = created.value;
    const base = await session.loadDocument();
    if (!base.ok) throw new Error(JSON.stringify(base.error));
    const target = toDocumentSnapshot(built.value, 'x', 0);
    const written = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: additions(base.value, target),
    });
    if (!written.ok) throw new Error(JSON.stringify(written.error));
    const path = join(root, 'motorstarter.ecad');
    const saved = await session.saveAs(path);
    expect(saved.ok).toBe(true);
    await session.close();

    const opened = await createProjectStore(storeOptions(root)).open(path);
    if (!opened.ok) throw new Error(JSON.stringify(opened.error));
    const loaded = await opened.value.session.loadDocument();
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.error));
    await opened.value.session.close();
    const state = createDocumentState(loaded.value);
    if (!state.ok) throw new Error(JSON.stringify(state.error));

    // Alle Objekte der Schaltung sind unverändert angekommen …
    const objects = (s: DocumentSnapshot) => canonicalJson(s.pageObjects);
    expect(objects(toDocumentSnapshot(state.value, 'x', 0))).toBe(objects(target));
    // … und die Netzliste ist bytegleich.
    expect(netlistText(state.value)).toBe(golden);
  });
});
