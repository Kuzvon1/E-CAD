import { describe, expect, it } from 'vitest';
import type {
  DocumentEditor,
  DocumentState,
  DrawWireInput,
  EntityId,
  JunctionObject,
  PotentialConnectorObject,
  PropertySheet,
  PropertyTarget,
  SymbolInstanceObject,
  WireObject,
} from '../src/index';
import {
  BuiltinIds,
  PotentialPresets,
  adjustRoute,
  buildPropertySheet,
  buildRouteRequest,
  copyToClipboard,
  createPotential,
  createPropertyEditCommand,
  createStateDesignationFormatter,
  deleteDevices,
  deleteObjects,
  deletePage,
  deletePotentials,
  drawWire,
  drawWires,
  duplicateObjects,
  duplicatePage,
  layoutJunction,
  moveObjects,
  moveWireSegment,
  pasteObjects,
  placeContinuation,
  placePotentialConnector,
  reconnectWireEnd,
  rerouteWires,
  routeOrthogonal,
  setWireVertices,
  transformObjects,
  updateConnector,
  updateJunction,
  updateObjects,
  updatePotential,
  updateProjectSymbolsFromLibrary,
  updateWires,
  upsertProjectSymbol,
  wiringCommandFactories,
} from '../src/index';
import { testSymbols } from '../src/test-support/index';
import { canon, def, must } from './helpers';
import { UNKNOWN_ID, emptyEditor, expectInvalid, roundtrip } from './m2helpers';
import {
  expectAnchored,
  expectOrthogonal,
  free,
  goldenWiringEditor,
  junctions,
  newWireIds,
  pin,
  pointsOf,
  sceneWith,
  wireOf,
  wires,
} from './m3helpers';

/** Leitung ausführen und die neue(n) Leitungs-ID(s) liefern. */
function draw(editor: DocumentEditor, input: DrawWireInput): EntityId[] {
  const before = editor.getState();
  must(editor.execute(drawWire(input)));
  return newWireIds(before, editor.getState());
}

function sheetOf(state: DocumentState, target: PropertyTarget): PropertySheet {
  return buildPropertySheet(state, target, {
    formatDesignation: createStateDesignationFormatter(state),
  });
}

function goldenObjects(state: DocumentState) {
  const objects = [...state.pageObjects.values()];
  const pageIds = [...state.pages.values()].sort((a, b) => a.number - b.number).map((p) => p.id);
  const page1 = def(pageIds[0]);
  const page2 = def(pageIds[1]);
  const at = (x: number, y: number, kind: string, pageId = page1) =>
    def(
      objects.find(
        (o) =>
          o.kind === kind &&
          o.pageId === pageId &&
          'position' in o &&
          o.position.x === x &&
          o.position.y === y,
      ),
    );
  return {
    page1,
    page2,
    k1Coil: at(4000, 5000, 'symbol') as SymbolInstanceObject,
    k2NO: at(16_000, 5000, 'symbol') as SymbolInstanceObject,
    jTee: at(4000, 3600, 'junction') as JunctionObject,
    jCross: at(6000, 8000, 'junction') as JunctionObject,
    cL1: at(4000, 2000, 'potentialConnector') as PotentialConnectorObject,
    x1a: at(2000, 8000, 'continuation'),
  };
}

