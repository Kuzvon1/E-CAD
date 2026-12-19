import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EntityChange, Logger } from '@ecad/core/contracts';
import { generatePerfObjects, generatePerfSymbols } from '@ecad/core/test-support';
import { createProjectStore } from '@ecad/db';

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
  return () => {
    rmSync(root, { recursive: true, force: true });
  };
}

/** Erzeugt `perf-symbols-2k.ecad`: eine Seite mit 2000 Symbolinstanzen (Spulen und Schließer, Seed 7). */
async function createSymbolPerfFile(root: string, workDir: string): Promise<string> {
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const created = await store.createNew({ name: 'Perf Symbole' });
  if (!created.ok) throw new Error(`createNew failed: ${created.error.code}`);
  const session = created.value;
  const snapshot = await session.loadDocument();
  if (!snapshot.ok) throw new Error(`loadDocument failed: ${snapshot.error.code}`);
  const page = snapshot.value.pages[0];
  if (page === undefined) throw new Error('new project has no page');
  const perf = generatePerfSymbols(page.id, 2000, 7);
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
    ...perf.objects.map((after): EntityChange => ({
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
  const file = join(root, 'perf-symbols-2k.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error(`saveAs failed: ${saved.error.code}`);
  await session.close();
  return file;
}
