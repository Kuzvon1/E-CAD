import { describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  MacroBudget,
  buildMacroPreview,
  computeCrossReferences,
  createDocumentEditor,
  createDocumentState,
  createMacro,
  findMacroPageProblem,
  insertMacro,
  planMacroInsert,
  cableCommandFactories,
  drawWire,
  placeContinuation,
  placeSymbol,
  type DocumentEditor,
  type EntityId,
  type Macro,
  type PageKind,
  type SymbolDefinition,
} from '../../src/index';
import {
  TestConnectionGrid,
  TestLibraryId,
  TestLibraryVersion,
  createSequentialIdGenerator,
  generatePerfObjects,
  buildEmptySnapshot,
} from '../../src/test-support/index';
import { bestOfMs, canon, def, must } from '../helpers';
import { otherSymbols } from '../discipline/helpers';
import { insert, motorMacro, netsOf, optionsFor, targetProject } from './helpers';
import { buildFeeder, newEditor, pageOf, run, symbolDefinition, MacroId } from './motorFeeder';

const meta = {
  id: MacroId,
  name: 'Ausschnitt',
  description: '',
  category: '',
  keywords: [],
  placeholders: ['leistung', 'funktion'].map((key) => ({
    key,
    kind: 'text' as const,
    label: key,
    defaultValue: '',
    bindings: [],
  })),
  valueSets: [],
};

const reasonOf = (r: { ok: boolean; error?: { params?: Record<string, unknown> } }): unknown =>
  r.ok ? 'ok' : r.error?.params?.['reason'];

function place(
  editor: DocumentEditor,
  pageId: EntityId,
  definition: SymbolDefinition,
  position: { x: number; y: number },
): EntityId {
  return def(
    run(
      editor,
      placeSymbol({
        pageId,
        source: {
          type: 'library',
          libraryId: TestLibraryId,
          libraryVersion: TestLibraryVersion,
          connectionGrid: TestConnectionGrid,
          definition,
        },
        placement: { position, rotation: 0, mirrored: false },
        device: { type: 'new' },
      }),
    )[0],
  );
}

/** Spule und Hilfskontakt des Schützes: der Steuerteil. */
function controlMacro() {
  const feeder = buildFeeder();
  const state = feeder.editor.getState();
  const k1 = feeder.device('K1');
  const ids = state.getDeviceObjectIds(k1).filter((id) => {
    const o = state.pageObjects.get(id);
    return (
      o?.kind === 'symbol' &&
      state.projectSymbols.get(o.symbolId)?.definition.functionKind !== 'powerContactNO'
    );
  });
  return { ...must(createMacro(state, ids, meta)), source: k1 };
}

describe('Steuerteil an ein vorhandenes Schütz', () => {
  it('meldet beim Erstellen den fehlenden Teil und ergibt ein Gerät mit vollständigem Kontaktspiegel', () => {
    const { macro, notices, source } = controlMacro();
    expect(notices).toContainEqual({ code: 'devicePartial', deviceId: source });

    const editor = newEditor('existing');
    const pageId = pageOf(editor, 'Ziel');
    const [main] = run(
      editor,
      placeSymbol({
        pageId,
        source: {
          type: 'library',
          libraryId: 'ecad.iec60617',
          libraryVersion: '1.0.0',
          connectionGrid: 400,
          definition: symbolDefinition('contactor.main.3p'),
        },
        placement: { position: { x: 4000, y: 4000 }, rotation: 0, mirrored: false },
        device: { type: 'new', productCode: 'Q7' },
      }),
    );
    const target = def([...editor.getState().devices.values()][0]).id;
    const options = {
      targetPageId: pageId,
      position: { x: 20_000, y: 4000 },
      values: {},
      builtinLibraries: [],
      deviceTargets: { [source]: target },
    };
    const plan = must(planMacroInsert(editor.getState(), macro, options));
    expect(plan.devices).toEqual([
      {
        sourceDeviceId: source,
        sourceCode: 'K1',
        designation: '-Q7',
        kind: 'device',
        action: 'target',
      },
    ]);
    must(editor.execute(insertMacro(macro, options)));
    const s = editor.getState();
    expect(s.devices.size).toBe(1);
    const reference = def(computeCrossReferences(s).devices.get(target));
    const kindOf = (objectId: EntityId): string | undefined => {
      const o = s.pageObjects.get(objectId);
      return o?.kind === 'symbol'
        ? s.projectSymbols.get(o.symbolId)?.definition.functionKind
        : undefined;
    };
    expect(kindOf(def(reference.main).location.objectId)).toBe('contactorCoil');
    expect(reference.secondaries.map((r) => kindOf(r.location.objectId)).sort()).toEqual([
      'contactNO',
      'powerContactNO',
    ]);
    expect(s.getDeviceObjectIds(target)).toContain(main);
  });

  it('lehnt ein unpassendes Ziel ab', () => {
    const target = targetProject();
    const macro = motorMacro();
    insert(target, macro, 0);
    const s = target.editor.getState();
    const strip = def([...s.terminalStrips.values()][0]).deviceId;
    const cable = def([...s.cables.values()][0]).deviceId;
    const source = def(macro.content.devices.find((d) => d.productCode === 'K1')).id;
    for (const wrong of [strip, cable, def(s.plcModules.get(target.moduleId)).deviceId]) {
      const r = planMacroInsert(
        s,
        macro,
        optionsFor(target, macro, 1, { deviceTargets: { [source]: wrong } }),
      );
      expect(reasonOf(r)).toBe('macroTargetNotAllowed');
    }
  });
});

