import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { toDocumentSnapshot } from '@ecad/core';
import type {
  ChangeSet,
  CircuitSchematicFixture,
  DocumentSnapshot,
  EntityChange,
  Logger,
  SymbolDefinition,
} from '@ecad/core/contracts';
import {
  buildCircuitDocument,
  generatePerfObjects,
  generatePerfSymbols,
  generatePerfWires,
} from '@ecad/core/test-support';
import { createProjectStore } from '@ecad/db';
import { createTempRoot } from '../../../test/tempRoot';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

/**
 * Erzeugt `perf-10k.ecad` (10 000 Objekte, Seed 42) per `@ecad/db`. Pfad in `ECAD_PERF_FILE`.
 * Die Datei ist ein Testartefakt im Temp-Verzeichnis und wird nicht eingecheckt.
 */
export default async function globalSetup(): Promise<() => void> {
  // Zuerst: Alles Weitere landet im Ordner des Laufs, auch in den Arbeitern und in der App.
  const tempRoot = createTempRoot();
  const root = mkdtempSync(join(tmpdir(), 'ecad-perf-'));
  const workDir = join(root, 'working');
  mkdirSync(workDir);
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const created = await store.createNew({ name: 'Perf 10k' });
  if (!created.ok) throw new Error(`createNew failed: ${created.error.code}`);
  const session = created.value;
  const snapshot = await session.loadDocument();
  if (!snapshot.ok) throw new Error(`loadDocument failed: ${snapshot.error.code}`);
  const page = snapshot.value.pages[0];
  if (page === undefined) throw new Error('new project has no page');
  const changes: EntityChange[] = generatePerfObjects(page.id, 10_000, 42).map((after) => ({
    kind: 'pageObject',
    id: after.id,
    before: null,
    after,
  }));
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: snapshot.value.revision,
    changeSet: { changes },
  });
  if (!applied.ok) throw new Error(`applyChanges failed: ${applied.error.code}`);
  const file = join(root, 'perf-10k.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error(`saveAs failed: ${saved.error.code}`);
  await session.close();
  process.env['ECAD_PERF_FILE'] = file;
  process.env['ECAD_PERF_SYMBOLS_FILE'] = await createSymbolPerfFile(root, workDir);
  process.env['ECAD_PERF_WIRES_FILE'] = await createSymbolPerfFile(root, workDir, 3000);
  process.env['ECAD_MOTOR_STARTER_FILE'] = await createMotorStarterFile(root, workDir);
  return () => {
    tempRoot.release();
  };
}

/**
 * Erzeugt `perf-symbols-2k.ecad`: eine Seite mit 2000 Symbolinstanzen (Spulen und Schließer, Seed 7). Mit
 * `wires` > 0 zusätzlich so viele kurze orthogonale Leitungen zwischen benachbarten Instanzen (Seed 9,
 * `perf-wires-2k-3k.ecad`, M3 E2E G7).
 */
async function createSymbolPerfFile(root: string, workDir: string, wires = 0): Promise<string> {
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const created = await store.createNew({ name: wires > 0 ? 'Perf Leitungen' : 'Perf Symbole' });
  if (!created.ok) throw new Error(`createNew failed: ${created.error.code}`);
  const session = created.value;
  const snapshot = await session.loadDocument();
  if (!snapshot.ok) throw new Error(`loadDocument failed: ${snapshot.error.code}`);
  const page = snapshot.value.pages[0];
  if (page === undefined) throw new Error('new project has no page');
  const perf = generatePerfSymbols(page.id, 2000, 7);
  const wireObjects =
    wires > 0
      ? generatePerfWires(page.id, perf.objects, wires, 9, {
          orthogonal: { projectSymbols: perf.projectSymbols },
        })
      : [];
  const changes: EntityChange[] = [
    ...perf.projectSymbols.map((after): EntityChange => ({
      kind: 'projectSymbol',
      id: after.id,
      before: null,
      after,
    })),
    ...perf.devices.map((after): EntityChange => ({
      kind: 'device',
      id: after.id,
      before: null,
      after,
    })),
    ...[...perf.objects, ...wireObjects].map((after): EntityChange => ({
      kind: 'pageObject',
      id: after.id,
      before: null,
      after,
    })),
  ];
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: snapshot.value.revision,
    changeSet: { changes },
  });
  if (!applied.ok) throw new Error(`applyChanges failed: ${applied.error.code}`);
  const file = join(root, wires > 0 ? 'perf-wires-2k-3k.ecad' : 'perf-symbols-2k.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error(`saveAs failed: ${saved.error.code}`);
  await session.close();
  return file;
}

