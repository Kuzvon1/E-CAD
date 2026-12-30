import { describe, expect, it } from 'vitest';
import type {
  CrossReferenceSettings,
  DocumentEditor,
  EntityId,
  SymbolInstanceObject,
  TitleBlockTemplate,
} from '../src/index';
import {
  BuiltinIds,
  BuiltinLayerKeys,
  TitleBlockFormat,
  CrossReferenceLimits,
  CrossReferencePlacementKeys,
  DefaultCrossReferenceSettings,
  DefaultProjectSettings,
  applyChangeSet,
  canonicalJson,
  copyToClipboard,
  createDocumentEditor,
  createDocumentState,
  defaultTitleBlockTemplate,
  layoutSymbolInstance,
  moveObjects,
  normalizeCrossReferenceSettings,
  normalizeLoadedSettings,
  pasteObjects,
  toDocumentSnapshot,
  transformObjects,
  updateProjectSymbolsFromLibrary,
  updateSettings,
  updateSymbolInstance,
  upsertProjectSymbol,
  validateChangeSet,
  validateTitleBlockTemplateFile,
} from '../src/index';
import {
  buildEmptySnapshot,
  buildGoldenCrossReferenceDocument,
  createRng,
  createSequentialIdGenerator,
  crossReferenceTestSymbols,
  testSymbols,
} from '../src/test-support/index';
import { canon, def, must } from './helpers';
import { expectInvalid, roundtrip, symbolInstances } from './m2helpers';

const metrics = { measureLine: (t: string, h: number) => t.length * h * 0.6, lineSpacing: 1.2 };

function xrefEditor(prefix = 'm4'): DocumentEditor {
  const state = must(createDocumentState(buildGoldenCrossReferenceDocument()));
  return createDocumentEditor(state, {
    generateId: createSequentialIdGenerator(prefix),
    now: () => 0,
  });
}

function instanceByKey(editor: DocumentEditor, key: string, page?: number): SymbolInstanceObject {
  const state = editor.getState();
  return def(
    symbolInstances(state).find((o) => {
      const s = state.projectSymbols.get(o.symbolId);
      const p = state.pages.get(o.pageId);
      return s?.definition.key === key && (page === undefined || p?.number === page);
    }),
  );
}

function instance(editor: DocumentEditor, id: EntityId): SymbolInstanceObject {
  const o = editor.getState().pageObjects.get(id);
  if (o?.kind !== 'symbol') throw new Error('not a symbol');
  return o;
}

describe('Contract-Integration (Layer, Einstellungen)', () => {
  it('mitgelieferte Layer (ab M8 dreizehn), Layer crossReferences mit fester ID', () => {
    expect(BuiltinLayerKeys).toHaveLength(13);
    expect(BuiltinLayerKeys.at(-3)).toBe('crossReferences');
    expect(BuiltinIds.layers.crossReferences).toBe('00000000-0000-4000-8000-000000000111');
    const s = must(createDocumentState(buildEmptySnapshot()));
    expect(s.layers.get(BuiltinIds.layers.crossReferences)).toMatchObject({
      builtinKey: 'crossReferences',
      color: '#555555',
      lineWidth: 18,
      sortOrder: 10,
      visible: true,
      printable: true,
      locked: false,
    });
    expect(DefaultProjectSettings.crossReferences).toEqual(DefaultCrossReferenceSettings);
  });

  it('Schnappschuss ohne Layer crossReferences ist ungültig', () => {
    const snap = buildEmptySnapshot();
    const r = createDocumentState({
      ...snap,
      layers: snap.layers.filter((l) => l.id !== BuiltinIds.layers.crossReferences),
    });
    expect(!r.ok && r.error.params?.['reason']).toBe('missingBuiltinLayer');
  });
});

