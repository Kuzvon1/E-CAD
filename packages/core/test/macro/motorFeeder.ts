/**
 * Ausgangsschaltung der Fixture `m11/macros/motorabgang`, mit den Befehlen des Kerns gezeichnet: ein
 * Motorabgang auf einer Seite (Leistungs- und Steuerteil).
 */
import { builtinLibrary } from '../../../symbols/src/index';
import {
  articleCommandFactories,
  cableCommandFactories,
  createDocumentEditor,
  createDocumentState,
  createMacro,
  createPage,
  drawWire,
  placeContinuation,
  placePotentialConnector,
  placeSymbol,
  terminalCommandFactories,
  type Command,
  type DeviceAssignment,
  type DocumentEditor,
  type EntityId,
  type Macro,
  type MacroBinding,
  type MacroNotice,
  type Point,
  type SymbolInstanceObject,
  type WireEnd,
  type WireObject,
} from '../../src/index';
import { buildEmptySnapshot, createSequentialIdGenerator } from '../../src/test-support/index';
import { def, must } from '../helpers';
import { articleData } from '../articlesHelpers';

export const MacroId = '0000bbbb-0000-4000-8000-000000000001';

export function symbolDefinition(key: string) {
  return def(builtinLibrary.symbols.find((s) => s.key === key));
}

export function newEditor(prefix: string): DocumentEditor {
  return createDocumentEditor(must(createDocumentState(buildEmptySnapshot())), {
    generateId: createSequentialIdGenerator(prefix),
    now: () => 0,
  });
}

/** Führt den Befehl aus und liefert die IDs der neu angelegten Seitenobjekte. */
export function run(editor: DocumentEditor, command: Command): EntityId[] {
  const before = new Set(editor.getState().pageObjects.keys());
  must(editor.execute(command));
  return [...editor.getState().pageObjects.keys()].filter((id) => !before.has(id));
}

export function pageOf(editor: DocumentEditor, title: string, kind = 'schematic' as const) {
  must(editor.execute(createPage({ title, kind })));
  return def([...editor.getState().pages.values()].find((p) => p.title === title)).id;
}

const at = (x: number, y: number): Point => ({ x, y });

export interface Feeder {
  readonly editor: DocumentEditor;
  readonly pageId: EntityId;
  readonly objectIds: readonly EntityId[];
  /** Betriebsmittel-IDs je Kennzeichen. */
  readonly device: (code: string) => EntityId;
}

