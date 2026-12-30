/** Projekte für die Reiter-E2E (M15 T7): Dateien entstehen wie beim JSON-Import über `diffSnapshots`. */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  createDocumentEditor,
  createDocumentState,
  createPage,
  diffSnapshots,
  toDocumentSnapshot,
} from '@ecad/core';
import type { DocumentSnapshot, Logger } from '@ecad/core/contracts';
import {
  buildGoldenCrossReferenceDocument,
  generatePerfSymbols,
  generatePerfWires,
} from '@ecad/core/test-support';
import { createProjectStore } from '@ecad/db';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

async function writeProject(
  root: string,
  name: string,
  build: (empty: DocumentSnapshot) => DocumentSnapshot,
): Promise<string> {
  const workDir = join(root, `working-${name}`);
  mkdirSync(workDir, { recursive: true });
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const created = await store.createNew({ name });
  if (!created.ok) throw new Error(created.error.code);
  const session = created.value;
  try {
    const current = await session.loadDocument();
    if (!current.ok) throw new Error(current.error.code);
    const changeSet = diffSnapshots(current.value, build(current.value));
    if (!changeSet.ok) throw new Error(JSON.stringify(changeSet.error));
    const applied = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: current.value.revision,
      changeSet: changeSet.value,
    });
    if (!applied.ok) throw new Error(applied.error.code);
    const file = join(root, `${name}.ecad`);
    const saved = await session.saveAs(file);
    if (!saved.ok) throw new Error(saved.error.code);
    return file;
  } finally {
    await session.close();
  }
}

/** Projekt mit Spule, Kontakten auf anderen Seiten und Unterbrechungsstellen. */
export function writeCrossReferenceProject(root: string): Promise<string> {
  return writeProject(root, 'querverweise', () => buildGoldenCrossReferenceDocument());
}

/** `pages` Seiten mit je 500 Objekten (200 Symbole, 300 Leitungen). */
export function writeFullPagesProject(root: string, pages: number): Promise<string> {
  return writeProject(root, `voll-${String(pages)}`, (base) => {
    const state = createDocumentState(base);
    if (!state.ok) throw new Error(state.error.code);
    let serial = 0;
    const editor = createDocumentEditor(state.value, {
      generateId: () => `ab000000-0000-4000-8000-${String((serial += 1)).padStart(12, '0')}`,
      now: () => 0,
    });
    for (let i = editor.getState().pages.size; i < pages; i += 1) {
      const result = editor.execute(createPage({ title: `Antrieb ${String(i + 1)}` }));
      if (!result.ok) throw new Error(result.error.code);
    }
    const snapshot = toDocumentSnapshot(editor.getState(), base.sessionId, base.revision);
    const projectSymbols = [...snapshot.projectSymbols];
    const devices = [...snapshot.devices];
    const objects = [...snapshot.pageObjects];
    const symbolIds = new Map<string, string>();
    let product = 1000;
    snapshot.pages.forEach((page, index) => {
      const perf = generatePerfSymbols(page.id, 200, 1000 + index);
      const wires = generatePerfWires(page.id, perf.objects, 300, 5000 + index, {
        orthogonal: { projectSymbols: perf.projectSymbols },
      });
      for (const symbol of perf.projectSymbols) {
        const key = `${symbol.libraryId}/${symbol.definition.key}`;
        let id = symbolIds.get(key);
        if (id === undefined) {
          id = symbol.id;
          projectSymbols.push(symbol);
          symbolIds.set(key, id);
        }
        symbolIds.set(symbol.id, id);
      }
      for (const device of perf.devices) {
        devices.push({ ...device, productCode: `K${String((product += 1))}` });
      }
      for (const object of perf.objects) {
        objects.push({ ...object, symbolId: symbolIds.get(object.symbolId) ?? object.symbolId });
      }
      objects.push(...wires);
    });
    return { ...snapshot, projectSymbols, devices, pageObjects: objects };
  });
}