describe('drawWire / drawWires (Abnahme 1, 4)', () => {
  it('Auto-Routing zwischen zwei Anschlüssen um ein Hindernis, orthogonal, execute/undo/redo', () => {
    const { editor, pageId, instances } = sceneWith([
      { def: testSymbols.coil, x: 4000, y: 4000 },
      { def: testSymbols.coil, x: 4000, y: 12_000 },
      { def: testSymbols.contactNO, x: 4000, y: 8000 },
    ]);
    const [a, b] = instances as [SymbolInstanceObject, SymbolInstanceObject];
    const cs = roundtrip(editor, drawWire({ pageId, from: pin(a, 'c2'), to: pin(b, 'c1') }));
    expect(cs.changes).toHaveLength(1);
    const state = editor.getState();
    const w = def(wires(state)[0]);
    expect(w.routing).toBe('auto');
    expect(w.layerId).toBe(BuiltinIds.layers.wires);
    const pts = pointsOf(state, w.id);
    expectOrthogonal(pts);
    expect(pts[0]).toEqual({ x: 4000, y: 5600 });
    expect(pts[pts.length - 1]).toEqual({ x: 4000, y: 12_000 });
    // umgeht das Hindernis (Schließer dazwischen): mindestens ein Knick
    expect(pts.length).toBeGreaterThan(2);
  });

  it('zweite Leitung am selben Anschluss wird geroutet (nicht Ausweichlösung)', () => {
    const { editor, pageId, instances } = sceneWith([
      { def: testSymbols.coil, x: 4000, y: 4000 },
      { def: testSymbols.coil, x: 12_000, y: 12_000 },
      { def: testSymbols.coil, x: 20_000, y: 12_000 },
    ]);
    const [a, b, c] = instances as [
      SymbolInstanceObject,
      SymbolInstanceObject,
      SymbolInstanceObject,
    ];
    draw(editor, { pageId, from: pin(a, 'c2'), to: pin(b, 'c1') });
    const state = editor.getState();
    const req = buildRouteRequest(
      state,
      pageId,
      { point: { x: 4000, y: 5600 }, direction: 'down' },
      { point: { x: 20_000, y: 12_000 }, direction: 'up' },
    );
    expect(req.existingSegments).toHaveLength(0);
    expect(routeOrthogonal(req).status).toBe('routed');
    const [id] = draw(editor, { pageId, from: pin(a, 'c2'), to: pin(c, 'c1') });
    expectOrthogonal(pointsOf(editor.getState(), def(id)));
  });

  it('Vorgaben aus WireSettings, Knickpunkte → manual, kollineare Punkte entfernt', () => {
    const {
      editor,
      page: { id: pageId },
    } = emptyEditor('m3d');
    const cs = must(
      editor.execute(
        drawWire({
          pageId,
          from: free(0, 0),
          to: free(4000, 4000),
          vertices: [
            { x: 0, y: 2000 },
            { x: 0, y: 4000.4 },
          ],
          attributes: { number: 'X1', color: 'RD' },
        }),
      ),
    );
    const w = cs.changes[0]?.after as WireObject;
    expect(w.vertices).toEqual([{ x: 0, y: 4000 }]);
    expect(w.routing).toBe('manual');
    expect(w.attributes).toEqual({
      number: 'X1',
      numberSource: 'manual',
      crossSection: null,
      color: 'RD',
    });
  });

  it('drawWires: drei Phasen in einem Undo-Schritt', () => {
    const { editor, pageId, instances } = sceneWith([
      { def: testSymbols.motor, x: 8000, y: 12_000 },
    ]);
    const motor = def(instances[0]);
    const before = canon(editor.getState());
    const inputs: DrawWireInput[] = ['c1', 'c2', 'c3'].map((c, i) => ({
      pageId,
      from: free(7600 + i * 400, 4000),
      to: pin(motor, c),
    }));
    must(editor.execute(drawWires(inputs)));
    expect(wires(editor.getState())).toHaveLength(3);
    expect(editor.undoLabelKey()).toBe('commands.drawWires');
    must(editor.undo());
    expect(canon(editor.getState())).toBe(before);
  });

  it('Fehlerfälle ändern nichts', () => {
    const { editor, pageId, instances } = sceneWith([{ def: testSymbols.coil, x: 4000, y: 4000 }]);
    const a = def(instances[0]);
    expectInvalid(editor, drawWire({ pageId, from: pin(a, 'c1'), to: pin(a, 'c1') }), 'sameAnchor');
    expectInvalid(
      editor,
      drawWire({ pageId, from: pin(a, 'c1'), to: pin(a, 'zz') }),
      'unknownConnection',
    );
    expectInvalid(
      editor,
      drawWire({ pageId, from: pin(a, 'c1'), to: { type: 'junction', objectId: a.id } }),
      'invalidAnchor',
    );
    expectInvalid(
      editor,
      drawWire({ pageId, from: free(0, 0), to: { type: 'junction', objectId: UNKNOWN_ID } }),
      'unknownObject',
    );
    expectInvalid(editor, drawWire({ pageId, from: free(5, 5), to: free(5, 5) }), 'sameAnchor');
    expectInvalid(
      editor,
      drawWire({ pageId: UNKNOWN_ID, from: free(0, 0), to: free(400, 0) }),
      'unknownPage',
    );
    must(
      editor.execute(
        placeContinuation({ pageId, position: { x: 0, y: 0 }, direction: 'down', name: 'X' }),
      ),
    );
    const x = def(
      [...editor.getState().pageObjects.values()].find((o) => o.kind === 'continuation'),
    );
    expectInvalid(
      editor,
      drawWire({ pageId, from: free(0, 0), to: { type: 'connector', objectId: x.id } }),
      'degenerateWire',
    );
    const other = must(editor.execute(duplicatePage(pageId)));
    const otherPage = def(other.changes.find((c) => c.kind === 'page')?.id);
    expectInvalid(
      editor,
      drawWire({ pageId: otherPage, from: free(0, 0), to: pin(a, 'c1') }),
      'wrongPage',
    );
  });
});

describe('Abzweig auf Leitung (Abnahme 3)', () => {
  it('Klick auf Leitungsmitte → 2 Leitungen + Knoten, Attribute an beiden, ein Undo; dann Kreuz, dann voll', () => {
    const {
      editor,
      page: { id: pageId },
    } = emptyEditor('m3b');
    const [main] = draw(editor, {
      pageId,
      from: free(4000, 4000),
      to: free(12_000, 4000),
      attributes: { number: '7', color: 'BK', crossSection: 1500 },
    });
    must(
      editor.execute(
        updateWires([def(main)], { label: { offset: { x: 0, y: -100 }, visible: true } }),
      ),
    );
    const before = canon(editor.getState());
    const tee = must(
      editor.execute(
        drawWire({
          pageId,
          from: free(8000, 8000),
          to: { type: 'onWire', wireId: def(main), point: { x: 8010, y: 3990 } },
        }),
      ),
    );
    expect(editor.undoLabelKey()).toBe('commands.drawWire');
    let state = editor.getState();
    const js = junctions(state);
    expect(js).toHaveLength(1);
    const j = def(js[0]);
    expect(j.position).toEqual({ x: 8000, y: 4000 });
    expect(j.style).toBe('auto');
    expect(layoutJunction(state, j).kind).toBe('tee');
    expect(layoutJunction(state, j).drawDot).toBe(true);
    const parts = wires(state).filter((w) => w.attributes.number === '7');
    expect(parts).toHaveLength(2);
    for (const p of parts) {
      expect(p.attributes).toEqual({
        number: '7',
        numberSource: 'manual',
        crossSection: 1500,
        color: 'BK',
      });
    }
    expect(wireOf(state, def(main)).label).not.toBeNull();
    expect(parts.find((p) => p.id !== main)?.label).toBeNull();
    expect(tee.changes.length).toBe(4);
    must(editor.undo());
    expect(canon(editor.getState())).toBe(before);
    must(editor.redo());

    // zweiter Abzweig am selben Knoten → Kreuz (4 Leitungen)
    must(
      editor.execute(
        drawWire({
          pageId,
          from: free(8000, 0),
          to: { type: 'onWire', wireId: def(main), point: { x: 8000, y: 4000 } },
        }),
      ),
    );
    state = editor.getState();
    expect(layoutJunction(state, j).kind).toBe('cross');
    expect(junctions(state)).toHaveLength(1);
    // fünfte Leitung → junctionFull
    expectInvalid(
      editor,
      drawWire({ pageId, from: free(0, 0), to: { type: 'junction', objectId: j.id } }),
      'junctionFull',
    );
  });

  it('Klick auf ein freies Leitungsende verbindet über einen neuen Knoten (keine Teilung)', () => {
    const {
      editor,
      page: { id: pageId },
    } = emptyEditor('m3f');
    const [w] = draw(editor, { pageId, from: free(0, 0), to: free(4000, 0) });
    must(
      editor.execute(
        drawWire({
          pageId,
          from: free(4000, 4000),
          to: { type: 'onWire', wireId: def(w), point: { x: 4000, y: 0 } },
        }),
      ),
    );
    const state = editor.getState();
    expect(wires(state)).toHaveLength(2);
    expect(junctions(state)).toHaveLength(1);
    expect(wireOf(state, def(w)).to.type).toBe('junction');
  });
});

