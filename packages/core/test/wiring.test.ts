import { describe, expect, it } from 'vitest';
import type {
  ChangeSet,
  ConnectionDirection,
  DocumentSnapshot,
  DocumentState,
  EntityChange,
  JunctionObject,
  PageObject,
  PotentialConnectorObject,
  PotentialDefinition,
  SymbolInstanceObject,
  SymbolLibraryFile,
  SymbolRotation,
  WireObject,
} from '../src/index';
import {
  BuiltinIds,
  SymbolLibraryFormat,
  applyChangeSet,
  approximateTextMetrics,
  composeChangeSets,
  createDocumentState,
  createPageQueries,
  getObjectBounds,
  invertChangeSet,
  layoutConnector,
  layoutJunction,
  layoutText,
  layoutWire,
  validateSymbolLibraryFile,
  validateTitleBlockTemplateFile,
  wireLabelTextInput,
} from '../src/index';
import {
  buildEmptySnapshot,
  buildGoldenWiringDocument,
  createRng,
  createSequentialIdGenerator,
  generatePerfObjects,
  generatePerfSymbols,
  generatePerfWires,
  generateRandomChangeSet,
  testProjectSymbol,
  testSymbolList,
  testSymbols,
} from '../src/test-support/index';
import { bestMedianMsSpaced, canon, def, must, nowMs } from './helpers';

const golden = buildGoldenWiringDocument();
const goldenState = (): DocumentState => must(createDocumentState(golden));

function objectsOf<K extends PageObject['kind']>(
  state: DocumentState,
  kind: K,
): Extract<PageObject, { kind: K }>[] {
  return [...state.pageObjects.values()].filter(
    (o): o is Extract<PageObject, { kind: K }> => o.kind === kind,
  );
}

/** Erwartet INVALID_DOCUMENT_CHANGE mit `reason`; der Zustand bleibt unverändert. */
function expectRejected(state: DocumentState, cs: ChangeSet, reason: string): void {
  const before = canon(state);
  const r = applyChangeSet(state, cs);
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.error.code).toBe('INVALID_DOCUMENT_CHANGE');
  expect(r.error.params?.['reason']).toBe(reason);
  expect(canon(state)).toBe(before);
}

function modify(o: PageObject, after: PageObject): ChangeSet {
  return { changes: [{ kind: 'pageObject', id: o.id, before: o, after }] };
}

function wireBy(state: DocumentState, pred: (w: WireObject) => boolean): WireObject {
  return def(objectsOf(state, 'wire').find(pred));
}

describe('Golden-Leitungsdokument', () => {
  it('ist gültig und deckt alle Anker-, Knoten- und Verbinderarten ab', () => {
    const s = goldenState();
    const wires = objectsOf(s, 'wire');
    const endTypes = new Set(wires.flatMap((w) => [w.from.type, w.to.type]));
    expect([...endTypes].sort()).toEqual(['connection', 'connector', 'free', 'junction']);
    const counts = objectsOf(s, 'junction')
      .map((j) => `${j.style}:${String(s.getAttachedWireIds(j.id).length)}`)
      .sort();
    expect(counts).toEqual(['auto:2', 'auto:3', 'auto:4', 'dot:2', 'plain:2']);
    expect(objectsOf(s, 'potentialConnector')).toHaveLength(3);
    expect(s.getContinuationIds('X1')).toHaveLength(2);
    expect(
      new Set(s.getContinuationIds('X1').map((id) => s.pageObjects.get(id)?.pageId)).size,
    ).toBe(2);
    expect(
      wires.some((w) => {
        const pts = layoutWire(s, w).points;
        return pts.some((p, i) => {
          const q = pts[i + 1];
          return q !== undefined && p.x !== q.x && p.y !== q.y;
        });
      }),
    ).toBe(true);
    expect(def(s.findPotentialByName('PE')).type).toBe('PE');
    expect(s.findPotentialByName('L2')).toBeUndefined();
  });
});

