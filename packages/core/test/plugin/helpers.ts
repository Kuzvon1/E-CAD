import {
  createDocumentEditor,
  createDocumentState,
  createObjects,
  createPage,
  createPluginEditCommand,
  createPotential,
  drawWire,
  placePotentialConnector,
  placeSymbol,
  validatePluginOperations,
  type Command,
  type DocumentEditor,
  type DocumentState,
  type EntityId,
  type PluginOperation,
  type SymbolDefinition,
} from '../../src/index';
import {
  buildEmptySnapshot,
  createSequentialIdGenerator,
  testSymbols,
} from '../../src/test-support/index';
import { def, must } from '../helpers';

export interface Scene {
  readonly editor: DocumentEditor;
  readonly page: EntityId;
  readonly coil: EntityId;
  readonly contact: EntityId;
  readonly device: EntityId;
  readonly wire: EntityId;
  readonly text: EntityId;
}

const source = (definition: SymbolDefinition) => ({
  type: 'library' as const,
  libraryId: 'ecad.test',
  libraryVersion: '1.0.0',
  connectionGrid: 400,
  definition,
});

export function emptyEditor(): DocumentEditor {
  const state = must(createDocumentState(buildEmptySnapshot()));
  return createDocumentEditor(state, { generateId: createSequentialIdGenerator('plugin-test') });
}

const lastObject = (editor: DocumentEditor, page: EntityId, kind: string): EntityId => {
  const state = editor.getState();
  const ids = state.getPageObjectIds(page).filter((id) => state.pageObjects.get(id)?.kind === kind);
  return def(ids.sort().at(-1));
};

/** Seite `/1` mit Schütz -K1 (Spule und Kontakt), Leitung von L1 zur Spule und einem Text. */
export function scene(): Scene {
  const editor = emptyEditor();
  const run = (command: Command): void => {
    must(editor.execute(command));
  };
  run(createPage({ title: 'Steuerung' }));
  const page = def([...editor.getState().pages.keys()][0]);
  run(
    placeSymbol({
      pageId: page,
      source: source(testSymbols.coil),
      placement: { position: { x: 4_000, y: 8_000 }, rotation: 0, mirrored: false },
      device: { type: 'new' },
    }),
  );
  const coil = lastObject(editor, page, 'symbol');
  const device = def([...editor.getState().devices.keys()][0]);
  run(
    placeSymbol({
      pageId: page,
      source: source(testSymbols.contactNO),
      placement: { position: { x: 8_000, y: 8_000 }, rotation: 0, mirrored: false },
      device: { type: 'existing', deviceId: device },
    }),
  );
  const contact = def(
    editor
      .getState()
      .getDeviceObjectIds(device)
      .find((id) => id !== coil),
  );
  run(
    createPotential({
      name: 'L1',
      type: 'L',
      voltage: '',
      description: '',
      defaultColor: null,
      defaultCrossSection: null,
    }),
  );
  const potentialId = def([...editor.getState().potentials.keys()][0]);
  run(
    placePotentialConnector({
      pageId: page,
      position: { x: 4_000, y: 2_000 },
      direction: 'down',
      potential: { type: 'existing', potentialId },
    }),
  );
  const connector = lastObject(editor, page, 'potentialConnector');
  run(
    drawWire({
      pageId: page,
      from: { type: 'connector', objectId: connector },
      to: {
        type: 'connection',
        objectId: coil,
        connectionId: def(testSymbols.coil.connections[0]).id,
      },
      attributes: { crossSection: 1_500, color: 'BK', number: '7' },
    }),
  );
  const wire = lastObject(editor, page, 'wire');
  run(
    createObjects([
      {
        kind: 'text',
        pageId: page,
        position: { x: 1_000, y: 1_000 },
        content: 'Hinweis',
        height: 350,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        color: null,
      },
    ]),
  );
  const text = lastObject(editor, page, 'text');
  return { editor, page, coil, contact, device, wire, text };
}

/** Wie der Vermittler: erst prüfen, dann der Command. */
export function pluginEdit(raw: unknown, label = 'Plugin') {
  const operations: readonly PluginOperation[] = must(validatePluginOperations(raw));
  return createPluginEditCommand({ label, operations, macros: new Map(), builtinLibraries: [] });
}

export const stateOf = (scene: Scene): DocumentState => scene.editor.getState();