describe('Leitungen bearbeiten (Abnahme 1)', () => {
  function oneWire() {
    const { editor, pageId, instances } = sceneWith([
      { def: testSymbols.coil, x: 4000, y: 4000 },
      { def: testSymbols.coil, x: 12_000, y: 12_000 },
    ]);
    const [a, b] = instances as [SymbolInstanceObject, SymbolInstanceObject];
    const [id] = draw(editor, { pageId, from: pin(a, 'c2'), to: pin(b, 'c1') });
    return { editor, pageId, a, b, id: def(id) };
  }

  it('updateWires: Attribute, Nummer → manual, leer → none, Layer, ein Undo', () => {
    const { editor, id } = oneWire();
    roundtrip(editor, updateWires([id], { attributes: { number: '12', crossSection: 2500 } }));
    expect(wireOf(editor.getState(), id).attributes).toEqual({
      number: '12',
      numberSource: 'manual',
      crossSection: 2500,
      color: null,
    });
    must(editor.execute(updateWires([id], { attributes: { number: '' } })));
    expect(wireOf(editor.getState(), id).attributes.numberSource).toBe('none');
    expectInvalid(editor, updateWires([id], { layerId: UNKNOWN_ID }), 'unknownLayer');
    expectInvalid(editor, updateWires([UNKNOWN_ID], {}), 'unknownObject');
    const notWire = def([...editor.getState().pageObjects.values()].find((o) => o.kind !== 'wire'));
    expectInvalid(editor, updateWires([notWire.id], {}), 'wrongObjectKind');
    // ungültige Farbe lehnt die Validierung ab
    expectInvalid(editor, updateWires([id], { attributes: { color: 'GNGN' } }));
  });

  it('setWireVertices, moveWireSegment, rerouteWires', () => {
    const { editor, id } = oneWire();
    roundtrip(
      editor,
      setWireVertices(id, [
        { x: 4000, y: 8000 },
        { x: 12_000, y: 8000 },
      ]),
    );
    let w = wireOf(editor.getState(), id);
    expect(w.routing).toBe('manual');
    expect(w.vertices).toEqual([
      { x: 4000, y: 8000 },
      { x: 12_000, y: 8000 },
    ]);
    // inneres Segment (Index 1) um 800 nach unten
    roundtrip(editor, moveWireSegment(id, 1, 800));
    w = wireOf(editor.getState(), id);
    expect(w.vertices).toEqual([
      { x: 4000, y: 8800 },
      { x: 12_000, y: 8800 },
    ]);
    // Endsegment (Index 0, senkrecht) um 400 nach rechts: zusätzlicher Knick
    roundtrip(editor, moveWireSegment(id, 0, 400));
    const pts = pointsOf(editor.getState(), id);
    expectOrthogonal(pts);
    expect(pts[0]).toEqual({ x: 4000, y: 5600 });
    expect(pts[1]).toEqual({ x: 4000, y: 6000 });
    expect(pts[2]).toEqual({ x: 4400, y: 6000 });
    expectInvalid(editor, moveWireSegment(id, 99, 400), 'invalidSegment');
    expect(must(editor.execute(moveWireSegment(id, 1, 0))).changes).toHaveLength(0);
    roundtrip(editor, rerouteWires([id]));
    w = wireOf(editor.getState(), id);
    expect(w.routing).toBe('auto');
    expectOrthogonal(pointsOf(editor.getState(), id));
    expectInvalid(
      editor,
      setWireVertices(
        id,
        Array.from({ length: 300 }, (_, i) => ({ x: i, y: 0 })),
      ),
      'tooManyVertices',
    );
  });

  it('reconnectWireEnd: freies Ende an neuen Anschluss, gleicher Anker abgelehnt, alter Knoten verwaist → gelöscht', () => {
    const { editor, pageId, a, b, id } = oneWire();
    must(editor.execute(deleteObjects([b.id])));
    expect(wireOf(editor.getState(), id).to).toEqual(free(12_000, 12_000));
    roundtrip(editor, reconnectWireEnd(id, 'to', pin(a, 'c1')));
    expect(wireOf(editor.getState(), id).to).toEqual(pin(a, 'c1'));
    expectOrthogonal(pointsOf(editor.getState(), id));
    expectInvalid(editor, reconnectWireEnd(id, 'to', pin(a, 'c2')), 'sameAnchor');
    expectInvalid(
      editor,
      reconnectWireEnd(id, 'to', { type: 'onWire', wireId: id, point: { x: 0, y: 0 } }),
      'invalidAnchor',
    );
    // Ende von einem Knoten lösen → Knoten ohne Leitung wird gelöscht
    const [w2] = draw(editor, { pageId, from: free(20_000, 0), to: free(20_000, 8000) });
    must(
      editor.execute(
        drawWire({
          pageId,
          from: free(24_000, 4000),
          to: { type: 'onWire', wireId: def(w2), point: { x: 20_000, y: 4000 } },
        }),
      ),
    );
    const j = def(junctions(editor.getState())[0]);
    must(
      editor.execute(
        deleteObjects(
          wires(editor.getState())
            .filter((w) => w.id !== id && w.from.type === 'junction')
            .map((w) => w.id),
        ),
      ),
    );
    expect(editor.getState().pageObjects.has(j.id)).toBe(true);
    const remaining = wires(editor.getState()).filter(
      (w) => w.to.type === 'junction' || w.from.type === 'junction',
    );
    for (const w of remaining)
      must(
        editor.execute(
          reconnectWireEnd(w.id, w.to.type === 'junction' ? 'to' : 'from', free(30_000, 30_000)),
        ),
      );
    expect(editor.getState().pageObjects.has(j.id)).toBe(false);
  });

  it('updateJunction', () => {
    const editor = goldenWiringEditor();
    const { jTee } = goldenObjects(editor.getState());
    roundtrip(editor, updateJunction(jTee.id, { style: 'plain' }));
    expect(must(editor.execute(updateJunction(jTee.id, { style: 'plain' }))).changes).toHaveLength(
      0,
    );
    const sym = goldenObjects(editor.getState()).k1Coil;
    expectInvalid(editor, updateJunction(sym.id, { style: 'dot' }), 'wrongObjectKind');
  });

  it('Factory-Objekt enthält alle Fabrikfunktionen des Contracts', () => {
    expect(Object.keys(wiringCommandFactories).sort()).toEqual(
      [
        'createPotential',
        'deletePotentials',
        'drawWire',
        'drawWires',
        'moveWireSegment',
        'numberWires',
        'placeContinuation',
        'placePotentialConnector',
        'reconnectWireEnd',
        'removeWireNumbers',
        'rerouteWires',
        'setWireVertices',
        'updateConnector',
        'updateJunction',
        'updatePotential',
        'updateWires',
      ].sort(),
    );
  });
});

