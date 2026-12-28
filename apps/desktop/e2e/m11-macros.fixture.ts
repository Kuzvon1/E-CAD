/**
 * Projekte für die M11-Abnahme G1: die Ausgangsschaltung des Motorabgangs und ein Zielprojekt mit
 * SPS-Baugruppe -A1.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChangeSet, DocumentSnapshot, EntityChange, Logger } from '@ecad/core/contracts';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const Collections = [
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
  ['article', 'articles'],
  ['articleAssignment', 'articleAssignments'],
  ['plcStation', 'plcStations'],
  ['plcModule', 'plcModules'],
  ['plcChannel', 'plcChannels'],
  ['pageObject', 'pageObjects'],
] as const;

/** Alles aus `target`, was im neuen Projekt noch fehlt; dessen Seiten ersetzen die Vorgabeseite. */
function insertAll(base: DocumentSnapshot, target: DocumentSnapshot): ChangeSet {
  const changes: EntityChange[] = [];
  for (const [kind, key] of Collections) {
    const existing = new Set((base[key] as readonly { id: string }[]).map((e) => e.id));
    for (const e of target[key] as readonly { id: string }[]) {
      if (!existing.has(e.id)) {
        changes.push({ kind, id: e.id, before: null, after: e } as EntityChange);
      }
    }
  }
  const targetPages = new Set(target.pages.map((p) => p.id));
  for (const p of base.pages) {
    if (!targetPages.has(p.id)) changes.push({ kind: 'page', id: p.id, before: p, after: null });
  }
  return { changes };
}

export async function writeProject(
  file: string,
  dir: string,
  target: DocumentSnapshot,
): Promise<void> {
  const { createProjectStore } = await import('@ecad/db');
  const store = createProjectStore({
    workDir: join(dir, 'working'),
    appVersion: '0.0.0',
    logger: silent,
  });
  const created = await store.createNew({ name: 'Makroprobe' });
  if (!created.ok) throw new Error(`createNew failed: ${created.error.code}`);
  const session = created.value;
  const base = await session.loadDocument();
  if (!base.ok) throw new Error('loadDocument failed');
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: session.getRevision(),
    changeSet: insertAll(base.value, target),
  });
  if (!applied.ok) throw new Error(`applyChanges failed: ${JSON.stringify(applied.error)}`);
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error('saveAs failed');
  await session.close();
}

/**
 * Ausgangsschaltung mit den Artikeln MS-2,2 (an -Q1) und MS-4 (nur im Projekt): die Fixture
 * `m11/macros/motorabgang` mit ihren Vorgabewerten in ein leeres Projekt eingefügt, also mit echten
 * Texten statt Marken.
 */
export async function createSourceProject(
  dir: string,
  values: Readonly<Record<string, string>> = {},
): Promise<string> {
  const {
    articleCommandFactories,
    createDocumentEditor,
    createDocumentState,
    createPage,
    insertMacro,
    toDocumentSnapshot,
    validateMacroFile,
  } = await import('@ecad/core');
  const { buildEmptySnapshot, createSequentialIdGenerator } =
    await import('@ecad/core/test-support');
  const fixture = join(
    process.cwd(),
    '../../packages/core/test/fixtures/m11/macros/motorabgang.ecadmacro.json',
  );
  const checked = validateMacroFile(JSON.parse(readFileSync(fixture, 'utf8')), {
    unknownFields: 'reject',
  });
  if (!checked.ok) throw new Error('fixture');
  const macro = checked.value.file.macro;
  const empty = createDocumentState(buildEmptySnapshot());
  if (!empty.ok) throw new Error('state');
  const editor = createDocumentEditor(empty.value, {
    generateId: createSequentialIdGenerator('source'),
    now: () => 0,
  });
  const run = (command: Parameters<typeof editor.execute>[0]): void => {
    const result = editor.execute(command);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
  };
  run(createPage({ title: 'Motorabgang', kind: 'schematic' }));
  const pageId = [...editor.getState().pages.values()].find((p) => p.title === 'Motorabgang')?.id;
  run(
    insertMacro(macro, {
      targetPageId: pageId ?? '',
      position: macro.content.anchor,
      values,
      builtinLibraries: [],
    }),
  );
  const large = (macro.content.articles ?? []).find((a) => a.orderNumber === 'MS-4');
  if (large === undefined) throw new Error('MS-4 fehlt');
  const { id: _id, ...data } = large;
  run(articleCommandFactories.upsertProjectArticles([data]));
  const file = join(dir, 'quelle.ecad');
  await writeProject(file, dir, toDocumentSnapshot(editor.getState(), 'fixture', 0));
  return file;
}

export async function createTargetProject(dir: string): Promise<string> {
  const { toDocumentSnapshot } = await import('@ecad/core');
  const { targetProject } = await import('./m11-macros.target');
  const target = targetProject();
  const file = join(dir, 'ziel.ecad');
  await writeProject(file, dir, toDocumentSnapshot(target, 'fixture', 0));
  return file;
}
