/** Regressionen zu docs/reviews/M11-review.md: W1, W2, N1, N2 und N6. */
import { describe, expect, it } from 'vitest';
import { builtinLibraries, builtinLibrary } from '../../../symbols/src/index';
import {
  copyToClipboard,
  createPluginEditCommand,
  createPotential,
  drawWire,
  duplicateObjects,
  insertMacro,
  pasteObjects,
  placeContinuation,
  placeSymbol,
  planMacroInsert,
  type ClipboardPayload,
  type DocumentEditor,
  type EntityId,
  type Macro,
  type PageKind,
  type ProjectSymbol,
  type SymbolDefinition,
} from '../../src/index';
import { def, must } from '../helpers';
import { otherSymbols } from '../discipline/helpers';
import { insert, motorMacro, optionsFor, targetProject } from './helpers';
import { newEditor, pageOf, run, symbolDefinition } from './motorFeeder';

const reasonOf = (r: { ok: boolean; error?: { params?: Record<string, unknown> } }): unknown =>
  r.ok ? 'ok' : r.error?.params?.['reason'];

const page = (editor: DocumentEditor, kind: PageKind, title: string = kind): EntityId =>
  pageOf(editor, title, kind as 'schematic');

function place(
  editor: DocumentEditor,
  pageId: EntityId,
  definition: SymbolDefinition,
  x = 4000,
): EntityId {
  return def(
    run(
      editor,
      placeSymbol({
        pageId,
        source: {
          type: 'library',
          libraryId: 'ecad.test',
          libraryVersion: '1.0.0',
          connectionGrid: 400,
          definition,
        },
        placement: { position: { x, y: 8000 }, rotation: 0, mirrored: false },
        device: { type: 'new' },
      }),
    )[0],
  );
}

/** Symbol, Linie und Unterbrechungsstelle `24V` auf einer Seite der Art `kind`, als Zwischenablage. */
function clipboard(kind: PageKind, definition: SymbolDefinition): ClipboardPayload {
  const editor = newEditor(`clip-${kind}`);
  const pageId = page(editor, kind);
  const symbol = place(editor, pageId, definition);
  const [link] = run(
    editor,
    placeContinuation({ pageId, position: { x: 4000, y: 2000 }, direction: 'down', name: '24V' }),
  );
  run(
    editor,
    drawWire({
      pageId,
      from: { type: 'connector', objectId: def(link) },
      to: { type: 'connection', objectId: symbol, connectionId: 'c1' },
      vertices: [],
    }),
  );
  return copyToClipboard(editor.getState(), [...editor.getState().pageObjects.keys()], 'quelle');
}

const sources: Readonly<Record<string, [PageKind, SymbolDefinition]>> = {
  schematic: ['schematic', symbolDefinition('coil.general')],
  singleLine: ['singleLine', otherSymbols.single],
  fluid: ['fluid', otherSymbols.fluid],
  process: ['process', otherSymbols.process],
};

function paste(
  payload: ClipboardPayload,
  target: PageKind,
  designation: 'keep' | 'renumber' = 'renumber',
): { reason: unknown; editor: DocumentEditor } {
  const editor = newEditor(`paste-${target}`);
  const targetPageId = page(editor, target);
  const r = editor.execute(
    pasteObjects(payload, {
      targetPageId,
      position: { x: 8000, y: 4000 },
      designation,
      projectId: 'ziel',
    }),
  );
  return { reason: reasonOf(r), editor };
}