describe('Verbinder und Potenziale (Abnahme 1)', () => {
  it('Potenzialverbinder mit neuem und vorhandenem Potenzial, Fehler doppelter Name/unbekannt', () => {
    const {
      editor,
      page: { id: pageId },
    } = emptyEditor('m3p');
    const l1 = def(PotentialPresets[0]);
    roundtrip(
      editor,
      placePotentialConnector({
        pageId,
        position: { x: 4000, y: 2000 },
        direction: 'down',
        potential: { type: 'new', definition: l1 },
      }),
    );
    const state = editor.getState();
    const p = def(state.findPotentialByName('L1'));
    roundtrip(
      editor,
      placePotentialConnector({
        pageId,
        position: { x: 8000, y: 2000 },
        direction: 'down',
        potential: { type: 'existing', potentialId: p.id },
      }),
    );
    expect(editor.getState().getPotentialConnectorIds(p.id)).toHaveLength(2);
    expectInvalid(
      editor,
      placePotentialConnector({
        pageId,
        position: { x: 0, y: 0 },
        direction: 'down',
        potential: { type: 'new', definition: l1 },
      }),
      'duplicatePotentialName',
    );
    expectInvalid(
      editor,
      placePotentialConnector({
        pageId,
        position: { x: 0, y: 0 },
        direction: 'down',
        potential: { type: 'existing', potentialId: UNKNOWN_ID },
      }),
      'unknownPotential',
    );
  });

  it('Potenziale anlegen/ändern/löschen (Name eindeutig, benutzte nicht löschbar)', () => {
    const {
      editor,
      page: { id: pageId },
    } = emptyEditor('m3q');
    roundtrip(editor, createPotential(def(PotentialPresets[0])));
    roundtrip(editor, createPotential(def(PotentialPresets[3])));
    const l1 = def(editor.getState().findPotentialByName('L1'));
    const n = def(editor.getState().findPotentialByName('N'));
    expectInvalid(editor, createPotential(def(PotentialPresets[0])), 'duplicatePotentialName');
    expectInvalid(editor, updatePotential(l1.id, { name: 'N' }), 'duplicatePotentialName');
    expectInvalid(editor, updatePotential(l1.id, { name: ' L1' }), 'invalidName');
    roundtrip(editor, updatePotential(l1.id, { name: 'L1.0', voltage: '230 V' }));
    expect(editor.getState().potentials.get(l1.id)?.name).toBe('L1.0');
    must(
      editor.execute(
        placePotentialConnector({
          pageId,
          position: { x: 0, y: 0 },
          direction: 'down',
          potential: { type: 'existing', potentialId: l1.id },
        }),
      ),
    );
    expectInvalid(editor, deletePotentials([l1.id]), 'potentialInUse');
    expectInvalid(editor, deletePotentials([UNKNOWN_ID]), 'unknownPotential');
    roundtrip(editor, deletePotentials([n.id]));
  });

  it('Unterbrechungsstelle: Name getrimmt, ungültig abgelehnt; updateConnector mit Richtung führt Leitung nach', () => {
    const {
      editor,
      page: { id: pageId },
    } = emptyEditor('m3c');
    roundtrip(
      editor,
      placeContinuation({
        pageId,
        position: { x: 4000, y: 4000 },
        direction: 'down',
        name: '  X1 ',
      }),
    );
    const c = def(
      [...editor.getState().pageObjects.values()].find((o) => o.kind === 'continuation'),
    );
    expect((c as { name: string }).name).toBe('X1');
    expectInvalid(
      editor,
      placeContinuation({ pageId, position: { x: 0, y: 0 }, direction: 'down', name: '   ' }),
      'invalidName',
    );
    const [w] = draw(editor, {
      pageId,
      from: { type: 'connector', objectId: c.id },
      to: free(4000, 8000),
    });
    expect(pointsOf(editor.getState(), def(w))).toEqual([
      { x: 4000, y: 4000 },
      { x: 4000, y: 8000 },
    ]);
    roundtrip(editor, updateConnector(c.id, { direction: 'right', name: 'X2' }));
    const pts = pointsOf(editor.getState(), def(w));
    expectOrthogonal(pts);
    expect(pts[1]?.x).toBeGreaterThan(4000);
    expectInvalid(editor, updateConnector(c.id, { potentialId: UNKNOWN_ID }), 'notApplicable');
  });
});