describe('SPS-Kanäle', () => {
  const macro = motorMacro();
  const plcDevice = def(macro.content.devices.find((d) => d.productCode === 'A1')).id;

  it('nimmt die nächsten freien Kanäle', () => {
    const target = targetProject();
    const extra = { plcTargets: { [plcDevice]: target.moduleId } };
    const plan = must(
      planMacroInsert(target.editor.getState(), macro, optionsFor(target, macro, 0, extra)),
    );
    expect(plan.devices.find((d) => d.sourceDeviceId === plcDevice)).toMatchObject({
      designation: '-A1',
      kind: 'plcModule',
      action: 'target',
    });
    insert(target, macro, 0, extra);
    insert(target, macro, 1, extra);
    const s = target.editor.getState();
    expect([...s.devices.values()].filter((d) => d.productCode.startsWith('A'))).toHaveLength(1);
    const assigned = s
      .getPlcChannelIds(target.moduleId)
      .filter((id) => s.getPlcChannelUsage(id).length === 1)
      .map((id) => s.plcChannels.get(id)?.name);
    expect(assigned).toEqual(['DO0', 'DO1']);
    const nets = netsOf(s).join('\n');
    expect(nets).toContain('"-A1:Q0","-F1:95"');
    expect(nets).toContain('"-A1:Q1","-F2:95"');
  });

  it('zu wenige Kanäle: Fehler, nichts eingefügt', () => {
    const target = targetProject(1);
    const extra = { plcTargets: { [plcDevice]: target.moduleId } };
    insert(target, macro, 0, extra);
    const before = canon(target.editor.getState());
    const options = optionsFor(target, macro, 1, extra);
    expect(reasonOf(planMacroInsert(target.editor.getState(), macro, options))).toBe(
      'plc.notEnoughFreeChannels',
    );
    expect(reasonOf(target.editor.execute(insertMacro(macro, options)))).toBe(
      'plc.notEnoughFreeChannels',
    );
    expect(canon(target.editor.getState())).toBe(before);
  });

  it('unbekannte Baugruppe', () => {
    const target = targetProject();
    const r = planMacroInsert(
      target.editor.getState(),
      macro,
      optionsFor(target, macro, 0, { plcTargets: { [plcDevice]: 'x' } }),
    );
    expect(reasonOf(r)).toBe('plc.unknownModule');
  });
});

