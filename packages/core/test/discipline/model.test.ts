import { describe, expect, it } from 'vitest';
import type {
  ChangeSet,
  Command,
  DocumentEditor,
  DocumentSnapshot,
  DocumentState,
  EntityChange,
  EntityId,
  PageKind,
  PageObject,
  SymbolDefinition,
  SymbolInstanceObject,
  WireObject,
} from '../../src/index';
import {
  applyChangeSet,
  assignDevice,
  buildNetlist,
  buildPropertySheet,
  compareStates,
  computeConnectivity,
  computeCrossReferences,
  computeObjectCrossReferences,
  copyToClipboard,
  createDeviceDesignationFormatter,
  createDocumentEditor,
  createDocumentState,
  createPage,
  createPropertyEditCommand,
  drawWire,
  findWiresCrossingSegment,
  getElectricalObjectIds,
  getPageDiscipline,
  numberWires,
  pasteObjects,
  placeCableDefinition,
  placeContinuation,
  placePotentialConnector,
  placeSymbol,
  serializeNetlist,
  setMainSymbol,
  toDocumentSnapshot,
  updatePage,
  updateProjectSymbolsFromLibrary,
  updateSymbolInstance,
  upsertProjectSymbol,
} from '../../src/index';
import {
  buildEmptySnapshot,
  createSequentialIdGenerator,
  testSymbols,
} from '../../src/test-support/index';
import { def, must } from '../helpers';
import { librarySource, otherSymbols } from './helpers';

const context = (state: DocumentState) => ({
  formatDesignation: createDeviceDesignationFormatter(
    state.structureNodes,
    state.settings.designationStyle,
  ),
});

const PROJECT = '00000000-0000-4000-8000-00000000aaaa';

function editorWith(...kinds: PageKind[]): { editor: DocumentEditor; pages: EntityId[] } {
  const editor = createDocumentEditor(must(createDocumentState(buildEmptySnapshot())), {
    generateId: createSequentialIdGenerator('m11-model'),
    now: () => 0,
  });
  for (const kind of kinds) must(editor.execute(createPage({ kind })));
  const pages = [...editor.getState().pages.values()]
    .sort((a, b) => a.number - b.number)
    .map((p) => p.id);
  return { editor, pages };
}

const run = (editor: DocumentEditor, command: Command): ChangeSet => must(editor.execute(command));

/** Kennung des neu angelegten Seitenobjekts eines Befehls. */
const created = (changes: ChangeSet): EntityId =>
  def(changes.changes.find((c) => c.kind === 'pageObject' && c.before === null)).id;

function place(
  editor: DocumentEditor,
  pageId: EntityId,
  definition: SymbolDefinition,
  deviceId?: EntityId,
  x = 4000,
): EntityId {
  return created(
    run(
      editor,
      placeSymbol({
        pageId,
        source: librarySource(definition),
        placement: { position: { x, y: 4000 }, rotation: 0, mirrored: false },
        device: deviceId === undefined ? { type: 'new' } : { type: 'existing', deviceId },
      }),
    ),
  );
}

const symbolAt = (state: DocumentState, id: EntityId): SymbolInstanceObject => {
  const o = state.pageObjects.get(id);
  if (o?.kind !== 'symbol') throw new Error('kein Symbol');
  return o;
};
const deviceOf = (state: DocumentState, id: EntityId): EntityId =>
  def(symbolAt(state, id).deviceId);
const roles = (state: DocumentState, ...ids: EntityId[]) =>
  ids.map((id) => symbolAt(state, id).role);

const freeWire = (editor: DocumentEditor, pageId: EntityId, y = 2000): EntityId =>
  created(
    run(
      editor,
      drawWire({
        pageId,
        from: { type: 'free', point: { x: 2000, y } },
        to: { type: 'free', point: { x: 8000, y } },
      }),
    ),
  );

const reasonOf = (r: { ok: boolean; error?: { params?: Record<string, unknown> } }): unknown =>
  r.ok ? 'ok' : r.error?.params?.['reason'];