describe('Pflichten der M1/M2-Befehle (Abnahme 4, Regeln 1–6)', () => {
  /** Szene aus Abnahme 4: Symbol S mit drei Leitungen (auto, manual, beide Anker in Auswahl). */
  function scene4() {
    const { editor, pageId, instances } = sceneWith([
      { def: testSymbols.coil, x: 8000, y: 8000 },
      { def: testSymbols.contactNO, x: 8000, y: 2000 },
      { def: testSymbols.contactNO, x: 16_000, y: 12_000 },
      { def: testSymbols.contactNO, x: 12_000, y: 4000 },
    ]);
    const [s, t1, t2, u] = instances as [
      SymbolInstanceObject,
      SymbolInstanceObject,
      SymbolInstanceObject,
      SymbolInstanceObject,
    ];
    const auto = def(draw(editor, { pageId, from: pin(t1, 'c2'), to: pin(s, 'c1') })[0]);
    const manual = def(
      draw(editor, {
        pageId,
        from: pin(s, 'c2'),
        to: pin(t2, 'c1'),
        vertices: [
          { x: 8000, y: 10_800 },
          { x: 16_000, y: 10_800 },
        ],
      })[0],
    );
    const both = def(
      draw(editor, {
        pageId,
        from: pin(u, 'c2'),
        to: pin(s, 'c1'),
        vertices: [
          { x: 12_000, y: 6800 },
          { x: 8000, y: 6800 },
        ],
      })[0],
    );
    return { editor, pageId, s, u, auto, manual, both };
  }

  const table = (state: DocumentState, ids: readonly EntityId[]) =>
    ids.map((id) => pointsOf(state, id).map((p) => [p.x, p.y]));

  it('Verschieben: auto neu geroutet, manual per Gummiband, beide Anker → als Ganzes', () => {
    const { editor, s, u, auto, manual, both } = scene4();
    expect(wireOf(editor.getState(), auto).routing).toBe('auto');
    roundtrip(editor, moveObjects([s.id, u.id], 800, 0));
    const state = editor.getState();
    expect(table(state, [auto, manual, both])).toEqual([
      [
        [8000, 3600],
        [8000, 7600],
        [8800, 7600],
        [8800, 8000],
      ],
      [
        [8800, 9600],
        [8800, 10_000],
        [8000, 10_000],
        [8000, 10_800],
        [16_000, 10_800],
        [16_000, 12_000],
      ],
      [
        [12_800, 5600],
        [12_800, 6800],
        [8800, 6800],
        [8800, 8000],
      ],
    ]);
    for (const id of [auto, manual, both]) expectOrthogonal(pointsOf(state, id));
    expect(wireOf(state, manual).routing).toBe('manual');
  });

  it('Drehen um 90°: alle orthogonal, Abgangsrichtungen eingehalten', () => {
    const { editor, s, auto, manual, both } = scene4();
    roundtrip(
      editor,
      transformObjects({
        objectIds: [s.id],
        pivot: { x: 8000, y: 8800 },
        operation: { type: 'rotate', quarterTurns: 1 },
      }),
    );
    const state = editor.getState();
    expect(table(state, [auto, manual])).toEqual([
      [
        [8000, 3600],
        [8000, 8400],
        [9200, 8400],
        [9200, 8800],
        [8800, 8800],
      ],
      [
        [7200, 8800],
        [6800, 8800],
        [6800, 10_800],
        [16_000, 10_800],
        [16_000, 12_000],
      ],
    ]);
    for (const id of [auto, manual, both]) expectOrthogonal(pointsOf(state, id));
  });

  it('Spiegeln von Symbol und Leitung zusammen: Leitung als Ganzes gespiegelt', () => {
    const { editor, s, u, both } = scene4();
    const before = pointsOf(editor.getState(), both);
    must(
      editor.execute(
        transformObjects({
          objectIds: [s.id, u.id, both],
          pivot: { x: 10_000, y: 0 },
          operation: { type: 'mirror', axis: 'vertical' },
        }),
      ),
    );
    expect(pointsOf(editor.getState(), both)).toEqual(
      before.map((p) => ({ x: 20_000 - p.x, y: p.y })),
    );
  });

  it('allein verschobene Leitung: Knickpunkte verschoben, Enden bleiben, wird manual', () => {
    const { editor, auto } = scene4();
    must(editor.execute(moveObjects([auto], 2000, 0)));
    const state = editor.getState();
    const pts = pointsOf(state, auto);
    expect(pts[0]).toEqual({ x: 8000, y: 3600 });
    expect(pts[pts.length - 1]).toEqual({ x: 8000, y: 8000 });
    expectOrthogonal(pts);
    expect(wireOf(state, auto).routing).toBe('manual');
  });

  it('updateObjects (Lage im Eigenschaftenfenster) wie Verschieben', () => {
    const { editor, s, auto } = scene4();
    must(editor.execute(updateObjects([{ id: s.id, patch: { position: { x: 8000, y: 8400 } } }])));
    const pts = pointsOf(editor.getState(), auto);
    expect(pts[pts.length - 1]).toEqual({ x: 8000, y: 8400 });
    expectOrthogonal(pts);
    const r = must(
      createPropertyEditCommand({ type: 'objects', ids: [s.id] }, [
        { key: 'symbol.rotation', value: 180_000 },
      ]),
    );
    must(editor.execute(r));
    expectAnchored(editor.getState());
    for (const w of wires(editor.getState())) expectOrthogonal(pointsOf(editor.getState(), w.id));
  });

  it('Löschen: freie Enden an alter Position; Betriebsmittel löschen ebenso; Seite löschen löscht alles', () => {
    const { editor, s, auto, manual, both } = scene4();
    roundtrip(editor, deleteObjects([s.id]));
    const state = editor.getState();
    expect(wireOf(state, auto).to).toEqual(free(8000, 8000));
    expect(wireOf(state, manual).from).toEqual(free(8000, 9600));
    expect(wireOf(state, both).to).toEqual(free(8000, 8000));
    expect(wireOf(state, manual).vertices).toEqual([
      { x: 8000, y: 10_800 },
      { x: 16_000, y: 10_800 },
    ]);
    must(editor.undo());
    roundtrip(editor, deleteDevices([def(s.deviceId)]));
    expect(wireOf(editor.getState(), auto).to).toEqual(free(8000, 8000));
    must(editor.undo());
    const pageId = s.pageId;
    roundtrip(editor, deletePage(pageId));
    expect(wires(editor.getState())).toHaveLength(0);
  });

  it('Löschen eines Knotens: Enden frei; Knoten ohne Leitungen werden mitgelöscht, mit zwei bleiben', () => {
    const editor = goldenWiringEditor();
    const { jTee } = goldenObjects(editor.getState());
    const attached = editor.getState().getAttachedWireIds(jTee.id);
    expect(attached).toHaveLength(3);
    roundtrip(editor, deleteObjects([jTee.id]));
    for (const id of attached) {
      const w = wireOf(editor.getState(), id);
      expect([w.from, w.to]).toContainEqual(free(4000, 3600));
    }
    must(editor.undo());
    // eine Leitung löschen → Knoten bleibt mit 2 Leitungen
    must(editor.execute(deleteObjects([def(attached[0])])));
    expect(editor.getState().pageObjects.has(jTee.id)).toBe(true);
    // alle drei löschen → Knoten verwaist → gelöscht
    must(editor.undo());
    roundtrip(editor, deleteObjects([...attached]));
    expect(editor.getState().pageObjects.has(jTee.id)).toBe(false);
  });

  it('Seite duplizieren: Leitungen, Knoten, Verbinder mit umgesetzten Ankern', () => {
    const editor = goldenWiringEditor();
    const { page1 } = goldenObjects(editor.getState());
    const before = editor.getState();
    const cs = roundtrip(editor, duplicatePage(page1));
    const copyPage = def(cs.changes.find((c) => c.kind === 'page')?.id);
    const state = editor.getState();
    const copied = wires(state).filter((w) => w.pageId === copyPage);
    expect(copied).toHaveLength(wires(before).filter((w) => w.pageId === page1).length);
    for (const w of copied) {
      for (const end of [w.from, w.to]) {
        if (end.type !== 'free') expect(state.pageObjects.get(end.objectId)?.pageId).toBe(copyPage);
      }
    }
    expectAnchored(state);
  });
});

