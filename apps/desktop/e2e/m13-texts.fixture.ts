/**
 * Projekt für die M13-Textspecs (T6): Spule mit Funktionstext und Schließer auf Seite 2 (Kontaktspiegel und
 * Querverweis), eine nummerierte Leitung, Potenzialverbinder und Unterbrechungsstelle, dazu eine Leitung unter
 * dem Kontaktspiegel. Entsteht über die Befehle von core, gespeichert mit db.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type {
  ChangeSet,
  Command,
  EntityChange,
  EntityId,
  Logger,
  SymbolDefinition,
  SymbolSource,
} from '@ecad/core/contracts';

export interface TextProject {
  readonly file: string;
  readonly coilId: EntityId;
  readonly contactId: EntityId;
  readonly wireId: EntityId;
  readonly potentialId: EntityId;
  readonly continuationId: EntityId;
  /** Leitung durch die leere Öffnerspalte des Kontaktspiegels. */
  readonly underMirrorId: EntityId;
  /** Punkt dieser Leitung (mm) innerhalb des Spiegels, abseits seiner Linien und Zeilen. */
  readonly underMirrorPoint: readonly [number, number];
  readonly pageIds: readonly [EntityId, EntityId];
}

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

function librarySource(category: string, file: string): SymbolSource {
  const dir = resolve(import.meta.dirname, '../../../packages/symbols/library');
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as {
    libraryId: string;
    version: string;
    connectionGrid: number;
  };
  const definition = JSON.parse(
    readFileSync(join(dir, category, `${file}.symbol.json`), 'utf8'),
  ) as SymbolDefinition;
  return {
    type: 'library',
    libraryId: manifest.libraryId,
    libraryVersion: manifest.version,
    connectionGrid: manifest.connectionGrid,
    definition,
  };
}

export async function createTextProject(
  root: string,
  symbols: { readonly coil: [string, string]; readonly contact: [string, string] },
): Promise<TextProject> {
  const core = await import('@ecad/core');
  const { createProjectStore } = await import('@ecad/db');
  const workDir = join(root, 'working');
  mkdirSync(workDir, { recursive: true });
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const created = await store.createNew({ name: 'M13 Texte' });
  if (!created.ok) throw new Error(created.error.code);
  const session = created.value;
  const snapshot = await session.loadDocument();
  if (!snapshot.ok) throw new Error(snapshot.error.code);
  const state = core.createDocumentState(snapshot.value);
  if (!state.ok) throw new Error(state.error.code);
  const editor = core.createDocumentEditor(state.value, {
    generateId: () => crypto.randomUUID(),
  });

  const run = (command: Command): readonly EntityChange[] => {
    const result = editor.execute(command);
    if (!result.ok) throw new Error(`${command.labelKey}: ${JSON.stringify(result.error)}`);
    return result.value.changes;
  };
  let all: ChangeSet = { changes: [] };
  const add = (command: Command): readonly EntityChange[] => {
    const changes = run(command);
    all = core.composeChangeSets(all, { changes });
    return changes;
  };
  const createdObject = (changes: readonly EntityChange[]): EntityId => {
    const change = changes.find(
      (c) => c.kind === 'pageObject' && c.before === null && c.after !== null,
    );
    if (change === undefined) throw new Error('nichts angelegt');
    return change.id;
  };

  const first = core.getOrderedPages(editor.getState())[0];
  if (first === undefined) throw new Error('keine Seite');
  const pageChanges = add(core.createPage({}));
  const second = pageChanges.find((c) => c.kind === 'page' && c.before === null);
  if (second === undefined) throw new Error('keine zweite Seite');

  const place = (pageId: EntityId, source: SymbolSource, x: number, y: number, device?: EntityId) =>
    createdObject(
      add(
        core.placeSymbol({
          pageId,
          source,
          placement: { position: { x, y }, rotation: 0, mirrored: false },
          device: device === undefined ? { type: 'new' } : { type: 'existing', deviceId: device },
        }),
      ),
    );
  const coilId = place(first.id, librarySource(...symbols.coil), 10_000, 10_000);
  const coil = editor.getState().pageObjects.get(coilId);
  if (coil?.kind !== 'symbol' || coil.deviceId === null) throw new Error('Spule ohne Gerät');
  add(core.updateDevice(coil.deviceId, { description: 'Pumpe' }));
  const contactId = place(
    second.id,
    librarySource(...symbols.contact),
    14_000,
    10_000,
    coil.deviceId,
  );
  const wireId = createdObject(
    add(
      core.drawWire({
        pageId: first.id,
        from: { type: 'free', point: { x: 20_000, y: 6_000 } },
        to: { type: 'free', point: { x: 28_000, y: 6_000 } },
      }),
    ),
  );
  add(core.updateWires([wireId], { attributes: { number: '12', numberSource: 'manual' } }));
  const [preset] = (await import('@ecad/core/contracts')).PotentialPresets;
  if (preset === undefined) throw new Error('keine Potenzialvorlage');
  const potentialId = createdObject(
    add(
      core.placePotentialConnector({
        pageId: first.id,
        position: { x: 32_000, y: 6_000 },
        direction: 'down',
        potential: { type: 'new', definition: preset },
      }),
    ),
  );
  const continuationId = createdObject(
    add(
      core.placeContinuation({
        pageId: first.id,
        position: { x: 36_000, y: 10_000 },
        direction: 'down',
        name: 'Weiter',
      }),
    ),
  );

  const mirror = core
    .getMovableTexts(
      editor.getState(),
      core.computeCrossReferences(editor.getState()),
      coilId,
      core.approximateTextMetrics,
    )
    .find((t) => t.kind === 'contactMirror');
  if (mirror === undefined) throw new Error('kein Kontaktspiegel');
  const { minX, maxX, minY, maxY } = mirror.bounds;
  const x = Math.round((minX + 3 * maxX) / 4 / 100) * 100;
  const underMirrorId = createdObject(
    add(
      core.drawWire({
        pageId: first.id,
        from: { type: 'free', point: { x, y: minY - 2000 } },
        to: { type: 'free', point: { x, y: maxY + 500 } },
      }),
    ),
  );
  const underMirrorPoint = [x / 100, (minY + 2 * maxY) / 3 / 100] as const;

  const applied = await session.applyChanges({
    sessionId: session.sessionId,
    baseRevision: snapshot.value.revision,
    changeSet: all,
  });
  if (!applied.ok) throw new Error(`applyChanges: ${applied.error.code}`);
  const file = join(root, 'texte.ecad');
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error(saved.error.code);
  await session.close();
  return {
    file,
    coilId,
    contactId,
    wireId,
    potentialId,
    continuationId,
    underMirrorId,
    underMirrorPoint,
    pageIds: [first.id, second.id],
  };
}