/** Lehnt ein ChangeSet beim Schreiben UND dasselbe Ergebnis beim Laden ab. */
function rejectedBoth(state: DocumentState, changes: EntityChange[], reason: string): void {
  expect(reasonOf(applyChangeSet(state, { changes }))).toBe(reason);
  const snapshot = toDocumentSnapshot(state, 's', 0) as unknown as Record<string, { id: string }[]>;
  const lists: Partial<Record<EntityChange['kind'], string>> = {
    pageObject: 'pageObjects',
    projectSymbol: 'projectSymbols',
  };
  const next: Record<string, unknown> = { ...snapshot };
  for (const c of changes) {
    const key = def(lists[c.kind]);
    const list = (next[key] as { id: string }[]).filter((e) => e.id !== c.id);
    if (c.after !== null) list.push(c.after as { id: string });
    next[key] = list.sort((a, b) => (a.id < b.id ? -1 : 1));
  }
  expect(reasonOf(createDocumentState(next as unknown as DocumentSnapshot))).toBe(reason);
}

const replace = (o: PageObject, after: PageObject): EntityChange => ({
  kind: 'pageObject',
  id: o.id,
  before: o,
  after,
});

describe('Fachrichtung', () => {
  it('ordnet Seitenarten zu; overview bleibt elektrisch, unbekannte Seite auch', () => {
    const { editor, pages } = editorWith('schematic', 'overview', 'singleLine', 'fluid', 'process');
    const state = editor.getState();
    expect(pages.map((p) => getPageDiscipline(state, p))).toEqual([
      'electrical',
      'electrical',
      'singleLine',
      'fluid',
      'process',
    ]);
    expect(getPageDiscipline(state, 'unbekannt')).toBe('electrical');
  });

  it('getElectricalObjectIds liefert nur Darstellungen elektrischer Seiten', () => {
    const { editor, pages } = editorWith('schematic', 'singleLine');
    const coil = place(editor, pages[0] ?? '', testSymbols.coil);
    const device = deviceOf(editor.getState(), coil);
    place(editor, pages[1] ?? '', otherSymbols.single, device);
    expect(getElectricalObjectIds(editor.getState(), device)).toEqual([coil]);
  });
});