describe('Validator ProjectSettings.crossReferences (Abnahme T1-1)', () => {
  const bad: readonly [string, Record<string, unknown>][] = [
    ['contactMirror', { contactMirror: 'grid' }],
    ['contactMirrorConnectionNames', { contactMirrorConnectionNames: 'yes' }],
    ['showMainOnSecondary', { showMainOnSecondary: 1 }],
    ['continuations', { continuations: 'some' }],
    ['potentialConnectors', { potentialConnectors: 'all' }],
    ['maxTargetsPerText', { maxTargetsPerText: 0 }],
    ['maxTargetsPerText', { maxTargetsPerText: 21 }],
    ['maxTargetsPerText', { maxTargetsPerText: 2.5 }],
  ];

  it.each(bad)('ungültig über ChangeSet: %s → INVALID_DOCUMENT_CHANGE', (field, patch) => {
    const state = must(createDocumentState(buildEmptySnapshot()));
    const after = {
      ...state.settings,
      crossReferences: { ...state.settings.crossReferences, ...patch },
    };
    const r = applyChangeSet(state, {
      changes: [{ kind: 'settings', id: 'settings', before: state.settings, after }],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
      expect(r.error.params?.['field']).toBe(`changes[0].after.crossReferences.${field}`);
    }
  });

  it('fehlendes Feld und unbekanntes Feld werden beim Schreiben abgelehnt', () => {
    const state = must(createDocumentState(buildEmptySnapshot()));
    const { maxTargetsPerText: _omit, ...missing } = state.settings.crossReferences;
    for (const crossReferences of [missing, { ...state.settings.crossReferences, extra: 1 }]) {
      const r = validateChangeSet({
        changes: [
          {
            kind: 'settings',
            id: 'settings',
            before: state.settings,
            after: {
              ...state.settings,
              crossReferences: crossReferences as unknown as CrossReferenceSettings,
            },
          },
        ],
      });
      expect(!r.ok && r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
    }
  });

  it('Command updateSettings: gültige Änderung ist ein Undo-Schritt, ungültige wird abgelehnt', () => {
    const editor = xrefEditor();
    roundtrip(
      editor,
      updateSettings({
        crossReferences: { ...DefaultCrossReferenceSettings, contactMirror: 'list' },
      }),
    );
    expect(editor.getState().settings.crossReferences.contactMirror).toBe('list');
    expectInvalid(
      editor,
      updateSettings({
        crossReferences: {
          ...DefaultCrossReferenceSettings,
          maxTargetsPerText: CrossReferenceLimits.maxTargetsPerTextMax + 1,
        },
      }),
      'outOfRange',
    );
  });
});

describe('Ladetoleranz crossReferences (ADR 0026)', () => {
  it('gültige Einstellungen bleiben unverändert, ohne Warnung', () => {
    const custom: CrossReferenceSettings = {
      contactMirror: 'off',
      contactMirrorConnectionNames: false,
      contactMirrorFreeContacts: true,
      showMainOnSecondary: false,
      continuations: 'off',
      potentialConnectors: 'off',
      maxTargetsPerText: 20,
    };
    expect(normalizeCrossReferenceSettings(custom)).toEqual({ value: custom, warnings: [] });
    const settings = { ...DefaultProjectSettings, crossReferences: custom };
    const n = normalizeLoadedSettings(settings);
    expect(n.value).toBe(settings);
    expect(n.warnings).toEqual([]);
  });

  it('fehlendes Feld → Standard, unbekannter Aufzählungswert → Standard, unbekanntes Feld entfernt', () => {
    const n = normalizeCrossReferenceSettings({
      contactMirror: 'grid',
      contactMirrorConnectionNames: false,
      contactMirrorFreeContacts: 'ja',
      continuations: 'off',
      potentialConnectors: 'adjacent',
      maxTargetsPerText: 99,
      futureOption: true,
    });
    expect(n.value).toEqual({
      ...DefaultCrossReferenceSettings,
      contactMirrorConnectionNames: false,
      continuations: 'off',
    });
    expect(n.warnings).toEqual([
      'crossReferences.futureOption: unknownField',
      'crossReferences.contactMirror: invalid',
      'crossReferences.contactMirrorFreeContacts: invalid',
      'crossReferences.showMainOnSecondary: missing',
      'crossReferences.maxTargetsPerText: invalid',
    ]);
  });

  it('Gruppe fehlt oder ist kein Objekt → vollständiger Standard', () => {
    for (const raw of [undefined, null, 'table', [1, 2]]) {
      const n = normalizeCrossReferenceSettings(raw);
      expect(n.value).toEqual(DefaultCrossReferenceSettings);
      expect(n.warnings).toHaveLength(1);
    }
  });

  it('normalizeLoadedSettings ergänzt nur crossReferences; Ergebnis ist ladbar', () => {
    const { crossReferences: _cr, ...withoutGroup } = DefaultProjectSettings;
    const n = normalizeLoadedSettings({ ...withoutGroup, gridSize: 500 });
    expect(n.value).toEqual({ ...DefaultProjectSettings, gridSize: 500 });
    expect(n.warnings).toEqual(['settings.crossReferences: missing']);
    expect(createDocumentState({ ...buildEmptySnapshot(), settings: n.value }).ok).toBe(true);
    // Andere Gruppen bleiben streng: ungültiger Wert bleibt erhalten und wird später abgelehnt.
    const strict = normalizeLoadedSettings({ ...DefaultProjectSettings, gridSize: 3 });
    expect(strict.value.gridSize).toBe(3);
    expect(createDocumentState({ ...buildEmptySnapshot(), settings: strict.value }).ok).toBe(false);
  });

  it('Eingabe bleibt unverändert, Ergebnis deterministisch', () => {
    const raw = { ...DefaultProjectSettings, crossReferences: { contactMirror: 'x' } };
    const copy = JSON.parse(JSON.stringify(raw)) as unknown;
    const a = normalizeLoadedSettings(raw);
    const b = normalizeLoadedSettings(raw);
    expect(raw).toEqual(copy);
    expect(canonicalJson(a)).toBe(canonicalJson(b));
  });
});

describe('Vorlagenvalidator zones.columnCount (ADR 0025)', () => {
  const withColumns = (columnCount: unknown): TitleBlockTemplate =>
    ({
      ...defaultTitleBlockTemplate,
      id: '00000000-0000-4000-8000-0000000002aa',
      builtinKey: null,
      name: 'Eigene',
      definition: {
        ...defaultTitleBlockTemplate.definition,
        frame: {
          ...defaultTitleBlockTemplate.definition.frame,
          zones: { targetSize: 5_000, stripWidth: 500, textHeight: 250, columnCount },
        },
      },
    }) as unknown as TitleBlockTemplate;

  const putTemplate = (t: TitleBlockTemplate) => {
    const state = must(createDocumentState(buildEmptySnapshot()));
    return applyChangeSet(state, {
      changes: [{ kind: 'titleBlockTemplate', id: t.id, before: null, after: t }],
    });
  };

  it('Grenzen 1 und 100 sowie 10 sind gültig; ohne Feld wie bisher', () => {
    for (const n of [
      CrossReferenceLimits.columnCountMin,
      10,
      7,
      CrossReferenceLimits.columnCountMax,
    ])
      expect(putTemplate(withColumns(n)).ok).toBe(true);
    expect(putTemplate(withColumns(undefined)).ok).toBe(true);
  });

  it.each([0, 101, 1.5, '10', null])('columnCount %s → abgelehnt (Schreiben)', (n) => {
    const r = putTemplate(withColumns(n));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
      expect(String(r.error.params?.['field'])).toContain('frame.zones.columnCount');
    }
  });

  it('Laden: Schnappschuss mit ungültigem columnCount ist ungültig', () => {
    const snap = buildEmptySnapshot();
    const r = createDocumentState({
      ...snap,
      titleBlockTemplates: [...snap.titleBlockTemplates, withColumns(0)],
    });
    expect(r.ok).toBe(false);
  });

  it('Import *.ecadframe.json: columnCount geprüft, auch im Modus strip', () => {
    const file = (n: unknown) => ({
      format: TitleBlockFormat.id,
      formatVersion: TitleBlockFormat.version,
      name: 'Eigene',
      definition: withColumns(n).definition,
    });
    const probe = must(validateTitleBlockTemplateFile(file(10)));
    expect(probe.value.definition.frame.zones?.columnCount).toBe(10);
    for (const mode of ['reject', 'strip'] as const) {
      for (const n of [0, 101, 1.5]) {
        const r = validateTitleBlockTemplateFile(file(n), { unknownFields: mode });
        expect(r.ok).toBe(false);
      }
    }
  });
});

describe('Golden-Dokument Querverweise', () => {
  it('gültig, deterministisch, Aufbau wie im Plan', () => {
    const a = buildGoldenCrossReferenceDocument();
    expect(canonicalJson(a)).toBe(canonicalJson(buildGoldenCrossReferenceDocument()));
    const state = must(createDocumentState(a));
    expect(canonicalJson(toDocumentSnapshot(state, a.sessionId, a.revision))).toBe(
      canonicalJson(a),
    );
    const pages = [...state.pages.values()].map((p) => {
      const fn = p.functionNodeId === null ? '' : state.structureNodes.get(p.functionNodeId)?.code;
      return `=${fn ?? ''}/${String(p.number)}`;
    });
    expect(pages.sort()).toEqual(['=A1/3', '=A1/5', '=A1/7', '=A2/1']);
    const page7 = def([...state.pages.values()].find((p) => p.number === 7));
    const t7 = def(state.titleBlockTemplates.get(def(page7.templateId)));
    expect(t7.definition.frame.zones?.columnCount).toBe(10);
    const kinds = [...state.pageObjects.values()].map((o) => o.kind);
    expect(kinds.filter((k) => k === 'symbol')).toHaveLength(8);
    expect(kinds.filter((k) => k === 'continuation')).toHaveLength(5);
    expect(kinds.filter((k) => k === 'potentialConnector')).toHaveLength(3);
    const codes = [...state.devices.values()].map((d) => d.productCode).sort();
    expect(codes).toEqual(['K1', 'K2', 'S1']);
  });
});

describe('Symbol-Layout: Platzhalter crossReference wird nicht gezeichnet', () => {
  it('kein Text mit Schlüssel crossReference, Hüllkörper wie ohne Platzhalter', () => {
    const withSlot = crossReferenceTestSymbols.contactNO;
    const without = testSymbols.contactNO;
    const inst = {
      position: { x: 4000, y: 4000 },
      rotation: 0 as const,
      mirrored: false,
      connectionNames: {},
      textPlacements: { crossReference: { offset: { x: 400, y: 0 }, visible: true } },
    };
    const values = { designation: '-K1', crossReference: '/3.2' };
    const a = layoutSymbolInstance(inst, withSlot, values, metrics);
    const b = layoutSymbolInstance(inst, without, values, metrics);
    expect(a.texts.some((t) => t.key === 'crossReference')).toBe(false);
    expect(a.bounds).toEqual(b.bounds);
    expect(a.graphicBounds).toEqual(b.graphicBounds);
    expect(a.texts).toEqual(b.texts);
  });
});

describe('Reservierte textPlacements-Schlüssel (Abnahme T1-2)', () => {
  const mirror = CrossReferencePlacementKeys.contactMirror;
  const text = CrossReferencePlacementKeys.text;

  it('updateSymbolInstance akzeptiert reservierte Schlüssel auch ohne Platzhalter, andere nicht', () => {
    const editor = xrefEditor();
    // Öffner ohne Platzhalter `crossReference`
    const nc = instanceByKey(editor, 'test.xref.contact.nc');
    roundtrip(
      editor,
      updateSymbolInstance(nc.id, {
        textPlacements: {
          [text]: { offset: { x: 800, y: -400 }, visible: false },
          [mirror]: { offset: { x: 0, y: 400 }, visible: true },
        },
      }),
    );
    expect(Object.keys(instance(editor, nc.id).textPlacements).sort()).toEqual([
      'contactMirror',
      'crossReference',
    ]);
    expectInvalid(
      editor,
      updateSymbolInstance(nc.id, {
        textPlacements: { bogus: { offset: { x: 0, y: 0 }, visible: true } },
      }),
      'unknownTextSlot',
    );
  });

  it('Verschieben, Drehen und Spiegeln behalten den Offset des Kontaktspiegels (N9)', () => {
    const editor = xrefEditor();
    const coil = instanceByKey(editor, 'test.xref.coil');
    expect(coil.textPlacements[mirror]).toEqual({ offset: { x: 0, y: 400 }, visible: true });
    roundtrip(editor, moveObjects([coil.id], 4_800, 0));
    expect(instance(editor, coil.id).textPlacements[mirror]?.offset).toEqual({ x: 0, y: 400 });
    roundtrip(
      editor,
      transformObjects({
        objectIds: [coil.id],
        pivot: instance(editor, coil.id).position,
        operation: { type: 'rotate', quarterTurns: 1 },
      }),
    );
    // M4 Review N9: der Versatz des Kontaktspiegels bleibt beim Drehen/Spiegeln unverändert
    expect(instance(editor, coil.id).textPlacements[mirror]).toEqual({
      offset: { x: 0, y: 400 },
      visible: true,
    });
    roundtrip(
      editor,
      transformObjects({
        objectIds: [coil.id],
        pivot: instance(editor, coil.id).position,
        operation: { type: 'mirror', axis: 'vertical' },
      }),
    );
    expect(instance(editor, coil.id).textPlacements[mirror]?.offset).toEqual({ x: 0, y: 400 });
  });

  it('Kopieren/Einfügen behält reservierte Schlüssel (auch wenn das Zielsymbol abweicht)', () => {
    const editor = xrefEditor();
    const state = editor.getState();
    const coil = instanceByKey(editor, 'test.xref.coil');
    const no = instanceByKey(editor, 'test.xref.contact.no');
    const payload = copyToClipboard(state, [coil.id, no.id], 'project-a');
    for (const projectId of ['project-a', 'project-b']) {
      const before = new Set(state.pageObjects.keys());
      must(
        editor.execute(
          pasteObjects(payload, {
            targetPageId: coil.pageId,
            position: { x: 20_000, y: 20_000 },
            designation: 'renumber',
            projectId,
          }),
        ),
      );
      const pasted = symbolInstances(editor.getState()).filter((o) => !before.has(o.id));
      expect(pasted).toHaveLength(2);
      const keys = pasted.map((o) => Object.keys(o.textPlacements).join(',')).sort();
      expect(keys).toEqual(['contactMirror', 'crossReference']);
      must(editor.undo());
    }
  });

  it('Projektsymbol aktualisieren (Bibliothek und Symbol-Editor) behält reservierte Schlüssel', () => {
    const editor = xrefEditor();
    const nc = instanceByKey(editor, 'test.xref.contact.nc');
    must(
      editor.execute(
        updateSymbolInstance(nc.id, {
          textPlacements: { [mirror]: { offset: { x: 0, y: 800 }, visible: false } },
        }),
      ),
    );
    const symbol = def(editor.getState().projectSymbols.get(nc.symbolId));
    // Neue Definition ohne Textplatzhalter: unbekannte Slots fallen weg, reservierte bleiben.
    const stripped = { ...symbol.definition, revision: 2, textSlots: [] };
    roundtrip(
      editor,
      updateProjectSymbolsFromLibrary([
        { projectSymbolId: symbol.id, libraryVersion: '2.0.0', definition: stripped },
      ]),
    );
    expect(instance(editor, nc.id).textPlacements).toEqual({
      [mirror]: { offset: { x: 0, y: 800 }, visible: false },
    });
    const coil = instanceByKey(editor, 'test.xref.coil');
    const coilSymbol = def(editor.getState().projectSymbols.get(coil.symbolId));
    roundtrip(
      editor,
      upsertProjectSymbol({
        ...coilSymbol,
        definition: { ...coilSymbol.definition, revision: 2, textSlots: [] },
      }),
    );
    expect(Object.keys(instance(editor, coil.id).textPlacements)).toEqual([mirror]);
  });

  it('Zufallsfolge (Seed fest): reservierte Einträge bleiben, Undo/Redo bytegleich', () => {
    const editor = xrefEditor('m4r');
    const rng = createRng(4_404);
    const history: string[] = [canon(editor.getState())];
    const ids = () =>
      symbolInstances(editor.getState())
        .map((o) => o.id)
        .sort();
    let executed = 0;
    for (let step = 0; step < 120; step++) {
      const all = ids();
      const id = def(all[rng.int(0, all.length - 1)]);
      const o = instance(editor, id);
      const choice = rng.int(0, 4);
      const cmd =
        choice === 0
          ? moveObjects([id], rng.int(-5, 5) * 400, rng.int(-5, 5) * 400)
          : choice === 1
            ? transformObjects({
                objectIds: [id],
                pivot: o.position,
                operation: { type: 'rotate', quarterTurns: rng.pick([1, 2, 3] as const) },
              })
            : choice === 2
              ? transformObjects({
                  objectIds: [id],
                  pivot: o.position,
                  operation: {
                    type: 'mirror',
                    axis: rng.pick(['vertical', 'horizontal'] as const),
                  },
                })
              : choice === 3
                ? updateSymbolInstance(id, {
                    textPlacements: {
                      ...o.textPlacements,
                      [rng.bool() ? mirror : text]: {
                        offset: { x: rng.int(-4, 4) * 100, y: rng.int(-4, 4) * 100 },
                        visible: rng.bool(),
                      },
                    },
                  })
                : pasteObjects(copyToClipboard(editor.getState(), [id], 'p'), {
                    targetPageId: o.pageId,
                    position: { x: rng.int(5, 80) * 400, y: rng.int(5, 60) * 400 },
                    designation: 'renumber',
                    projectId: 'p',
                  });
      const r = editor.execute(cmd);
      if (!r.ok) continue;
      executed++;
      history.push(canon(editor.getState()));
      // Jede Instanz mit reservierten Einträgen vor dem Schritt hat sie danach noch.
      const after = instance(editor, id);
      for (const k of [mirror, text]) {
        if (o.textPlacements[k] !== undefined) expect(after.textPlacements[k]).toBeDefined();
      }
    }
    expect(executed).toBeGreaterThan(80);
    for (let i = history.length - 2; i >= 0; i--) {
      must(editor.undo());
      expect(canon(editor.getState())).toBe(history[i]);
    }
    for (let i = 1; i < history.length; i++) {
      must(editor.redo());
      expect(canon(editor.getState())).toBe(history[i]);
    }
  });
});