describe('Zwischenablage (Abnahme 5)', () => {
  it('Symbol A + Leitung zu Symbol B (nicht ausgewählt) → eingefügte Leitung mit freiem Ende', () => {
    const { editor, pageId, instances } = sceneWith([
      { def: testSymbols.coil, x: 4000, y: 4000 },
      { def: testSymbols.coil, x: 4000, y: 12_000 },
    ]);
    const [a, b] = instances as [SymbolInstanceObject, SymbolInstanceObject];
    const [w] = draw(editor, { pageId, from: pin(a, 'c2'), to: pin(b, 'c1') });
    must(editor.execute(updateWires([def(w)], { attributes: { number: '5', color: 'BU' } })));
    const payload = copyToClipboard(editor.getState(), [a.id, def(w)], 'p');
    const pw = def(payload.objects.find((o): o is WireObject => o.kind === 'wire'));
    expect(pw.from).toEqual(pin(a, 'c2'));
    expect(pw.to).toEqual(free(4000, 12_000));
    const before = editor.getState();
    roundtrip(
      editor,
      pasteObjects(payload, {
        targetPageId: pageId,
        position: { x: 20_000, y: 4000 },
        designation: 'renumber',
        projectId: 'p',
      }),
    );
    const state = editor.getState();
    const [nw] = newWireIds(before, state);
    const pasted = wireOf(state, def(nw));
    expect(pasted.from.type).toBe('connection');
    expect(pasted.from.type !== 'free' && pasted.from.objectId).not.toBe(a.id);
    expect(pasted.to.type).toBe('free');
    expect(pasted.attributes).toEqual({
      number: '',
      numberSource: 'none',
      crossSection: null,
      color: 'BU',
    });
    expectAnchored(state);
    // Duplizieren: gleiche Regel
    must(
      editor.execute(
        duplicateObjects([a.id, def(w)], { x: 0, y: 8000 }, { designation: 'renumber' }),
      ),
    );
    expectAnchored(editor.getState());
  });

  it('beide Anker kopiert → Anker umgesetzt, Linienzug verschoben', () => {
    const { editor, pageId, instances } = sceneWith([
      { def: testSymbols.coil, x: 4000, y: 4000 },
      { def: testSymbols.coil, x: 4000, y: 12_000 },
    ]);
    const [a, b] = instances as [SymbolInstanceObject, SymbolInstanceObject];
    const [w] = draw(editor, { pageId, from: pin(a, 'c2'), to: pin(b, 'c1') });
    const src = pointsOf(editor.getState(), def(w));
    const before = editor.getState();
    must(
      editor.execute(
        duplicateObjects([a.id, b.id, def(w)], { x: 8000, y: 0 }, { designation: 'renumber' }),
      ),
    );
    const [nw] = newWireIds(before, editor.getState());
    expect(pointsOf(editor.getState(), def(nw))).toEqual(
      src.map((p) => ({ x: p.x + 8000, y: p.y })),
    );
  });

  it('Potenzialverbinder in leeres Projekt → Potenzial angelegt; mit gleichnamigem → wiederverwendet', () => {
    const golden = goldenWiringEditor();
    const { cL1 } = goldenObjects(golden.getState());
    const payload = copyToClipboard(golden.getState(), [cL1.id], 'golden');
    expect(payload.potentials?.map((p) => p.name)).toEqual(['L1']);

    const {
      editor,
      page: { id: pageId },
    } = emptyEditor('m3clip');
    roundtrip(
      editor,
      pasteObjects(payload, {
        targetPageId: pageId,
        position: { x: 0, y: 0 },
        designation: 'renumber',
        projectId: 'other',
      }),
    );
    const l1 = def(editor.getState().findPotentialByName('L1'));
    expect(l1.voltage).toBe('400 V AC');
    expect(l1.id).not.toBe(cL1.potentialId);
    must(
      editor.execute(
        pasteObjects(payload, {
          targetPageId: pageId,
          position: { x: 4000, y: 0 },
          designation: 'renumber',
          projectId: 'other',
        }),
      ),
    );
    expect(editor.getState().potentials.size).toBe(1);
    expect(editor.getState().getPotentialConnectorIds(l1.id)).toHaveLength(2);

    // gleiches Projekt: vorhandenes L1 wird verwendet
    const cs = must(
      golden.execute(
        pasteObjects(payload, {
          targetPageId: goldenObjects(golden.getState()).page2,
          position: { x: 0, y: 0 },
          designation: 'keep',
          projectId: 'golden',
        }),
      ),
    );
    expect(cs.changes.some((c) => c.kind === 'potential')).toBe(false);
  });
});