describe('Abnahme 5: Invarianten beim Schreiben und beim Laden', () => {
  function base() {
    const { editor, pages } = editorWith('schematic', 'fluid');
    const [schematic, fluid] = [pages[0] ?? '', pages[1] ?? ''];
    const coil = place(editor, schematic, testSymbols.coil);
    const valve = place(editor, fluid, otherSymbols.fluid);
    const wire = freeWire(editor, fluid);
    return { editor, schematic, fluid, coil, valve, wire, state: editor.getState() };
  }

  it('representationNotAllowed: Symbol am falschen Ort', () => {
    const { state, coil, valve, schematic, fluid } = base();
    const c = symbolAt(state, coil);
    rejectedBoth(state, [replace(c, { ...c, pageId: fluid })], 'representationNotAllowed');
    const v = symbolAt(state, valve);
    rejectedBoth(state, [replace(v, { ...v, pageId: schematic })], 'representationNotAllowed');
  });

  it('representationNotAllowed: nur das Projektsymbol ändert sich (auch über die Befehle)', () => {
    const { editor, state, valve } = base();
    const symbol = def(state.projectSymbols.get(symbolAt(state, valve).symbolId));
    const definition = { ...symbol.definition, representation: 'multiLine' as const };
    rejectedBoth(
      state,
      [{ kind: 'projectSymbol', id: symbol.id, before: symbol, after: { ...symbol, definition } }],
      'representationNotAllowed',
    );
    expect(reasonOf(editor.execute(upsertProjectSymbol({ ...symbol, definition })))).toBe(
      'representationNotAllowed',
    );
    expect(
      reasonOf(
        editor.execute(
          updateProjectSymbolsFromLibrary([
            { projectSymbolId: symbol.id, libraryVersion: '2.0.0', definition },
          ]),
        ),
      ),
    ).toBe('representationNotAllowed');
  });

  it('notOnThisPageKind: Ader, Verbinder, Kabellinie, Klemmen- und Kanalzuordnung', () => {
    const { state, wire, valve, fluid } = base();
    const w = state.pageObjects.get(wire) as WireObject;
    const some = '00000000-0000-4000-8000-0000000000ff';
    rejectedBoth(state, [replace(w, { ...w, cableCoreId: some })], 'notOnThisPageKind');
    const v = symbolAt(state, valve);
    const connection = def(state.projectSymbols.get(v.symbolId)).definition.connections[0];
    const id = def(connection).id;
    rejectedBoth(
      state,
      [replace(v, { ...v, stripAssignments: { [id]: { entryId: some, level: 1 } } })],
      'notOnThisPageKind',
    );
    rejectedBoth(
      state,
      [replace(v, { ...v, channelAssignments: { [id]: { channelId: some, terminal: 0 } } })],
      'notOnThisPageKind',
    );
    const common = { id: some, pageId: fluid, layerId: v.layerId, z: 9 };
    rejectedBoth(
      state,
      [
        {
          kind: 'pageObject',
          id: some,
          before: null,
          after: {
            ...common,
            kind: 'cableDefinition',
            deviceId: def(v.deviceId),
            start: { x: 0, y: 0 },
            end: { x: 400, y: 0 },
            label: null,
          },
        },
      ],
      'notOnThisPageKind',
    );
    const potential = {
      id: '00000000-0000-4000-8000-0000000000fe',
      name: 'L1',
      type: 'L' as const,
      voltage: '',
      description: '',
      defaultColor: null,
      defaultCrossSection: null,
    };
    const withPotential = must(
      applyChangeSet(state, {
        changes: [{ kind: 'potential', id: potential.id, before: null, after: potential }],
      }),
    );
    rejectedBoth(
      withPotential,
      [
        {
          kind: 'pageObject',
          id: some,
          before: null,
          after: {
            ...common,
            kind: 'potentialConnector',
            position: { x: 400, y: 400 },
            potentialId: potential.id,
            direction: 'down',
            label: null,
          },
        },
      ],
      'notOnThisPageKind',
    );
  });

  it('pageDisciplineInUse: Fachrichtung nur auf freien Seiten; gleiche Fachrichtung immer', () => {
    const { editor, schematic, fluid } = base();
    for (const [pageId, kind] of [
      [fluid, 'process'],
      [fluid, 'schematic'],
      [schematic, 'singleLine'],
    ] as const) {
      expect(reasonOf(editor.execute(updatePage(pageId, { kind })))).toBe('pageDisciplineInUse');
    }
    expect(editor.execute(updatePage(schematic, { kind: 'overview' })).ok).toBe(true);
    run(editor, createPage({ kind: 'process' }));
    const empty = def([...editor.getState().pages.values()].find((p) => p.kind === 'process'));
    expect(editor.execute(updatePage(empty.id, { kind: 'fluid' })).ok).toBe(true);
  });

  it('Werkzeuge für Potenzial und Kabel lehnen ab; neue Linien ohne Querschnitt und Farbe', () => {
    const { editor, fluid, wire } = base();
    const state = editor.getState();
    expect(
      editor.execute(
        placePotentialConnector({
          pageId: fluid,
          position: { x: 400, y: 400 },
          direction: 'down',
          potential: {
            type: 'new',
            definition: {
              name: 'L1',
              type: 'L',
              voltage: '',
              description: '',
              defaultColor: null,
              defaultCrossSection: null,
            },
          },
        }),
      ).ok,
    ).toBe(false);
    expect(
      editor.execute(
        placeCableDefinition({
          pageId: fluid,
          start: { x: 4000, y: 1000 },
          end: { x: 4000, y: 3000 },
          cable: {
            type: 'new',
            device: { functionNodeId: null, locationNodeId: null },
            cableTypeId: null,
          },
          assignCrossedWires: true,
          strategy: 'byOrder',
        }),
      ).ok,
    ).toBe(false);
    expect(findWiresCrossingSegment(state, fluid, { x: 4000, y: 0 }, { x: 4000, y: 9000 })).toEqual(
      [],
    );
    const attributes = (state.pageObjects.get(wire) as WireObject).attributes;
    expect([attributes.crossSection, attributes.color]).toEqual([null, null]);
  });
});