describe('W1: Einfügen prüft die Fachrichtung wie Makros', () => {
  it.each([
    ['singleLine', 'schematic'],
    ['schematic', 'singleLine'],
    ['fluid', 'schematic'],
    ['schematic', 'fluid'],
    ['process', 'singleLine'],
  ] as const)('lehnt %s → %s ab', (from, to) => {
    const payload = clipboard(...def(sources[from]));
    for (const mode of ['keep', 'renumber'] as const) {
      const r = paste(payload, to, mode);
      expect(['notOnThisPageKind', 'representationNotAllowed']).toContain(r.reason);
      expect(r.editor.getState().pageObjects.size).toBe(0);
    }
  });

  it.each([
    ['singleLine', 'schematic'],
    ['schematic', 'singleLine'],
    ['fluid', 'schematic'],
  ] as const)('lehnt Linien und Verbinder ohne Symbol %s → %s ab', (from, to) => {
    const payload = clipboard(...def(sources[from]));
    for (const kind of ['wire', 'continuation'] as const) {
      const only = {
        ...payload,
        objects: payload.objects
          .filter((o) => o.kind === kind)
          .map((o) =>
            o.kind === 'wire'
              ? {
                  ...o,
                  from: { type: 'free' as const, point: { x: 4000, y: 2000 } },
                  to: { type: 'free' as const, point: { x: 4000, y: 8000 } },
                }
              : o,
          ),
        devices: [],
        projectSymbols: [],
      };
      expect(paste(only, to).reason).toBe('notOnThisPageKind');
    }
  });

  it.each([
    ['schematic', 'schematic'],
    ['schematic', 'overview'],
    ['singleLine', 'singleLine'],
    ['fluid', 'process'],
    ['process', 'fluid'],
  ] as const)('lässt %s → %s zu', (from, to) => {
    expect(paste(clipboard(...def(sources[from])), to).reason).toBe('ok');
  });

  it('lässt Grafik und Texte überall hin', () => {
    const source = clipboard(...def(sources['fluid']));
    const text = {
      kind: 'text' as const,
      id: '0000cccc-0000-4000-8000-000000000001',
      pageId: def(source.objects[0]).pageId,
      layerId: def(source.objects[0]).layerId,
      z: 1,
      position: { x: 4000, y: 4000 },
      content: 'Hinweis',
      height: 350,
      rotation: 0,
      hAlign: 'left' as const,
      vAlign: 'baseline' as const,
      font: 'standard' as const,
      color: null,
    };
    const payload = { ...source, objects: [text], devices: [], projectSymbols: [] };
    for (const to of ['schematic', 'singleLine', 'process'] as const) {
      expect(paste(payload, to).reason).toBe('ok');
    }
  });

  it('behandelt Nutzlasten ohne Angabe wie bisher und dupliziert auf jeder Seitenart', () => {
    const { discipline: _drop, ...old } = clipboard(...def(sources['singleLine']));
    expect(paste(old, 'schematic').reason).toBe('ok');
    const editor = paste(clipboard(...def(sources['fluid'])), 'fluid').editor;
    must(
      editor.execute(
        duplicateObjects(
          [...editor.getState().pageObjects.keys()],
          { x: 4000, y: 0 },
          { designation: 'renumber' },
        ),
      ),
    );
  });
});

const catalogSymbol = (key: string): SymbolDefinition =>
  def(builtinLibrary.symbols.find((s) => s.key === key));

/** Makro mit einem Symbol, das sich als `contact.no` der mitgelieferten Bibliothek ausgibt. */
function forged(definition: Partial<SymbolDefinition>, key = 'contact.no'): Macro {
  const base = motorMacro();
  const symbol = def<ProjectSymbol>(
    base.content.projectSymbols.find((s) => s.definition.key === 'contact.no'),
  );
  const instance = def(
    base.content.objects.find((o) => o.kind === 'symbol' && o.symbolId === symbol.id),
  );
  if (instance.kind !== 'symbol') throw new Error('symbol');
  return {
    ...base,
    placeholders: [],
    valueSets: [],
    content: {
      ...base.content,
      objects: [{ ...instance, connectionNames: {} }],
      devices: base.content.devices.filter((d) => d.id === instance.deviceId),
      projectSymbols: [{ ...symbol, definition: { ...symbol.definition, ...definition, key } }],
      potentials: [],
      terminalStrips: [],
      stripEntries: [],
      terminalBridges: [],
      cables: [],
      cableCores: [],
      articles: [],
      articleAssignments: [],
    },
  };
}

const nc = (): Partial<SymbolDefinition> => {
  const { graphics, functionKind, connections } = catalogSymbol('contact.nc');
  return { graphics, functionKind, connections, revision: 999 };
};