describe('Projektsymbole (Abnahme 6)', () => {
  it('Projektsymbol aktualisieren mit entferntem Anschluss → Leitungsende frei an alter Position', () => {
    const { editor, pageId, instances } = sceneWith([
      { def: testSymbols.coil, x: 4000, y: 4000 },
      { def: testSymbols.coil, x: 4000, y: 12_000 },
    ]);
    const [a, b] = instances as [SymbolInstanceObject, SymbolInstanceObject];
    const [w] = draw(editor, { pageId, from: pin(a, 'c2'), to: pin(b, 'c1') });
    const definition = {
      ...testSymbols.coil,
      revision: 2,
      connections: testSymbols.coil.connections.filter((c) => c.id !== 'c2'),
    };
    roundtrip(
      editor,
      updateProjectSymbolsFromLibrary([
        { projectSymbolId: a.symbolId, libraryVersion: '2.0.0', definition },
      ]),
    );
    expect(wireOf(editor.getState(), def(w)).from).toEqual(free(4000, 5600));
  });

  it('verschobener Anschluss zieht die Leitung nach (upsertProjectSymbol)', () => {
    const { editor, pageId, instances } = sceneWith([
      { def: testSymbols.coil, x: 4000, y: 4000 },
      { def: testSymbols.coil, x: 4000, y: 12_000 },
    ]);
    const [a, b] = instances as [SymbolInstanceObject, SymbolInstanceObject];
    const [w] = draw(editor, { pageId, from: pin(a, 'c2'), to: pin(b, 'c1') });
    const sym = def(editor.getState().projectSymbols.get(a.symbolId));
    const definition = {
      ...sym.definition,
      revision: 2,
      connections: sym.definition.connections.map((c) =>
        c.id === 'c2' ? { ...c, position: { x: 0, y: 2000 } } : c,
      ),
    };
    roundtrip(editor, upsertProjectSymbol({ ...sym, definition }));
    const pts = pointsOf(editor.getState(), def(w));
    // Symbol b nutzt dasselbe Projektsymbol: c1 bleibt, c2 von a liegt jetzt bei y = 6000
    expect(pts[0]).toEqual({ x: 4000, y: 6000 });
    expectOrthogonal(pts);
  });
});