export function buildFeeder(): Feeder {
  const editor = newEditor('feeder');
  const pageId = pageOf(editor, 'Motorabgang');
  const state = () => editor.getState();
  const device = (code: string): EntityId =>
    def([...state().devices.values()].find((d) => d.productCode === code)).id;

  const place = (key: string, position: Point, target: string | null): SymbolInstanceObject => {
    const assignment: DeviceAssignment =
      target !== null && [...state().devices.values()].some((d) => d.productCode === target)
        ? { type: 'existing', deviceId: device(target) }
        : { type: 'new', ...(target === null ? {} : { productCode: target }) };
    const [id] = run(
      editor,
      placeSymbol({
        pageId,
        source: {
          type: 'library',
          libraryId: builtinLibrary.libraryId,
          libraryVersion: builtinLibrary.version,
          connectionGrid: builtinLibrary.connectionGrid,
          definition: symbolDefinition(key),
        },
        placement: { position, rotation: 0, mirrored: false },
        device: assignment,
      }),
    );
    return state().pageObjects.get(def(id)) as SymbolInstanceObject;
  };

  const q1 = place('motor.protector.3p', at(4000, 4000), 'Q1');
  const q2aux = place('contact.no', at(14000, 4000), 'K1');
  const q2main = place('contactor.main.3p', at(4000, 6800), 'K1');
  const q2coil = place('coil.contactor', at(12000, 9600), 'K1');
  const f1 = place('overload.3p', at(4000, 9600), 'F1');
  const f1nc = place('contact.nc', at(12000, 6800), 'F1');
  const m1 = place('motor.3ph.pe', at(4000, 16000), 'M1');
  const a1 = place('plc.do', at(12000, 4000), 'A1');

  // Anschlussbezeichnungen des Überlastkontakts
  const nc = state().pageObjects.get(f1nc.id) as SymbolInstanceObject;
  must(
    editor.execute({
      labelKey: 'test',
      prepare: () => ({
        ok: true,
        value: {
          changes: [
            {
              kind: 'pageObject',
              id: nc.id,
              before: nc,
              after: { ...nc, connectionNames: { c1: '95', c2: '96' } },
            },
          ],
        },
      }),
    }),
  );

  // Klemmenleiste -X1: U, V, W, PE, zwei gebrückte Steuerklemmen
  const terminalIds: SymbolInstanceObject[] = [];
  const terminal = (key: string, position: Point): void => {
    const symbol = [...state().projectSymbols.values()].find((s) => s.definition.key === key);
    if (symbol === undefined) {
      must(
        editor.execute({
          labelKey: 'test',
          prepare: ({ generateId }) => {
            const id = generateId();
            return {
              ok: true,
              value: {
                changes: [
                  {
                    kind: 'projectSymbol',
                    id,
                    before: null,
                    after: {
                      id,
                      libraryId: builtinLibrary.libraryId,
                      libraryVersion: builtinLibrary.version,
                      connectionGrid: builtinLibrary.connectionGrid,
                      definition: symbolDefinition(key),
                    },
                  },
                ],
              },
            };
          },
        }),
      );
    }
    const strip = [...state().terminalStrips.values()][0];
    const [id] = run(
      editor,
      terminalCommandFactories.placeStripSymbol({
        pageId,
        projectSymbolId: def(
          [...state().projectSymbols.values()].find((s) => s.definition.key === key),
        ).id,
        position,
        rotation: 0,
        mirrored: false,
        strip:
          strip === undefined
            ? {
                type: 'new',
                kind: 'terminalStrip',
                device: { functionNodeId: null, locationNodeId: null, productCode: 'X1' },
              }
            : { type: 'existing', stripId: strip.id },
        entries: ['new'],
      }),
    );
    terminalIds.push(state().pageObjects.get(def(id)) as SymbolInstanceObject);
  };
  terminal('terminal', at(4000, 12400));
  terminal('terminal', at(4800, 12400));
  terminal('terminal', at(5600, 12400));
  terminal('terminal.pe', at(6400, 12400));
  terminal('terminal', at(16000, 4000));
  terminal('terminal', at(16800, 4000));
  const [x1u, x1v, x1w, x1pe, x15, x16] = terminalIds.map((t) => t.id);
  const strip = def([...state().terminalStrips.values()][0]);
  const entryOf = (o: EntityId | undefined): EntityId => {
    const inst = state().pageObjects.get(def(o)) as SymbolInstanceObject;
    return def(Object.values(inst.stripAssignments ?? {})[0]).entryId;
  };
  must(
    editor.execute(
      terminalCommandFactories.createBridge({
        stripId: strip.id,
        level: 1,
        kind: 'screw',
        entryIds: [entryOf(x15), entryOf(x16)],
      }),
    ),
  );

  const potential = (name: string, type: 'L' | 'N' | 'PE', p: Point, direction: 'up' | 'down') =>
    def(
      run(
        editor,
        placePotentialConnector({
          pageId,
          position: p,
          direction,
          potential: {
            type: 'new',
            definition: {
              name,
              type,
              voltage: '',
              description: '',
              defaultColor: null,
              defaultCrossSection: null,
            },
          },
        }),
      )[0],
    );
  const l1 = potential('L1', 'L', at(4000, 2000), 'down');
  const l2 = potential('L2', 'L', at(4800, 2000), 'down');
  const l3 = potential('L3', 'L', at(5600, 2000), 'down');
  const pe = potential('PE', 'PE', at(6400, 10000), 'down');
  const n = potential('N', 'N', at(12000, 12400), 'up');

  const continuation = (name: string, position: Point, direction: 'up' | 'down') =>
    def(run(editor, placeContinuation({ pageId, position, direction, name }))[0]);
  const supply = continuation('24V', at(14000, 2800), 'down');
  const rmFrom = continuation('RM', at(14000, 6000), 'up');
  const rmTo = continuation('RM', at(16000, 2800), 'down');

  const pin = (o: { id: EntityId } | string, connectionId: string): WireEnd => ({
    type: 'connection',
    objectId: typeof o === 'string' ? o : o.id,
    connectionId,
  });
  const link = (objectId: EntityId): WireEnd => ({ type: 'connector', objectId });
  const wire = (from: WireEnd, to: WireEnd, vertices: Point[] = [], color: string | null = null) =>
    def(
      run(
        editor,
        drawWire({
          pageId,
          from,
          to,
          vertices,
          attributes: { crossSection: 1500, color },
        }),
      )[0],
    );

  // Hauptstromkreis bis zu den Klemmen
  wire(link(l1), pin(q1, 'c1'));
  wire(link(l2), pin(q1, 'c3'));
  wire(link(l3), pin(q1, 'c5'));
  wire(pin(q1, 'c2'), pin(q2main, 'c1'));
  wire(pin(q1, 'c4'), pin(q2main, 'c3'));
  wire(pin(q1, 'c6'), pin(q2main, 'c5'));
  wire(pin(q2main, 'c2'), pin(f1, 'c1'));
  wire(pin(q2main, 'c4'), pin(f1, 'c3'));
  wire(pin(q2main, 'c6'), pin(f1, 'c5'));
  wire(pin(f1, 'c2'), pin(def(x1u), 'c1'));
  wire(pin(f1, 'c4'), pin(def(x1v), 'c1'));
  wire(pin(f1, 'c6'), pin(def(x1w), 'c1'));
  wire(link(pe), pin(def(x1pe), 'c1'));
  const cableWires = [
    wire(pin(def(x1u), 'c2'), pin(m1, 'c1')),
    wire(pin(def(x1v), 'c2'), pin(m1, 'c2')),
    wire(pin(def(x1w), 'c2'), pin(m1, 'c3')),
    wire(pin(def(x1pe), 'c2'), pin(m1, 'c4'), [at(6400, 19200), at(4800, 19200)]),
  ];
  wire(pin(a1, 'c1'), pin(f1nc, 'c1'), [], 'RD');
  wire(pin(f1nc, 'c2'), pin(q2coil, 'c1'), [], 'RD');
  wire(pin(q2coil, 'c2'), link(n), [], 'BU');
  wire(link(supply), pin(q2aux, 'c1'), [], 'RD');
  wire(pin(q2aux, 'c2'), link(rmFrom), [], 'RD');
  wire(link(rmTo), pin(def(x15), 'c1'), [], 'RD');
  wire(pin(def(x16), 'c2'), { type: 'free', point: at(16800, 6000) }, [], 'RD');

  must(
    editor.execute(
      cableCommandFactories.createCable({
        device: { functionNodeId: null, locationNodeId: null, productCode: 'W1' },
        cableTypeId: null,
      }),
    ),
  );
  const cable = def([...state().cables.values()][0]);
  must(
    editor.execute(
      cableCommandFactories.addCores(
        cable.id,
        [1, 2, 3, 4].map((i) => ({
          designation: String(i),
          color: null,
          crossSection: 1500,
          role: i === 4 ? 'protectiveEarth' : 'conductor',
        })),
        null,
      ),
    ),
  );
  must(editor.execute(cableCommandFactories.assignCores(cableWires, cable.id, 'byOrder')));

  must(
    editor.execute(
      articleCommandFactories.assignArticle({
        owners: [{ kind: 'device', id: device('Q1') }],
        article: articleData('MS-2,2', { manufacturer: 'Beispielwerk Nord' }),
        quantity: 1000,
      }),
    ),
  );
  run(editor, {
    labelKey: 'test',
    prepare: ({ generateId }) => {
      const id = generateId();
      return {
        ok: true,
        value: {
          changes: [
            {
              kind: 'pageObject',
              id,
              before: null,
              after: {
                id,
                pageId,
                layerId: '00000000-0000-4000-8000-000000000102',
                z: 1,
                kind: 'text',
                position: at(8000, 2000),
                content: 'Motorabgang {{leistung}}',
                height: 350,
                rotation: 0,
                hAlign: 'left',
                vAlign: 'baseline',
                font: 'standard',
                color: null,
              },
            },
          ],
        },
      };
    },
  });
  const motor = def(state().devices.get(device('M1')));
  must(
    editor.execute({
      labelKey: 'test',
      prepare: () => ({
        ok: true,
        value: {
          changes: [
            {
              kind: 'device',
              id: motor.id,
              before: motor,
              after: { ...motor, description: '{{funktion}}' },
            },
          ],
        },
      }),
    }),
  );
  return { editor, pageId, objectIds: [...state().pageObjects.keys()], device };
}