describe('createMacro', () => {
  it('nimmt Kabel und Adern auch ohne Definitionslinie mit, mit Linie ebenso', () => {
    const feeder = buildFeeder();
    const state = feeder.editor.getState();
    const without = must(createMacro(state, feeder.objectIds, meta)).macro;
    expect(without.content.objects.some((o) => o.kind === 'cableDefinition')).toBe(false);
    expect(without.content.cables).toHaveLength(1);
    expect(without.content.cableCores).toHaveLength(4);

    const cable = def([...state.cables.values()][0]);
    const [line] = run(
      feeder.editor,
      cableCommandFactories.placeCableDefinition({
        pageId: feeder.pageId,
        start: { x: 3600, y: 14_400 },
        end: { x: 6800, y: 14_400 },
        cable: { type: 'existing', cableId: cable.id },
        strategy: 'byOrder',
        assignCrossedWires: false,
      }),
    );
    const withLine = must(
      createMacro(feeder.editor.getState(), [...feeder.objectIds, def(line)], meta),
    ).macro;
    const target = targetProject();
    insert(target, withLine, 0);
    insert(target, withLine, 1);
    const s = target.editor.getState();
    expect(
      [...s.cables.values()].map((c) => s.devices.get(c.deviceId)?.productCode).sort(),
    ).toEqual(['W1', 'W2']);
    expect(s.cableCores.size).toBe(8);
  });

  it('meldet geschnittene Leitungen und unbenutzte Platzhalter', () => {
    const feeder = buildFeeder();
    const state = feeder.editor.getState();
    const wire = def([...state.pageObjects.values()].find((o) => o.kind === 'wire'));
    const r = must(
      createMacro(state, [wire.id], {
        ...meta,
        placeholders: [{ key: 'nie', kind: 'text', label: '', defaultValue: '', bindings: [] }],
      }),
    );
    expect(r.notices).toEqual([
      { code: 'wireCut', objectId: wire.id },
      { code: 'placeholderUnused', key: 'nie' },
    ]);
  });

  it('lehnt leere und seitenübergreifende Auswahlen ab', () => {
    const feeder = buildFeeder();
    expect(reasonOf(createMacro(feeder.editor.getState(), [], meta))).toBe('macroEmpty');
    const other = pageOf(feeder.editor, 'Zweite');
    const [id] = run(
      feeder.editor,
      placeContinuation({
        pageId: other,
        position: { x: 4000, y: 4000 },
        direction: 'up',
        name: 'a',
      }),
    );
    expect(
      reasonOf(createMacro(feeder.editor.getState(), [def(id), def(feeder.objectIds[0])], meta)),
    ).toBe('macroSeveralPages');
  });

  it('vergibt bei gleichen Kennzeichen an verschiedenen Orten eindeutige Nummern', () => {
    const editor = newEditor('codes');
    const a = pageOf(editor, 'A');
    const first = place(editor, a, otherSymbols.single, { x: 4000, y: 4000 });
    const second = place(editor, a, otherSymbols.single, { x: 8000, y: 4000 });
    const s = editor.getState();
    const devices = [...s.devices.values()];
    const snapshot = {
      ...buildEmptySnapshot(),
      pages: [...s.pages.values()],
      structureNodes: [
        {
          id: createSequentialIdGenerator('node')(),
          aspect: 'location' as const,
          parentId: null,
          code: 'S1',
          description: '',
          sortOrder: 0,
        },
      ],
      projectSymbols: [...s.projectSymbols.values()],
      pageObjects: [...s.pageObjects.values()],
      devices: devices.map((d, i) => ({
        ...d,
        productCode: 'K1',
        locationNodeId: i === 0 ? null : createSequentialIdGenerator('node')(),
      })),
    };
    const state = must(createDocumentState(snapshot));
    const macro = must(createMacro(state, [first, second], meta)).macro;
    expect(macro.content.devices.map((d) => d.productCode).sort()).toEqual(['K1', 'K2']);
    expect(macro.content.devices.every((d) => d.locationNodeId === null)).toBe(true);
  });
});

/** Ventil mit Leitung und paarweiser Unterbrechungsstelle auf einer Seite der Art `kind`. */
function disciplineMacro(kind: PageKind, definition: SymbolDefinition): Macro {
  const editor = newEditor(`d-${kind}`);
  const pageId = pageOf(editor, 'Quelle', kind as 'schematic');
  const symbol = place(editor, pageId, definition, { x: 4000, y: 4000 });
  const connectors = ['unten', 'oben'].map((_, i) =>
    def(
      run(
        editor,
        placeContinuation({
          pageId,
          position: { x: 4000 + i * 4000, y: 2000 },
          direction: 'down',
          name: 'P',
        }),
      )[0],
    ),
  );
  must(
    editor.execute(
      drawWire({
        pageId,
        from: { type: 'connector', objectId: def(connectors[0]) },
        to: { type: 'connection', objectId: symbol, connectionId: 'c1' },
        vertices: [],
      }),
    ),
  );
  return must(createMacro(editor.getState(), [...editor.getState().pageObjects.keys()], meta))
    .macro;
}