describe('Validatoren und Invarianten (Abnahme 1)', () => {
  it('Anker auf ein Objekt einer anderen Seite → wrongPage', () => {
    const s = goldenState();
    const page2Continuation = def(
      objectsOf(s, 'continuation').find((c) => c.pageId !== objectsOf(s, 'wire')[0]?.pageId),
    );
    const w = wireBy(s, (x) => x.pageId !== page2Continuation.pageId && x.to.type === 'free');
    expectRejected(
      s,
      modify(w, { ...w, from: { type: 'connector', objectId: page2Continuation.id } }),
      'wrongPage',
    );
  });

  it('Anker auf ein gelöschtes Objekt → unknownReference', () => {
    const s = goldenState();
    const j = def(objectsOf(s, 'junction').find((x) => x.style === 'plain'));
    expectRejected(
      s,
      { changes: [{ kind: 'pageObject', id: j.id, before: j, after: null }] },
      'unknownReference',
    );
  });

  it('unbekannte Anschluss-ID → unknownConnection', () => {
    const s = goldenState();
    const w = wireBy(s, (x) => x.to.type === 'connection');
    if (w.to.type !== 'connection') throw new Error('unreachable');
    expectRejected(
      s,
      modify(w, { ...w, to: { ...w.to, connectionId: 'c9' } }),
      'unknownConnection',
    );
  });

  it('falsche Zielart → invalidAnchor', () => {
    const s = goldenState();
    const w = wireBy(s, (x) => x.to.type === 'connection');
    if (w.to.type !== 'connection') throw new Error('unreachable');
    expectRejected(
      s,
      modify(w, { ...w, to: { type: 'junction', objectId: w.to.objectId } }),
      'invalidAnchor',
    );
  });

  it('from = to → sameAnchor; abgeleitet gleiche Endpunkte → degenerateWire/duplicatePoint', () => {
    const s = goldenState();
    const w = wireBy(s, (x) => x.from.type === 'junction' && x.vertices.length === 0);
    expectRejected(s, modify(w, { ...w, to: w.from }), 'sameAnchor');
    const j = def(
      s.pageObjects.get(w.from.type === 'junction' ? w.from.objectId : ''),
    ) as JunctionObject;
    expectRejected(
      s,
      modify(w, { ...w, to: { type: 'free', point: j.position } }),
      'degenerateWire',
    );
    expectRejected(
      s,
      modify(w, { ...w, vertices: [j.position, { x: j.position.x + 400, y: j.position.y }] }),
      'duplicatePoint',
    );
  });

  it('5. Leitung am Knoten → junctionFull', () => {
    const s = goldenState();
    const cross = def(
      objectsOf(s, 'junction').find((j) => s.getAttachedWireIds(j.id).length === 4),
    );
    const fifth: WireObject = {
      id: '00000000-0000-4000-8000-00000000ffff',
      pageId: cross.pageId,
      layerId: BuiltinIds.layers.wires,
      z: 999,
      kind: 'wire',
      from: { type: 'junction', objectId: cross.id },
      to: { type: 'free', point: { x: cross.position.x + 800, y: cross.position.y + 800 } },
      vertices: [],
      routing: 'manual',
      attributes: { number: '', numberSource: 'none', crossSection: null, color: null },
      stroke: { color: null, width: null, lineType: null },
      label: null,
    };
    expectRejected(
      s,
      { changes: [{ kind: 'pageObject', id: fifth.id, before: null, after: fifth }] },
      'junctionFull',
    );
  });

  it('doppelter Potenzialname → duplicatePotentialName; Tausch zweier Namen ist gültig', () => {
    const s = goldenState();
    const l1 = def(s.findPotentialByName('L1'));
    const n = def(s.findPotentialByName('N'));
    const dup: PotentialDefinition = { ...l1, id: '00000000-0000-4000-8000-00000000fffe' };
    expectRejected(
      s,
      { changes: [{ kind: 'potential', id: dup.id, before: null, after: dup }] },
      'duplicatePotentialName',
    );
    expectRejected(
      s,
      { changes: [{ kind: 'potential', id: n.id, before: n, after: { ...n, name: 'L1' } }] },
      'duplicatePotentialName',
    );
    const swapped = must(
      applyChangeSet(s, {
        changes: [
          { kind: 'potential', id: l1.id, before: l1, after: { ...l1, name: 'N' } },
          { kind: 'potential', id: n.id, before: n, after: { ...n, name: 'L1' } },
        ],
      }),
    );
    expect(swapped.findPotentialByName('L1')?.id).toBe(n.id);
    expect(swapped.findPotentialByName('N')?.id).toBe(l1.id);
  });

  it('benutztes Potenzial löschen → potentialInUse; unbenutzt löschen ist gültig', () => {
    const s = goldenState();
    const pe = def(s.findPotentialByName('PE'));
    expectRejected(
      s,
      { changes: [{ kind: 'potential', id: pe.id, before: pe, after: null }] },
      'potentialInUse',
    );
    const connector = def(s.pageObjects.get(def(s.getPotentialConnectorIds(pe.id)[0])));
    const wires = s.getAttachedWireIds(connector.id).map((id) => def(s.pageObjects.get(id)));
    const all: EntityChange[] = [
      ...wires.map((w): EntityChange => ({ kind: 'pageObject', id: w.id, before: w, after: null })),
      { kind: 'pageObject', id: connector.id, before: connector, after: null },
      { kind: 'potential', id: pe.id, before: pe, after: null },
    ];
    const next = must(applyChangeSet(s, { changes: all }));
    expect(next.findPotentialByName('PE')).toBeUndefined();
  });

  it('Farbe GNGN, Querschnitt 0, Nummer mit Zeilenumbruch → Feldfehler', () => {
    const s = goldenState();
    const w = wireBy(s, (x) => x.attributes.number !== '');
    expectRejected(
      s,
      modify(w, { ...w, attributes: { ...w.attributes, color: 'GNGN' } }),
      'invalidColor',
    );
    const zero = applyChangeSet(
      s,
      modify(w, { ...w, attributes: { ...w.attributes, crossSection: 0 } }),
    );
    expect(!zero.ok && zero.error.code).toBe('INVALID_DOCUMENT_CHANGE');
    expectRejected(
      s,
      modify(w, { ...w, attributes: { ...w.attributes, number: 'A\n1' } }),
      'invalidText',
    );
    expectRejected(
      s,
      modify(w, { ...w, attributes: { ...w.attributes, number: '', numberSource: 'manual' } }),
      'numberSourceMismatch',
    );
  });

  it('mitgelieferten Layer wires löschen → builtinDelete', () => {
    const s = goldenState();
    const layer = def(s.layers.get(BuiltinIds.layers.wires));
    expectRejected(
      s,
      { changes: [{ kind: 'layer', id: layer.id, before: layer, after: null }] },
      'builtinDelete',
    );
  });

  it('createDocumentState prüft dieselben Invarianten (Anker ins Leere, Knoten voll, Potenzial fehlt)', () => {
    const s = goldenState();
    const junction = def(objectsOf(s, 'junction')[0]);
    const withoutJunction: DocumentSnapshot = {
      ...golden,
      pageObjects: golden.pageObjects.filter((o) => o.id !== junction.id),
    };
    const r1 = createDocumentState(withoutJunction);
    expect(!r1.ok && r1.error.params?.['reason']).toBe('unknownReference');
    const r2 = createDocumentState({ ...golden, potentials: [] });
    expect(!r2.ok && r2.error.params?.['reason']).toBe('unknownReference');
    const l1 = def(golden.potentials[0]);
    const r3 = createDocumentState({
      ...golden,
      potentials: [...golden.potentials, { ...l1, id: '00000000-0000-4000-8000-00000000fffd' }],
    });
    expect(!r3.ok && r3.error.params?.['reason']).toBe('duplicatePotentialName');
  });
});