/** Pfad der Testschaltungen in core (Fixtures, Golden-Netzlisten). */
export const CircuitFixtureDir = resolve(
  import.meta.dirname,
  '../../../packages/core/test/fixtures/circuits',
);

/**
 * Neues Projekt → Schaltung: Seiten (samt Objekten) von `base` entfernen, die `target` nicht hat, dann
 * Seiten, Projektsymbole, Betriebsmittel, Potenziale und Objekte anlegen (wie db netlist-roundtrip).
 */
function circuitAdditions(base: DocumentSnapshot, target: DocumentSnapshot): ChangeSet {
  const changes: EntityChange[] = [];
  const targetPages = new Set(target.pages.map((p) => p.id));
  for (const o of base.pageObjects) {
    if (!targetPages.has(o.pageId)) {
      changes.push({ kind: 'pageObject', id: o.id, before: o, after: null });
    }
  }
  for (const p of base.pages) {
    if (!targetPages.has(p.id)) changes.push({ kind: 'page', id: p.id, before: p, after: null });
  }
  const add = (
    kind: 'page' | 'pageObject' | 'device' | 'projectSymbol' | 'potential',
    before: readonly { readonly id: string }[],
    after: readonly { readonly id: string }[],
  ): void => {
    const known = new Set(before.map((e) => e.id));
    for (const e of after) {
      if (!known.has(e.id)) {
        changes.push({ kind, id: e.id, before: null, after: e } as EntityChange);
      }
    }
  };
  add('page', base.pages, target.pages);
  add('projectSymbol', base.projectSymbols, target.projectSymbols);
  add('device', base.devices, target.devices);
  add('potential', base.potentials, target.potentials);
  add('pageObject', base.pageObjects, target.pageObjects);
  return { changes };
}

/**
 * Mitgelieferte Bibliothek direkt aus den JSON-Dateien (der Playwright-Lader kann die JSON-Importe von
 * `@ecad/symbols` nicht ohne Import-Attribut laden).
 */
function readBuiltinLibrary(): {
  libraryId: string;
  version: string;
  connectionGrid: number;
  symbols: SymbolDefinition[];
} {
  const libDir = resolve(import.meta.dirname, '../../../packages/symbols/library');
  const manifest = JSON.parse(readFileSync(join(libDir, 'manifest.json'), 'utf8')) as {
    libraryId: string;
    version: string;
    connectionGrid: number;
    categories: { id: string }[];
  };
  const symbols: SymbolDefinition[] = [];
  for (const category of manifest.categories) {
    const dir = join(libDir, category.id);
    for (const name of readdirSync(dir)
      .filter((n) => n.endsWith('.symbol.json'))
      .sort()) {
      symbols.push(JSON.parse(readFileSync(join(dir, name), 'utf8')) as SymbolDefinition);
    }
  }
  return { ...manifest, symbols };
}

/** Erzeugt `motor-starter.ecad` aus der core-Testschaltung (`buildCircuitDocument`) für E2E G5. */
async function createMotorStarterFile(root: string, workDir: string): Promise<string> {
  const read = (name: string): unknown =>
    JSON.parse(readFileSync(join(CircuitFixtureDir, name), 'utf8')) as unknown;
  const builtinLibrary = readBuiltinLibrary();
  const built = buildCircuitDocument({
    devices: read('motor-starter.devices.json'),
    schematic: read('motor-starter.schematic.json') as CircuitSchematicFixture,
    symbolByKey: (key) => builtinLibrary.symbols.find((s) => s.key === key),
    libraryId: builtinLibrary.libraryId,
    libraryVersion: builtinLibrary.version,
    connectionGrid: builtinLibrary.connectionGrid,
  });
  if (!built.ok) throw new Error(`buildCircuitDocument failed: ${JSON.stringify(built.error)}`);
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const created = await store.createNew({ name: 'motor-starter' });
  if (!created.ok) throw new Error(`createNew failed: ${created.error.code}`);
  const session = created.value;
  const base = await session.loadDocument();
  if (!base.ok) throw new Error(`loadDocument failed: ${base.error.code}`);
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: base.value.revision,
    changeSet: circuitAdditions(base.value, toDocumentSnapshot(built.value, 'x', 0)),
  });
  if (!applied.ok) throw new Error(`applyChanges failed: ${applied.error.code}`);
  const file = join(root, 'motor-starter.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error(`saveAs failed: ${saved.error.code}`);
  await session.close();
  return file;
}