/** Leitungen des Leistungswegs (bis zu den Klemmen) und der Steuerung nach Farbe. */
export function feederWires(feeder: Feeder, color: string | null): WireObject[] {
  return [...feeder.editor.getState().pageObjects.values()].filter(
    (o): o is WireObject => o.kind === 'wire' && o.attributes.color === color,
  );
}

/** Makro mit den drei Wertesätzen der Fixture. */
export function feederMacro(): { macro: Macro; notices: readonly MacroNotice[] } {
  const feeder = buildFeeder();
  const state = feeder.editor.getState();
  const assignment = def([...state.articleAssignments.values()][0]);
  const extra = ['MS-0,75', 'MS-4'];
  for (const order of extra) {
    must(
      feeder.editor.execute(
        articleCommandFactories.upsertProjectArticles([
          articleData(order, { manufacturer: 'Beispielwerk Nord' }),
        ]),
      ),
    );
  }
  const article = (order: string): EntityId =>
    def([...feeder.editor.getState().articles.values()].find((a) => a.orderNumber === order)).id;
  const sections: MacroBinding[] = feederWires(feeder, null).map((w) => ({
    field: 'wire.crossSection',
    objectId: w.id,
  }));
  const set = (name: string, section: string, order: string) => ({
    name,
    values: { leistung: name, querschnitt: section, schutzschalter: article(order) },
  });
  return must(
    createMacro(feeder.editor.getState(), feeder.objectIds, {
      id: MacroId,
      name: 'Motorabgang Direktstart',
      description: 'Motorschutzschalter, Schütz, Überlast, Klemmen, Kabel und SPS-Ausgang',
      category: 'Antriebe',
      keywords: ['motor', 'direktstart'],
      placeholders: [
        { key: 'leistung', kind: 'text', label: 'Leistung', defaultValue: '2,2 kW', bindings: [] },
        { key: 'funktion', kind: 'text', label: 'Funktion', defaultValue: 'Pumpe', bindings: [] },
        {
          key: 'querschnitt',
          kind: 'crossSection',
          label: 'Querschnitt',
          defaultValue: '1500',
          bindings: sections,
        },
        {
          key: 'schutzschalter',
          kind: 'article',
          label: 'Schutzschalter',
          defaultValue: article('MS-2,2'),
          bindings: [{ field: 'articleAssignment.article', assignmentId: assignment.id }],
        },
      ],
      valueSets: [
        set('0,75 kW', '1500', 'MS-0,75'),
        set('2,2 kW', '1500', 'MS-2,2'),
        set('4 kW', '2500', 'MS-4'),
      ],
    }),
  );
}