describe('Abnahme 6: Leitungen auf overview-Seiten zählen wie in M10', () => {
  it('Netzliste gleich der einer Stromlaufseite', () => {
    const { editor, pages } = editorWith('overview');
    const page = pages[0] ?? '';
    const a = place(editor, page, testSymbols.coil, undefined, 4000);
    const b = place(editor, page, testSymbols.coil, undefined, 12_000);
    run(
      editor,
      drawWire({
        pageId: page,
        from: { type: 'connection', objectId: a, connectionId: 'c1' },
        to: { type: 'connection', objectId: b, connectionId: 'c1' },
      }),
    );
    const netlist = (state: DocumentState): string =>
      serializeNetlist(
        buildNetlist({
          state,
          connectivity: computeConnectivity(state),
          formatDevice: createDeviceDesignationFormatter(
            state.structureNodes,
            state.settings.designationStyle,
          ),
        }),
      );
    const overview = netlist(editor.getState());
    expect(computeConnectivity(editor.getState()).nets).toHaveLength(1);
    run(editor, updatePage(page, { kind: 'schematic' }));
    expect(netlist(editor.getState())).toBe(overview);
  });
});

describe('Abnahme 7: Rollen über Fachrichtungen', () => {
  function singleLineFirst() {
    const { editor, pages } = editorWith('schematic', 'singleLine');
    const [schematic, single] = [pages[0] ?? '', pages[1] ?? ''];
    const overview = place(editor, single, otherSymbols.single);
    const device = deviceOf(editor.getState(), overview);
    return { editor, schematic, single, overview, device };
  }

  it('Übersichtsplan zuerst, dann Spule: Rolle geht über, Undo stellt sie zurück', () => {
    const { editor, schematic, overview, device } = singleLineFirst();
    expect(roles(editor.getState(), overview)).toEqual(['main']);
    const coil = place(editor, schematic, testSymbols.coil, device);
    expect(roles(editor.getState(), overview, coil)).toEqual(['secondary', 'main']);
    must(editor.undo());
    expect(roles(editor.getState(), overview)).toEqual(['main']);
    must(editor.redo());
    expect(roles(editor.getState(), overview, coil)).toEqual(['secondary', 'main']);
  });

  it('assignDevice und Einfügen übernehmen die Rolle ebenso', () => {
    const { editor, schematic, overview, device } = singleLineFirst();
    const coil = place(editor, schematic, testSymbols.coil);
    run(editor, assignDevice([coil], { type: 'existing', deviceId: device }));
    expect(roles(editor.getState(), overview, coil)).toEqual(['secondary', 'main']);
    must(editor.undo());

    const payload = copyToClipboard(editor.getState(), [coil], PROJECT);
    const renamed = {
      ...payload,
      devices: payload.devices.map((d) => ({
        ...d,
        productCode: def(editor.getState().devices.get(device)).productCode,
      })),
    };
    const pasted = created(
      run(
        editor,
        pasteObjects(renamed, {
          targetPageId: schematic,
          position: { x: 20_000, y: 4000 },
          designation: 'keep',
          projectId: '00000000-0000-4000-8000-00000000bbbb',
        }),
      ),
    );
    expect(deviceOf(editor.getState(), pasted)).toBe(device);
    expect(roles(editor.getState(), overview, pasted)).toEqual(['secondary', 'main']);
  });

  it('nicht elektrische Darstellung wird nicht Hauptdarstellung, solange es eine elektrische Hauptfunktion gibt', () => {
    const { editor, schematic, overview, device } = singleLineFirst();
    place(editor, schematic, testSymbols.coil, device);
    expect(reasonOf(editor.execute(setMainSymbol(overview)))).not.toBe('ok');
    const r = editor.execute(updateSymbolInstance(overview, { role: 'main' }));
    expect(r.ok).toBe(false);
    const edit = must(
      createPropertyEditCommand({ type: 'objects', ids: [overview] }, [
        { key: 'symbol.role', value: 'main' },
      ]),
    );
    expect(editor.execute(edit).ok).toBe(false);
    expect(roles(editor.getState(), overview)).toEqual(['secondary']);
  });

  it('Querverweis: Übersichtsplan zeigt auf die Spule, die Spule nennt ihn nur im Eigenschaftenfenster', () => {
    const { editor, schematic, overview, device } = singleLineFirst();
    const coil = place(editor, schematic, testSymbols.coil, device);
    const state = editor.getState();
    const group = def(computeCrossReferences(state).devices.get(device));
    expect(group.main?.location.objectId).toBe(coil);
    expect(group.secondaries).toEqual([]);
    expect(group.others?.map((r) => r.location.objectId)).toEqual([overview]);
    expect(computeObjectCrossReferences(state, overview)?.targets.map((t) => t.objectId)).toEqual([
      coil,
    ]);
    expect(computeObjectCrossReferences(state, coil)).toBeNull();
    const field = buildPropertySheet(
      state,
      { type: 'objects', ids: [coil] },
      context(editor.getState()),
    )
      .groups.flatMap((g) => g.fields)
      .find((f) => f.key === 'crossReference.targets');
    expect(field?.value).not.toBe('');
  });

  it('Unterbrechungsstellen verweisen nur innerhalb derselben Fachrichtung', () => {
    const { editor, pages } = editorWith('schematic', 'fluid');
    const at = (pageId: EntityId, x: number): EntityId =>
      created(
        run(
          editor,
          placeContinuation({ pageId, position: { x, y: 400 }, direction: 'left', name: 'X1' }),
        ),
      );
    const a = at(pages[0] ?? '', 400);
    const b = at(pages[0] ?? '', 4000);
    const c = at(pages[1] ?? '', 400);
    const state = editor.getState();
    const targets = (id: EntityId) =>
      computeObjectCrossReferences(state, id)?.targets.map((t) => t.objectId) ?? [];
    expect([targets(a), targets(b), targets(c)]).toEqual([[b], [a], []]);
  });
});