describe('W2: Symbole aus Makros gegen den Katalog', () => {
  const insertInto = (macro: Macro) => {
    const target = targetProject();
    const options = optionsFor(target, macro);
    const plan = must(planMacroInsert(target.editor.getState(), macro, options));
    must(target.editor.execute(insertMacro(macro, options)));
    return { plan, symbols: [...target.editor.getState().projectSymbols.values()], target };
  };

  it('führt ein abweichendes Symbol als eigenes Projektsymbol und nennt es', () => {
    const { plan, symbols, target } = insertInto(forged(nc()));
    expect(plan.ownSymbols).toEqual([
      expect.objectContaining({ libraryId: 'ecad.iec60617', key: 'contact.no', reason: 'differs' }),
    ]);
    expect(symbols.map((s) => [s.libraryId, s.definition.key, s.libraryVersion])).toEqual([
      ['project', 'contact.no', ''],
    ]);
    // Der Schließer aus der Bibliothek bleibt ein Schließer.
    must(
      target.editor.execute(
        placeSymbol({
          pageId: target.pageId,
          source: {
            type: 'library',
            libraryId: builtinLibrary.libraryId,
            libraryVersion: builtinLibrary.version,
            connectionGrid: builtinLibrary.connectionGrid,
            definition: catalogSymbol('contact.no'),
          },
          placement: { position: { x: 30_000, y: 4000 }, rotation: 0, mirrored: false },
          device: { type: 'new' },
        }),
      ),
    );
    const library = def(
      target.editor.getState().findProjectSymbol(builtinLibrary.libraryId, 'contact.no'),
    );
    expect(library.definition.functionKind).toBe('contactNO');
  });

  it('nimmt bei gleicher elektrischer Bedeutung die Katalogfassung', () => {
    const { plan, symbols } = insertInto(forged({ graphics: nc().graphics ?? [], revision: 999 }));
    expect(plan.ownSymbols).toEqual([]);
    expect(symbols).toHaveLength(1);
    expect(def(symbols[0]).definition).toEqual(catalogSymbol('contact.no'));
  });

  it('führt einen unbekannten Schlüssel als eigenes Symbol', () => {
    const { plan, symbols } = insertInto(forged({}, 'contact.gibtesnicht'));
    expect(plan.ownSymbols.map((s) => s.reason)).toEqual(['unknown']);
    expect(symbols.map((s) => s.libraryId)).toEqual(['project']);
  });

  it('legt beim zweiten Einfügen keine zweite Kopie an', () => {
    const macro = forged(nc());
    const { target } = insertInto(macro);
    insert(target, macro, 1);
    expect(target.editor.getState().projectSymbols.size).toBe(1);
  });

  it('gilt auch für das Einfügen der Zwischenablage aus einem anderen Projekt', () => {
    const editor = newEditor('w2-paste');
    const targetPageId = page(editor, 'schematic');
    const macro = forged(nc());
    must(
      editor.execute(
        pasteObjects(macro.content, {
          targetPageId,
          position: { x: 8000, y: 8000 },
          designation: 'renumber',
          projectId: 'ziel',
          builtinLibraries,
        }),
      ),
    );
    expect([...editor.getState().projectSymbols.values()].map((s) => s.libraryId)).toEqual([
      'project',
    ]);
  });
});

describe('N1: gleichnamiges Potenzial anderer Art', () => {
  it('nennt beide Arten im Plan und lehnt nicht ab', () => {
    const target = targetProject();
    must(
      target.editor.execute(
        createPotential({
          name: 'N',
          type: 'PE',
          voltage: '',
          description: '',
          defaultColor: null,
          defaultCrossSection: null,
        } as never),
      ),
    );
    const macro = motorMacro();
    const plan = must(planMacroInsert(target.editor.getState(), macro, optionsFor(target, macro)));
    expect(plan.potentials.find((p) => p.name === 'N')).toEqual({
      name: 'N',
      action: 'existing',
      typeConflict: { inserted: 'N', existing: 'PE' },
    });
    insert(target, macro);
  });
});

describe('N2: Ziele', () => {
  const twice = () => {
    const target = targetProject();
    const macro = motorMacro();
    insert(target, macro, 0);
    const state = target.editor.getState();
    const source = (code: string): EntityId =>
      def(macro.content.devices.find((d) => d.productCode === code)).id;
    const existing = (code: string): EntityId =>
      def([...state.devices.values()].find((d) => d.productCode === code)).id;
    const reason = (deviceTargets: Record<string, string>): unknown =>
      reasonOf(planMacroInsert(state, macro, optionsFor(target, macro, 1, { deviceTargets })));
    return { source, existing, reason };
  };

  it('lehnt dasselbe Ziel für zwei Betriebsmittel ab', () => {
    const { source, existing, reason } = twice();
    expect(reason({ [source('K1')]: existing('K1'), [source('F1')]: existing('K1') })).toBe(
      'macroDuplicateTarget',
    );
  });

  it('lehnt ein Ziel mit unpassender Funktion ab', () => {
    const { source, existing, reason } = twice();
    expect(reason({ [source('M1')]: existing('K1') })).toBe('macroTargetNotAllowed');
    expect(reason({ [source('F1')]: existing('M1') })).toBe('macroTargetNotAllowed');
    expect(reason({ [source('K1')]: existing('K1') })).toBe('ok');
  });
});

describe('N6: Plugin auf nicht elektrischen Linien', () => {
  it.each(['singleLine', 'fluid', 'process'] as const)(
    'lehnt Querschnitt und Farbe auf %s ab',
    (kind) => {
      const editor = paste(clipboard(...def(sources[kind])), kind).editor;
      const wire = def([...editor.getState().pageObjects.values()].find((o) => o.kind === 'wire'));
      const edit = (change: Record<string, unknown>): unknown =>
        reasonOf(
          editor.execute(
            createPluginEditCommand({
              label: 'x',
              operations: [{ type: 'updateWire', id: wire.id, ...change }],
              macros: new Map(),
              builtinLibraries,
            }).command,
          ),
        );
      expect(edit({ crossSection: 1.5 })).toBe('notOnThisPageKind');
      expect(edit({ color: 'BU' })).toBe('notOnThisPageKind');
      expect(edit({ number: '7' })).toBe('ok');
    },
  );
});