describe('Symbolfelder bridgedConnections/potentialPaths', () => {
  const grid = 400;
  const base = testSymbols.terminal;
  const reason = (extra: Record<string, unknown>): unknown => {
    const r = validateSymbolLibraryFile(library([{ ...base, ...extra }]));
    return r.ok ? 'ok' : r.error.params?.['reason'];
  };
  it('gültige Felder werden angenommen', () => {
    expect(reason({ bridgedConnections: [['c1', 'c2']], potentialPaths: [['c1', 'c2']] })).toBe(
      'ok',
    );
    expect(grid).toBe(400);
  });
  it('unbekannte ID, zu kleine Gruppe, doppelte ID, Selbstpaar werden abgelehnt', () => {
    expect(reason({ bridgedConnections: [['c1', 'x']] })).toBe('unknownConnection');
    expect(reason({ bridgedConnections: [['c1']] })).toBe('tooShort');
    expect(
      reason({
        bridgedConnections: [
          ['c1', 'c2'],
          ['c2', 'c1'],
        ],
      }),
    ).toBe('duplicateKey');
    expect(reason({ potentialPaths: [['c1', 'c1']] })).toBe('selfReference');
    expect(
      reason({
        potentialPaths: [
          ['c1', 'c2'],
          ['c2', 'c1'],
        ],
      }),
    ).toBe('duplicateKey');
  });
});

function library(symbols = testSymbolList): SymbolLibraryFile {
  return {
    format: SymbolLibraryFormat.id,
    formatVersion: 1,
    libraryId: 'ecad.test',
    version: '1.0.0',
    name: { de: 'Test', en: 'Test' },
    license: 'CC0-1.0',
    connectionGrid: 400,
    categories: [
      { id: 'test', parentId: null, name: { de: 'Test', en: 'Test' }, sortOrder: 0 },
      { id: 'test.sub', parentId: 'test', name: { de: 'Unter', en: 'Sub' }, sortOrder: 1 },
    ],
    symbols,
  };
}