describe('Fachrichtungen', () => {
  const cases = [
    ['fluid', otherSymbols.fluid, ['fluid', 'process'], ['schematic', 'singleLine']],
    ['process', otherSymbols.process, ['process', 'fluid'], ['schematic', 'singleLine']],
    ['singleLine', otherSymbols.single, ['singleLine'], ['schematic', 'fluid', 'process']],
    ['schematic', symbolDefinition('coil.general'), ['schematic', 'overview'], ['fluid']],
  ] as const;

  it.each(cases)(
    '%s: Makro entsteht und geht nur auf passende Seiten',
    (kind, definition, fits, not) => {
      const macro = disciplineMacro(kind, definition);
      expect(macro.discipline).toBe(kind === 'schematic' ? 'electrical' : kind);
      must(buildMacroPreview(macro, {}));
      const editor = newEditor(`t-${kind}`);
      for (const target of fits) {
        const targetPageId = pageOf(editor, `ja ${target}`, target as 'schematic');
        must(
          editor.execute(
            insertMacro(macro, {
              targetPageId,
              position: { x: 4000, y: 4000 },
              values: {},
              builtinLibraries: [],
            }),
          ),
        );
      }
      const before = canon(editor.getState());
      for (const target of not) {
        const targetPageId = pageOf(editor, `nein ${target}`, target as 'schematic');
        const options = {
          targetPageId,
          position: { x: 4000, y: 4000 },
          values: {},
          builtinLibraries: [],
        };
        const state = editor.getState();
        expect(['representationNotAllowed', 'notOnThisPageKind']).toContain(
          reasonOf(planMacroInsert(state, macro, options)),
        );
        expect(editor.execute(insertMacro(macro, options)).ok).toBe(false);
      }
      expect(editor.getState().pageObjects.size).toBe(
        must(createDocumentState(JSON.parse(before) as never)).pageObjects.size,
      );
    },
  );

  it('zählt Unterbrechungsstellen je Fachrichtung', () => {
    const macro = disciplineMacro('fluid', otherSymbols.fluid);
    const editor = newEditor('count');
    const electrical = pageOf(editor, 'E');
    run(
      editor,
      placeContinuation({
        pageId: electrical,
        position: { x: 4000, y: 4000 },
        direction: 'up',
        name: 'P',
      }),
    );
    const fluid = pageOf(editor, 'F', 'fluid' as 'schematic');
    const options = {
      targetPageId: fluid,
      position: { x: 4000, y: 4000 },
      values: {},
      builtinLibraries: [],
    };
    expect(must(planMacroInsert(editor.getState(), macro, options)).continuations).toEqual([
      { name: 'P', insertedName: 'P', action: 'new' },
    ]);
    must(editor.execute(insertMacro(macro, options)));
    expect(must(planMacroInsert(editor.getState(), macro, options)).continuations).toEqual([
      { name: 'P', insertedName: 'P.2', action: 'renamed' },
    ]);
  });

  it('nennt den Grund auch ohne Zielzustand', () => {
    const macro = motorMacro();
    expect(findMacroPageProblem(macro, 'electrical')).toBeNull();
    expect(findMacroPageProblem(macro, 'singleLine')).not.toBeNull();
    expect(findMacroPageProblem(macro, 'fluid')).toBe('representationNotAllowed');
  });
});

describe('Vorschau und Budgets', () => {
  it('setzt Werte ein und legt den Bezugspunkt in den Ursprung', () => {
    const macro = motorMacro();
    const preview = must(buildMacroPreview(macro, { funktion: 'Band' }));
    expect(preview.snapshot.pages).toHaveLength(1);
    expect(preview.snapshot.pageObjects).toHaveLength(macro.content.objects.length);
    expect(preview.snapshot.devices.find((d) => d.productCode === 'M1')?.description).toBe('Band');
    expect(preview.size.width).toBeGreaterThan(10_000);
    expect(preview.size.height).toBeGreaterThan(15_000);
    expect(buildMacroPreview(macro, { nix: '' }).ok).toBe(false);
  });

  /** 200 Objekte: das Makro des Abgangs, vervielfacht über Texte. */
  function largeMacro(): Macro {
    const macro = motorMacro();
    const text = def(macro.content.objects.find((o) => o.kind === 'text'));
    const id = createSequentialIdGenerator('many');
    const extra = Array.from({ length: 200 - macro.content.objects.length }, (_, i) => ({
      ...text,
      id: id(),
      z: 10 + i,
    }));
    return {
      ...macro,
      content: { ...macro.content, objects: [...macro.content.objects, ...extra] },
    };
  }

  it('hält die Budgets im großen Projekt', () => {
    const ids = createSequentialIdGenerator('big');
    const pages = Array.from({ length: 500 }, (_, i) => ({
      id: ids(),
      kind: 'schematic' as const,
      functionNodeId: null,
      locationNodeId: null,
      number: i + 1,
      title: '',
      format: 'A3' as const,
      orientation: 'landscape' as const,
      templateId: BuiltinIds.defaultTitleBlockTemplate,
      gridSize: null,
      fieldValues: {},
    }));
    const pageObjects = pages.flatMap((p, i) => generatePerfObjects(p.id, 153, i + 1));
    const state = must(createDocumentState({ ...buildEmptySnapshot(), pages, pageObjects }));
    const editor = createDocumentEditor(state, {
      generateId: createSequentialIdGenerator('bigrun'),
      now: () => 0,
    });
    const macro = largeMacro();
    const options = {
      targetPageId: def(pages[0]).id,
      position: { x: 4000, y: 4000 },
      values: {},
      builtinLibraries: [],
    };
    const command = insertMacro(macro, options);
    const generateId = createSequentialIdGenerator('budget');
    const insertMs = bestOfMs(
      5,
      () => {
        must(command.prepare({ state: editor.getState(), generateId }));
      },
      MacroBudget.insertMs,
    );
    expect(insertMs).toBeLessThanOrEqual(MacroBudget.insertMs);
    const previewMs = bestOfMs(5, () => must(buildMacroPreview(macro, {})), MacroBudget.previewMs);
    expect(previewMs).toBeLessThanOrEqual(MacroBudget.previewMs);
  });
});