describe('Linien nicht elektrischer Seiten in Nummerierung, Vergleich und Eigenschaften', () => {
  function withLines() {
    const { editor, pages } = editorWith('schematic', 'fluid');
    const electrical = freeWire(editor, pages[0] ?? '');
    const line = freeWire(editor, pages[1] ?? '');
    return { editor, pages, electrical, line };
  }
  const numberOf = (state: DocumentState, id: EntityId): string =>
    (state.pageObjects.get(id) as WireObject).attributes.number;

  it('numberWires lässt sie in jedem Bereich aus', () => {
    const { editor, pages, electrical, line } = withLines();
    for (const scope of [
      { type: 'project' },
      { type: 'pages', pageIds: pages },
      { type: 'wires', wireIds: [electrical, line] },
    ] as const) {
      must(editor.execute(numberWires({ scope, overwrite: 'all' })));
      expect(numberOf(editor.getState(), electrical)).not.toBe('');
      expect(numberOf(editor.getState(), line)).toBe('');
    }
  });

  it('compareStates: nie Aspekt „elektrisch“', () => {
    const { editor, line } = withLines();
    const before = editor.getState();
    const edit = must(
      createPropertyEditCommand({ type: 'objects', ids: [line] }, [
        { key: 'wire.number', value: 'P1' },
      ]),
    );
    must(editor.execute(edit));
    const added = editor.getState();
    const aspects = (a: DocumentState, b: DocumentState): string[] =>
      compareStates(a, b).changes.flatMap((c) => [...c.aspects]);
    expect(aspects(before, added).length).toBeGreaterThan(0);
    expect(aspects(before, added)).not.toContain('electrical');
    const onlyLine = must(
      applyChangeSet(before, {
        changes: [
          {
            kind: 'pageObject',
            id: line,
            before: def(before.pageObjects.get(line)),
            after: null,
          },
        ],
      }),
    );
    expect(aspects(onlyLine, before)).not.toContain('electrical');
  });

  it('Eigenschaften: Beschriftung und Linienart statt Querschnitt und Farbe', () => {
    const { editor, line } = withLines();
    const fields = buildPropertySheet(
      editor.getState(),
      { type: 'objects', ids: [line] },
      context(editor.getState()),
    ).groups.flatMap((g) => g.fields);
    const keys = fields.map((f) => f.key);
    expect(keys).toContain('style.stroke.lineType');
    expect(keys).not.toContain('wire.crossSection');
    expect(keys).not.toContain('wire.color');
    expect(fields.find((f) => f.key === 'wire.number')?.labelKey).toBe(
      'inspector.field.wire.caption',
    );
    const edit = must(
      createPropertyEditCommand({ type: 'objects', ids: [line] }, [
        { key: 'wire.color', value: 'BK' },
      ]),
    );
    expect(editor.execute(edit).ok).toBe(false);
  });
});