describe('Ladetoleranz (Abnahme 2, ADR 0023)', () => {
  const lib = library();
  const raw = {
    ...lib,
    zukunft: { a: 1 },
    symbols: [{ ...def(lib.symbols[0]), neuesFeld: true }, ...lib.symbols.slice(1)],
  };

  it('strip: angenommen, 2 Warnpfade, Eingabe unverändert', () => {
    const copy = JSON.stringify(raw);
    const r = validateSymbolLibraryFile(raw, { unknownFields: 'strip' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.strippedFields).toEqual(['library.zukunft', 'library.symbols[0].neuesFeld']);
    expect(r.value.value).toEqual(lib);
    expect(JSON.stringify(raw)).toBe(copy);
  });

  it('reject (und ohne Optionen): INVALID_SYMBOL_LIBRARY unknownField', () => {
    for (const r of [
      validateSymbolLibraryFile(raw, { unknownFields: 'reject' }),
      validateSymbolLibraryFile(raw),
    ]) {
      expect(!r.ok && r.error.code).toBe('INVALID_SYMBOL_LIBRARY');
      expect(!r.ok && r.error.params?.['reason']).toBe('unknownField');
    }
  });

  it('unbekannter functionKind bleibt in beiden Modi ein Fehler', () => {
    const bad = { ...lib, symbols: [{ ...def(lib.symbols[0]), functionKind: 'warpDrive' }] };
    for (const mode of ['strip', 'reject'] as const) {
      const r = validateSymbolLibraryFile(bad, { unknownFields: mode });
      expect(!r.ok && r.error.params?.['reason']).toBe('invalidEnum');
    }
  });

  it('Schriftfeld-Vorlagendatei: strip entfernt, reject lehnt ab', () => {
    const definition = def(buildEmptySnapshot().titleBlockTemplates[0]).definition;
    const file = { format: 'ecad-studio.title-block', formatVersion: 1, name: 'V', definition };
    const extra = { ...file, extra: 1, definition: { ...definition, neu: [] } };
    const stripped = validateTitleBlockTemplateFile(extra, { unknownFields: 'strip' });
    expect(stripped.ok && stripped.value.strippedFields).toEqual([
      'file.extra',
      'file.definition.neu',
    ]);
    expect(stripped.ok && stripped.value.value).toEqual(file);
    const rejected = validateTitleBlockTemplateFile(extra);
    expect(!rejected.ok && rejected.error.code).toBe('INVALID_TEMPLATE_FILE');
    expect(validateTitleBlockTemplateFile({ ...file, formatVersion: 2 }).ok).toBe(false);
  });
});

/** getAttachedWireIds per Brute Force. */
function bruteAttached(state: DocumentState, objectId: string): string[] {
  return objectsOf(state, 'wire')
    .filter(
      (w) =>
        (w.from.type !== 'free' && w.from.objectId === objectId) ||
        (w.to.type !== 'free' && w.to.objectId === objectId),
    )
    .map((w) => w.id)
    .sort();
}

function checkWiringIndex(state: DocumentState): void {
  for (const o of state.pageObjects.values()) {
    if (o.kind === 'wire') continue;
    expect([...state.getAttachedWireIds(o.id)].sort()).toEqual(bruteAttached(state, o.id));
  }
  for (const p of state.potentials.values()) {
    const brute = objectsOf(state, 'potentialConnector')
      .filter((c) => c.potentialId === p.id)
      .map((c) => c.id)
      .sort();
    expect([...state.getPotentialConnectorIds(p.id)].sort()).toEqual(brute);
    expect(state.findPotentialByName(p.name)?.id).toBe(p.id);
  }
  const names = new Set(objectsOf(state, 'continuation').map((c) => c.name.trim()));
  for (const name of names) {
    const brute = objectsOf(state, 'continuation')
      .filter((c) => c.name.trim() === name)
      .map((c) => c.id)
      .sort();
    expect([...state.getContinuationIds(name)].sort()).toEqual(brute);
  }
}

describe('Property: Leitungen und Potenziale (Abnahme 3)', () => {
  it('1000 Zufalls-ChangeSets: Inversion, Komposition, angehängte Leitungen = Brute Force', () => {
    const rng = createRng(3003);
    const gen = createSequentialIdGenerator('prop-wires');
    let state = goldenState();
    let sawWire = false;
    let sawPotential = false;
    const history: { before: DocumentState; cs: ChangeSet }[] = [];
    for (let i = 0; i < 1000; i++) {
      const cs = generateRandomChangeSet(state, rng, gen);
      const next = must(applyChangeSet(state, cs));
      expect(canon(must(applyChangeSet(next, invertChangeSet(cs))))).toBe(canon(state));
      sawWire ||= cs.changes.some((c) => c.kind === 'pageObject' && c.after?.kind === 'wire');
      sawPotential ||= cs.changes.some((c) => c.kind === 'potential');
      history.push({ before: state, cs });
      state = next;
      checkWiringIndex(state);
    }
    expect(sawWire).toBe(true);
    expect(sawPotential).toBe(true);
    expect(objectsOf(state, 'wire').length).toBeGreaterThan(20);
    for (let i = 0; i + 1 < history.length; i += 23) {
      const a = def(history[i]);
      const b = def(history[i + 1]);
      const both = must(applyChangeSet(must(applyChangeSet(a.before, a.cs)), b.cs));
      const composed = must(applyChangeSet(a.before, composeChangeSets(a.cs, b.cs)));
      expect(canon(composed)).toBe(canon(both));
    }
    // Neuaufbau aus dem Schnappschuss ergibt denselben Zustand und dieselben Indizes
    const rebuilt = must(createDocumentState({ ...golden, ...snapshotParts(state) }));
    expect(canon(rebuilt)).toBe(canon(state));
    checkWiringIndex(rebuilt);
  });
});

function snapshotParts(state: DocumentState): Omit<DocumentSnapshot, 'sessionId' | 'revision'> {
  return {
    settings: state.settings,
    properties: [...state.properties.values()],
    structureNodes: [...state.structureNodes.values()],
    layers: [...state.layers.values()],
    titleBlockTemplates: [...state.titleBlockTemplates.values()],
    pages: [...state.pages.values()],
    pageObjects: [...state.pageObjects.values()],
    devices: [...state.devices.values()],
    projectSymbols: [...state.projectSymbols.values()],
    potentials: [...state.potentials.values()],
    terminalTypes: [...state.terminalTypes.values()],
    terminalStrips: [...state.terminalStrips.values()],
    stripEntries: [...state.stripEntries.values()],
    terminalBridges: [...state.terminalBridges.values()],
    cableTypes: [...state.cableTypes.values()],
    cables: [...state.cables.values()],
    cableCores: [...state.cableCores.values()],
    articles: [...state.articles.values()],
    articleAssignments: [...state.articleAssignments.values()],
    reportTemplates: [...state.reportTemplates.values()],
    reportDefinitions: [...state.reportDefinitions.values()],
    plcStations: [...state.plcStations.values()],
    plcModules: [...state.plcModules.values()],
    plcChannels: [...state.plcChannels.values()],
    busNetworks: [...state.busNetworks.values()],
    busNodes: [...state.busNodes.values()],
    cabinets: [...state.cabinets.values()],
    cabinetSurfaces: [...state.cabinetSurfaces.values()],
    cabinetRails: [...state.cabinetRails.values()],
    cabinetDucts: [...state.cabinetDucts.values()],
    cabinetPlacements: [...state.cabinetPlacements.values()],
    customRules: [...state.customRules.values()],
    ruleExceptions: [...state.ruleExceptions.values()],
    revisions: [...state.revisions.values()],
    translations: [...state.translations.values()],
  };
}

// --- Layouts -------------------------------------------------------------------------------------

const PAGE = '00000000-0000-4000-8000-0000000000a1';
const DEVICE = '00000000-0000-4000-8000-0000000000a2';

function singlePage(objects: PageObject[], extra: Partial<DocumentSnapshot> = {}): DocumentState {
  return must(
    createDocumentState({
      ...buildEmptySnapshot(),
      pages: [
        {
          id: PAGE,
          kind: 'schematic',
          functionNodeId: null,
          locationNodeId: null,
          number: 1,
          title: '',
          format: 'A3',
          orientation: 'landscape',
          templateId: BuiltinIds.defaultTitleBlockTemplate,
          gridSize: null,
          fieldValues: {},
        },
      ],
      pageObjects: objects,
      devices: [
        {
          id: DEVICE,
          functionNodeId: null,
          locationNodeId: null,
          productCode: 'K1',
          description: '',
          properties: {},
        },
      ],
      ...extra,
    }),
  );
}

function wireObject(
  id: string,
  from: WireObject['from'],
  to: WireObject['to'],
  extra: Partial<WireObject> = {},
): WireObject {
  return {
    id,
    pageId: PAGE,
    layerId: BuiltinIds.layers.wires,
    z: 10,
    kind: 'wire',
    from,
    to,
    vertices: [],
    routing: 'manual',
    attributes: { number: '', numberSource: 'none', crossSection: null, color: null },
    stroke: { color: null, width: null, lineType: null },
    label: null,
    ...extra,
  };
}

describe('Layouts (Abnahme 4)', () => {
  const motor = testProjectSymbol(testSymbols.motor, '00000000-0000-4000-8000-0000000000b1');
  // Motor-Anschluss c1 lokal (−400, 0), Richtung up; Instanz bei (10 000, 10 000)
  const table: readonly [SymbolRotation, boolean, { x: number; y: number }, ConnectionDirection][] =
    [
      [0, false, { x: 9600, y: 10_000 }, 'up'],
      [90_000, false, { x: 10_000, y: 9600 }, 'right'],
      [180_000, false, { x: 10_400, y: 10_000 }, 'down'],
      [270_000, false, { x: 10_000, y: 10_400 }, 'left'],
      [0, true, { x: 10_400, y: 10_000 }, 'up'],
      [90_000, true, { x: 10_000, y: 10_400 }, 'right'],
      [180_000, true, { x: 9600, y: 10_000 }, 'down'],
      [270_000, true, { x: 10_000, y: 9600 }, 'left'],
    ];
  it.each(table)(
    'Endpunkt folgt der Instanz (Drehung %i, gespiegelt %s)',
    (rotation, mirrored, expected, direction) => {
      const inst: SymbolInstanceObject = {
        id: '00000000-0000-4000-8000-0000000000c1',
        pageId: PAGE,
        layerId: BuiltinIds.layers.symbols,
        z: 0,
        kind: 'symbol',
        symbolId: motor.id,
        deviceId: DEVICE,
        role: 'main',
        position: { x: 10_000, y: 10_000 },
        rotation,
        mirrored,
        connectionNames: {},
        textPlacements: {},
      };
      const w = wireObject(
        '00000000-0000-4000-8000-0000000000c2',
        { type: 'connection', objectId: inst.id, connectionId: 'c1' },
        { type: 'free', point: { x: 2000, y: 2000 } },
      );
      const s = singlePage([inst, w], { projectSymbols: [motor] });
      const layout = layoutWire(s, w);
      expect(layout.points[0]).toEqual(expected);
      expect(layout.startDirection).toBe(direction);
      expect(layout.points).toHaveLength(2);
      for (const v of Object.values(layout.bounds)) expect(Number.isInteger(v)).toBe(true);
    },
  );

  it('Beschriftung: Mitte des längsten Segments, über waagerecht, links neben senkrecht, plus Offset', () => {
    const horizontal = wireObject(
      '00000000-0000-4000-8000-0000000000d1',
      { type: 'free', point: { x: 1000, y: 5000 } },
      { type: 'free', point: { x: 9000, y: 3000 } },
      {
        vertices: [{ x: 9000, y: 5000 }],
        attributes: { number: '12', numberSource: 'manual', crossSection: null, color: null },
      },
    );
    const vertical = wireObject(
      '00000000-0000-4000-8000-0000000000d2',
      { type: 'free', point: { x: 2000, y: 1000 } },
      { type: 'free', point: { x: 2000, y: 9000 } },
      {
        attributes: { number: '13', numberSource: 'auto', crossSection: null, color: null },
        label: { offset: { x: -50, y: 300 }, visible: true },
      },
    );
    const hidden = wireObject(
      '00000000-0000-4000-8000-0000000000d3',
      { type: 'free', point: { x: 3000, y: 1000 } },
      { type: 'free', point: { x: 5000, y: 1000 } },
      {
        attributes: { number: '14', numberSource: 'auto', crossSection: null, color: null },
        label: { offset: { x: 0, y: 0 }, visible: false },
      },
    );
    const s = singlePage([horizontal, vertical, hidden]);
    expect(layoutWire(s, horizontal).label).toEqual({
      position: { x: 5000, y: 4900 },
      rotation: 0,
      text: '12',
    });
    expect(layoutWire(s, vertical).label).toEqual({
      position: { x: 1850, y: 5300 },
      rotation: 90_000,
      text: '13',
    });
    expect(layoutWire(s, hidden).label).toBeNull();
  });

  it('Hüllkörper ganzzahlig, enthalten Linienzug und Text (Golden-Dokument)', () => {
    const s = goldenState();
    for (const w of objectsOf(s, 'wire')) {
      const l = layoutWire(s, w);
      for (const v of Object.values(l.bounds)) expect(Number.isInteger(v)).toBe(true);
      for (const p of l.points) {
        expect(p.x >= l.bounds.minX && p.x <= l.bounds.maxX).toBe(true);
        expect(p.y >= l.bounds.minY && p.y <= l.bounds.maxY).toBe(true);
      }
      if (l.label !== null) {
        const t = layoutText(wireLabelTextInput(l.label), approximateTextMetrics).bounds;
        expect(t.minX >= l.bounds.minX && t.maxX <= l.bounds.maxX).toBe(true);
        expect(t.minY >= l.bounds.minY && t.maxY <= l.bounds.maxY).toBe(true);
      }
      expect(
        getObjectBounds(w, approximateTextMetrics, { resolveWireLayout: (x) => layoutWire(s, x) }),
      ).toEqual(l.bounds);
    }
  });

  it('Knoten: Art aus Leitungszahl, Punkt bei auto ab T-Abzweig und bei dot', () => {
    const s = goldenState();
    const rows = objectsOf(s, 'junction')
      .map((j) => {
        const l = layoutJunction(s, j);
        return `${j.style}:${l.kind}:${String(l.wireCount)}:${String(l.drawDot)}`;
      })
      .sort();
    expect(rows).toEqual([
      'auto:bend:2:false',
      'auto:cross:4:true',
      'auto:tee:3:true',
      'dot:bend:2:true',
      'plain:bend:2:false',
    ]);
  });

  it('Verbinder-Grafik zeigt in allen 4 Richtungen entgegen der Abgangsrichtung', () => {
    const potential: PotentialDefinition = {
      id: '00000000-0000-4000-8000-0000000000e1',
      name: 'L1',
      type: 'L',
      voltage: '',
      description: '',
      defaultColor: null,
      defaultCrossSection: null,
    };
    const at = { x: 10_000, y: 10_000 };
    const extents = (d: ConnectionDirection) => {
      const c: PotentialConnectorObject = {
        id: '00000000-0000-4000-8000-0000000000e2',
        pageId: PAGE,
        layerId: BuiltinIds.layers.connectors,
        z: 0,
        kind: 'potentialConnector',
        position: at,
        potentialId: potential.id,
        direction: d,
        label: null,
      };
      const s = singlePage([c], { potentials: [potential] });
      const l = layoutConnector(s, c, approximateTextMetrics);
      expect(l.connection).toEqual(at);
      expect(l.direction).toBe(d);
      expect(l.texts[0]?.content).toBe('L1');
      for (const v of Object.values(l.bounds)) expect(Number.isInteger(v)).toBe(true);
      const g = getObjectBounds(c, approximateTextMetrics, {
        resolveConnectorLayout: (x) => layoutConnector(s, x, approximateTextMetrics),
      });
      expect(g).toEqual(l.bounds);
      return {
        left: at.x - l.bounds.minX,
        right: l.bounds.maxX - at.x,
        up: at.y - l.bounds.minY,
        down: l.bounds.maxY - at.y,
      };
    };
    const down = extents('down');
    const up = extents('up');
    const right = extents('right');
    const left = extents('left');
    // Abgang nach unten: Grafik und Text oberhalb
    expect(down.up).toBeGreaterThan(down.down);
    expect(up.down).toBeGreaterThan(up.up);
    expect(right.left).toBeGreaterThan(right.right);
    expect(left.right).toBeGreaterThan(left.left);
  });
});

// --- Fang -----------------------------------------------------------------------------------------

describe('Fang (Abnahme 5)', () => {
  const coil = testProjectSymbol(testSymbols.coil, '00000000-0000-4000-8000-0000000000f1');
  const inst: SymbolInstanceObject = {
    id: '00000000-0000-4000-8000-0000000000f2',
    pageId: PAGE,
    layerId: BuiltinIds.layers.symbols,
    z: 0,
    kind: 'symbol',
    symbolId: coil.id,
    deviceId: DEVICE,
    role: 'main',
    // c1 bei (10 000, 10 000)
    position: { x: 10_000, y: 10_000 },
    rotation: 0,
    mirrored: false,
    connectionNames: {},
    textPlacements: {},
  };
  const junction: JunctionObject = {
    id: '00000000-0000-4000-8000-0000000000f3',
    pageId: PAGE,
    layerId: BuiltinIds.layers.wires,
    z: 1,
    kind: 'junction',
    position: { x: 10_200, y: 9800 },
    style: 'auto',
  };
  const wire = wireObject(
    '00000000-0000-4000-8000-0000000000f4',
    { type: 'free', point: { x: 6000, y: 9600 } },
    { type: 'free', point: { x: 14_000, y: 9600 } },
  );
  const kinds = ['connection', 'junction', 'wire', 'endpoint', 'grid'] as const;
  const opts = { kinds: [...kinds], tolerance: 500, gridSize: 400 };

  it('Anschluss vor Knoten vor Leitung vor Raster bei gleichem Abstand', () => {
    const s = singlePage([inst, junction, wire], { projectSymbols: [coil] });
    const q = createPageQueries(s, approximateTextMetrics);
    // Punkt mit gleichem Abstand 200 zu Anschluss (10 000, 10 000) ... per Symmetrie
    const p = { x: 10_000, y: 9800 };
    expect(q.snap(PAGE, p, opts)).toMatchObject({
      kind: 'connection',
      point: { x: 10_000, y: 10_000 },
    });
    const noConn = { ...opts, kinds: opts.kinds.filter((k) => k !== 'connection') };
    expect(q.snap(PAGE, p, noConn)).toMatchObject({
      kind: 'junction',
      point: junction.position,
      sourceId: junction.id,
    });
    const onlyWire = { ...opts, kinds: ['wire', 'grid'] as typeof opts.kinds };
    expect(q.snap(PAGE, p, onlyWire)).toMatchObject({
      kind: 'wire',
      point: { x: 10_000, y: 9600 },
      sourceId: wire.id,
    });
    expect(q.snap(PAGE, { x: 16_000, y: 12_000 }, opts)).toMatchObject({ kind: 'grid' });
  });

  it('Fang auf Leitung: Punkt auf dem Segment, auf dem Raster', () => {
    const s = singlePage([wire]);
    const q = createPageQueries(s, approximateTextMetrics);
    const r = q.snap(
      PAGE,
      { x: 8130, y: 9750 },
      { kinds: ['wire', 'grid'], tolerance: 500, gridSize: 400 },
    );
    expect(r).toMatchObject({ kind: 'wire', point: { x: 8000, y: 9600 }, sourceId: wire.id });
    expect(r.point.x % 400).toBe(0);
  });

  it('Verbinder-Anschluss fängt als junction; Knoten-Hit-Test und Rahmenauswahl', () => {
    const s = goldenState();
    const q = createPageQueries(s, approximateTextMetrics);
    const c = def(objectsOf(s, 'potentialConnector')[0]);
    expect(
      q.snap(
        c.pageId,
        { x: c.position.x + 30, y: c.position.y - 40 },
        {
          kinds: ['junction'],
          tolerance: 200,
          gridSize: 400,
        },
      ),
    ).toMatchObject({ kind: 'junction', point: c.position, sourceId: c.id });
    const j = def(objectsOf(s, 'junction')[0]);
    expect(q.hitTest(j.pageId, j.position, 10).map((h) => h.objectId)).toContain(j.id);
    const w = def(objectsOf(s, 'wire')[0]);
    const pts = layoutWire(s, w).points;
    const box = {
      minX: Math.min(...pts.map((p) => p.x)) - 10,
      minY: Math.min(...pts.map((p) => p.y)) - 10,
      maxX: Math.max(...pts.map((p) => p.x)) + 10,
      maxY: Math.max(...pts.map((p) => p.y)) + 10,
    };
    expect(q.selectInBox(w.pageId, box, 'inside')).toContain(w.id);
  });

  it('PageQueries.update: verschobene Instanz aktualisiert die Hüllkörper angehängter Leitungen', () => {
    const w2 = wireObject(
      '00000000-0000-4000-8000-0000000000f5',
      { type: 'connection', objectId: inst.id, connectionId: 'c1' },
      { type: 'free', point: { x: 2000, y: 2000 } },
    );
    const s = singlePage([inst, w2], { projectSymbols: [coil] });
    const q = createPageQueries(s, approximateTextMetrics);
    const moved = { ...inst, position: { x: 30_000, y: 20_000 } };
    const next = must(applyChangeSet(s, modify(inst, moved)));
    q.update(next, { changes: [{ kind: 'pageObject', id: inst.id, before: inst, after: moved }] });
    expect(q.hitTest(PAGE, { x: 16_000, y: 11_000 }, 50).map((h) => h.objectId)).toContain(w2.id);
  });
});

// --- Leistung --------------------------------------------------------------------------------------

describe('Leistung (Abnahme 7)', () => {
  function perfSnapshot(seed: number): { snapshot: DocumentSnapshot; wires: WireObject[] } {
    const base = buildEmptySnapshot();
    const pageId = createSequentialIdGenerator(`perfwire-page-${String(seed)}`)();
    const objects = generatePerfObjects(pageId, 10_000, seed);
    const sym = generatePerfSymbols(pageId, 2000, seed);
    const wires = generatePerfWires(pageId, sym.objects, 3000, seed);
    return {
      wires,
      snapshot: {
        ...base,
        pages: [
          {
            id: pageId,
            kind: 'schematic',
            functionNodeId: null,
            locationNodeId: null,
            number: 1,
            title: '',
            format: 'A3',
            orientation: 'landscape',
            templateId: BuiltinIds.defaultTitleBlockTemplate,
            gridSize: null,
            fieldValues: {},
          },
        ],
        pageObjects: [...objects, ...sym.objects, ...wires],
        devices: [...sym.devices],
        projectSymbols: [...sym.projectSymbols],
      },
    };
  }

  it('createDocumentState mit 10 000 Objekten + 2 000 Symbolen + 3 000 Leitungen < 400 ms', () => {
    const { snapshot } = perfSnapshot(11);
    must(createDocumentState(snapshot)); // Aufwärmen
    const t0 = nowMs();
    const state = must(createDocumentState(snapshot));
    const dt = nowMs() - t0;
    expect(state.pageObjects.size).toBe(15_000);
    expect(dt).toBeLessThan(400);
  });

  it('Änderung einer Leitung: Median < 2 ms', async () => {
    const { snapshot, wires } = perfSnapshot(12);
    let state = must(createDocumentState(snapshot));
    const target = def(wires[7]);
    let toggle = 0;
    const ms = await bestMedianMsSpaced(
      50,
      () => {
        const before = def(state.pageObjects.get(target.id)) as WireObject;
        toggle += 400;
        const after: WireObject = {
          ...before,
          vertices: [{ x: 4100 + (toggle % 8000), y: 4100 }],
        };
        state = must(
          applyChangeSet(state, {
            changes: [{ kind: 'pageObject', id: target.id, before, after }],
          }),
        );
      },
      { budget: 1.99, rounds: 60, pauseMs: 500 },
    );
    expect(ms).toBeLessThan(2);
  }, 90_000);
});
