/** Projekte für die M13-Abnahme (T8): über die Befehle von core gebaut, mit db gespeichert. */
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type * as Core from '@ecad/core';
import type {
  ChangeSet,
  Command,
  DocumentState,
  EntityId,
  Logger,
  SymbolSource,
} from '@ecad/core/contracts';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

const library = resolve(import.meta.dirname, '../../../packages/symbols/library');

export function librarySource(category: string, file: string): SymbolSource {
  const read = (path: string): unknown =>
    JSON.parse(readFileSync(join(library, path), 'utf8')) as unknown;
  const manifest = read('manifest.json') as {
    libraryId: string;
    version: string;
    connectionGrid: number;
  };
  return {
    type: 'library',
    libraryId: manifest.libraryId,
    libraryVersion: manifest.version,
    connectionGrid: manifest.connectionGrid,
    definition: read(`${category}/${file}.symbol.json`) as Extract<
      SymbolSource,
      { type: 'library' }
    >['definition'],
  };
}

export interface Builder {
  readonly core: typeof Core;
  readonly pageId: EntityId;
  readonly state: () => DocumentState;
  /** Führt aus und liefert die ID des ersten neuen Seitenobjekts (sonst ''). */
  readonly run: (command: Command) => EntityId;
}

export async function createProject<T>(
  root: string,
  build: (b: Builder) => T,
): Promise<{ file: string; result: T }> {
  const core = await import('@ecad/core');
  const { createProjectStore } = await import('@ecad/db');
  const workDir = join(root, 'working');
  mkdirSync(workDir, { recursive: true });
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const created = await store.createNew({ name: 'M13 Abnahme' });
  if (!created.ok) throw new Error(created.error.code);
  const session = created.value;
  const snapshot = await session.loadDocument();
  if (!snapshot.ok) throw new Error(snapshot.error.code);
  const initial = core.createDocumentState(snapshot.value);
  if (!initial.ok) throw new Error(initial.error.code);
  const editor = core.createDocumentEditor(initial.value, {
    generateId: () => crypto.randomUUID(),
  });
  let all: ChangeSet = { changes: [] };
  const run = (command: Command): EntityId => {
    const result = editor.execute(command);
    if (!result.ok) throw new Error(`${command.labelKey}: ${JSON.stringify(result.error)}`);
    all = core.composeChangeSets(all, result.value);
    const object = result.value.changes.find(
      (c) => c.kind === 'pageObject' && c.before === null && c.after !== null,
    );
    return object?.id ?? '';
  };
  const first = core.getOrderedPages(editor.getState())[0];
  if (first === undefined) throw new Error('keine Seite');
  const result = build({ core, pageId: first.id, state: () => editor.getState(), run });
  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: snapshot.value.revision,
    changeSet: all,
  });
  if (!applied.ok) throw new Error(`applyChanges: ${applied.error.code}`);
  const file = join(root, 'abnahme.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error(saved.error.code);
  await session.close();
  return { file, result };
}