describe('Eigenschaftenfenster (Abnahme 7)', () => {
  it('Snapshot je neuer Objektart', () => {
    const editor = goldenWiringEditor();
    const state = editor.getState();
    const { jTee, cL1, x1a } = goldenObjects(state);
    const wire = def(wires(state).find((w) => w.attributes.number === 'L1.1'));
    for (const id of [wire.id, jTee.id, cL1.id, x1a.id]) {
      expect(sheetOf(state, { type: 'objects', ids: [id] })).toMatchSnapshot(
        state.pageObjects.get(id)?.kind,
      );
    }
  });

  it('Mehrfachauswahl: gemeinsame Felder; Farbe bei 3 Leitungen = ein Undo-Schritt', () => {
    const editor = goldenWiringEditor();
    const ids = wires(editor.getState())
      .slice(0, 3)
      .map((w) => w.id);
    const sheet = sheetOf(editor.getState(), { type: 'objects', ids });
    expect(sheet.titleKey).toBe('inspector.title.wire');
    const keys = sheet.groups.flatMap((g) => g.fields.map((f) => f.key));
    expect(keys).toContain('wire.color');
    expect(keys).toContain('wire.crossSection');
    const before = canon(editor.getState());
    const undoBefore = editor.undoLabelKey();
    must(
      editor.execute(
        must(
          createPropertyEditCommand({ type: 'objects', ids }, [{ key: 'wire.color', value: 'BK' }]),
        ),
      ),
    );
    for (const id of ids) expect(wireOf(editor.getState(), id).attributes.color).toBe('BK');
    expect(editor.undoLabelKey()).toBe('commands.editProperties');
    must(editor.undo());
    expect(canon(editor.getState())).toBe(before);
    expect(editor.undoLabelKey()).toBe(undoBefore);
  });

  it('Nummer von Hand → manual, Querschnitt frei, ungültige Werte abgelehnt, Verbinderfelder', () => {
    const editor = goldenWiringEditor();
    const state = editor.getState();
    const w = def(wires(state).find((x) => x.attributes.numberSource === 'auto'));
    must(
      editor.execute(
        must(
          createPropertyEditCommand({ type: 'objects', ids: [w.id] }, [
            { key: 'wire.number', value: 'K7' },
            { key: 'wire.crossSection', value: '1234' },
            { key: 'wire.routing', value: 'manual' },
          ]),
        ),
      ),
    );
    expect(wireOf(editor.getState(), w.id).attributes).toMatchObject({
      number: 'K7',
      numberSource: 'manual',
      crossSection: 1234,
    });
    expectInvalid(
      editor,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [w.id] }, [
          { key: 'wire.crossSection', value: '0' },
        ]),
      ),
      'invalidCrossSection',
    );
    expectInvalid(
      editor,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [w.id] }, [
          { key: 'wire.color', value: 'GNGN' },
        ]),
      ),
      'invalidColor',
    );
    expect(
      createPropertyEditCommand({ type: 'objects', ids: [w.id] }, [
        { key: 'wire.numberSource', value: 'auto' },
      ]).ok,
    ).toBe(false);
    must(
      editor.execute(
        must(
          createPropertyEditCommand({ type: 'objects', ids: [w.id] }, [
            { key: 'wire.routing', value: 'auto' },
          ]),
        ),
      ),
    );
    expect(wireOf(editor.getState(), w.id).routing).toBe('auto');

    const { cL1, x1a, jTee } = goldenObjects(editor.getState());
    const n = def(editor.getState().findPotentialByName('N'));
    must(
      editor.execute(
        must(
          createPropertyEditCommand({ type: 'objects', ids: [cL1.id] }, [
            { key: 'connector.potentialId', value: n.id },
            { key: 'connector.direction', value: 'up' },
          ]),
        ),
      ),
    );
    expect(editor.getState().pageObjects.get(cL1.id)).toMatchObject({
      potentialId: n.id,
      direction: 'up',
    });
    expectAnchored(editor.getState());
    expectInvalid(
      editor,
      must(
        createPropertyEditCommand({ type: 'objects', ids: [x1a.id] }, [
          { key: 'connector.name', value: '' },
        ]),
      ),
      'invalidName',
    );
    must(
      editor.execute(
        must(
          createPropertyEditCommand({ type: 'objects', ids: [jTee.id] }, [
            { key: 'junction.style', value: 'dot' },
            { key: 'geometry.position.x', value: 4400 },
          ]),
        ),
      ),
    );
    expectAnchored(editor.getState());
    for (const x of wires(editor.getState())) {
      if (x.from.type === 'junction' && x.from.objectId === jTee.id) {
        expect(pointsOf(editor.getState(), x.id)[0]).toEqual({ x: 4400, y: 3600 });
      }
    }
  });
});

describe('adjustRoute mit Raster (Contract-Ergänzung)', () => {
  it('nutzt das übergebene Raster für den Stummel statt der Schätzung', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
      { x: 1000, y: 3000 },
    ];
    const withGrid = adjustRoute(
      pts,
      { point: { x: 0, y: 500 }, direction: 'left' },
      { point: { x: 1000, y: 3000 }, direction: null },
      250,
    );
    const estimated = adjustRoute(
      pts,
      { point: { x: 0, y: 500 }, direction: 'left' },
      { point: { x: 1000, y: 3000 }, direction: null },
    );
    expect(withGrid[1]).toEqual({ x: -250, y: 500 });
    expect(estimated[1]).toEqual({ x: -500, y: 500 });
  });
});
