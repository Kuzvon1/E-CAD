import { describe, expect, it } from 'vitest';
import type {
  DocumentEditor,
  EntityId,
  NewPageObject,
  PageObject,
  Point,
  SymbolInstanceObject,
} from '../src/index';
import {
  BuiltinIds,
  computeDimensionGeometry,
  copyToClipboard,
  createDocumentEditor,
  createLayer,
  createObjects,
  duplicateObjects,
  layoutSymbolInstance,
  pasteObjects,
  transformObjects,
  updateLayer,
} from '../src/index';
import { createSequentialIdGenerator, testSymbols } from '../src/test-support/index';
import { canon, def, must } from './helpers';
import {
  UNKNOWN_ID,
  deviceByCode,
  emptyEditor,
  expectInvalid,
  goldenEditor,
  roundtrip,
  symbolInstances,
} from './m2helpers';

const stroke = { color: null, width: null, lineType: null } as const;
const metrics = { measureLine: (t: string, h: number) => t.length * h * 0.6, lineSpacing: 1.2 };

function sampleObjects(pageId: EntityId, symbolId: EntityId, deviceId: EntityId): NewPageObject[] {
  const dim = (
    orientation: 'aligned' | 'horizontal' | 'vertical',
    offset: number,
  ): NewPageObject => ({
    kind: 'dimension',
    pageId,
    start: { x: 1000, y: 1000 },
    end: { x: 4000, y: 1500 },
    orientation,
    offset,
    decimals: 1,
    textOverride: null,
    textHeight: 350,
    stroke,
  });
  return [
    { kind: 'line', pageId, start: { x: 1000, y: 2000 }, end: { x: 4000, y: 2500 }, stroke },
    {
      kind: 'polyline',
      pageId,
      points: [
        { x: 0, y: 0 },
        { x: 3000, y: 100 },
        { x: 2000, y: 2000 },
      ],
      closed: true,
      stroke,
      fill: '#ff0000',
    },
    {
      kind: 'rectangle',
      pageId,
      origin: { x: 1500, y: 1000 },
      width: 3000,
      height: 800,
      stroke,
      fill: null,
    },
    { kind: 'circle', pageId, center: { x: 5000, y: 3000 }, radius: 700, stroke, fill: null },
    {
      kind: 'arc',
      pageId,
      center: { x: 3000, y: 3000 },
      radius: 900,
      startAngle: 30_000,
      sweepAngle: 100_000,
      stroke,
    },
    {
      kind: 'arc',
      pageId,
      center: { x: 3200, y: 3000 },
      radius: 900,
      startAngle: 300_000,
      sweepAngle: -80_000,
      stroke,
    },
    {
      kind: 'text',
      pageId,
      position: { x: 2000, y: 2200 },
      content: 'ABC',
      height: 350,
      rotation: 30_000,
      hAlign: 'left',
      vAlign: 'baseline',
      font: 'standard',
      color: null,
    },
    {
      kind: 'text',
      pageId,
      position: { x: 2100, y: 2300 },
      content: 'XYZ',
      height: 350,
      rotation: 0,
      hAlign: 'center',
      vAlign: 'top',
      font: 'standard',
      color: null,
    },
    dim('aligned', 600),
    dim('horizontal', 700),
    dim('vertical', -800),
    {
      kind: 'symbol',
      pageId,
      symbolId,
      deviceId,
      role: 'secondary',
      position: { x: 3000, y: 1000 },
      rotation: 90_000,
      mirrored: false,
      connectionNames: {},
      textPlacements: { designation: { offset: { x: 200, y: -100 }, visible: true } },
    },
  ];
}

function setupObjects() {
  const editor = goldenEditor('tr');
  const s = editor.getState();
  const page = def([...s.pages.values()][0]);
  const sym = def(
    [...s.projectSymbols.values()].find((p) => p.definition.key === testSymbols.contactNO.key),
  );
  const q1 = deviceByCode(s, 'Q1');
  const known = new Set(s.pageObjects.keys());
  must(editor.execute(createObjects(sampleObjects(page.id, sym.id, q1.id))));
  const ids = [...editor.getState().pageObjects.keys()].filter((id) => !known.has(id));
  return { editor, ids, page, sym };
}

describe('transformObjects', () => {
  it('Drehen 4 x 90° und Spiegeln 2 x ergibt bytegleich den Ausgangszustand (alle Objektarten)', () => {
    const { editor, ids } = setupObjects();
    expect(new Set(ids.map((i) => editor.getState().pageObjects.get(i)?.kind)).size).toBe(8);
    const start = canon(editor.getState());
    const pivot = { x: 2500, y: 1700 };
    const rot = (n: 1 | 2 | 3) =>
      transformObjects({ objectIds: ids, pivot, operation: { type: 'rotate', quarterTurns: n } });
    for (let i = 0; i < 4; i++) must(editor.execute(rot(1)));
    expect(canon(editor.getState())).toBe(start);
    must(editor.execute(rot(2)));
    must(editor.execute(rot(2)));
    expect(canon(editor.getState())).toBe(start);
    must(editor.execute(rot(3)));
    must(editor.execute(rot(1)));
    expect(canon(editor.getState())).toBe(start);
    for (const axis of ['vertical', 'horizontal'] as const) {
      const op = transformObjects({ objectIds: ids, pivot, operation: { type: 'mirror', axis } });
      must(editor.execute(op));
      expect(canon(editor.getState())).not.toBe(start);
      must(editor.execute(op));
      expect(canon(editor.getState())).toBe(start);
    }
    roundtrip(editor, rot(1));
    roundtrip(
      editor,
      transformObjects({ objectIds: ids, pivot, operation: { type: 'mirror', axis: 'vertical' } }),
    );
  });

  it('Spiegeln einer gedrehten Instanz: erwartete (rotation, mirrored)-Tabelle und Geometrie', () => {
    const { editor, page, sym } = setupObjects();
    const q1 = deviceByCode(editor.getState(), 'Q1');
    const rows: readonly [
      0 | 90_000 | 180_000 | 270_000,
      boolean,
      'vertical' | 'horizontal',
      number,
      boolean,
    ][] = [
      [0, false, 'vertical', 0, true],
      [90_000, false, 'vertical', 270_000, true],
      [180_000, false, 'vertical', 180_000, true],
      [270_000, false, 'vertical', 90_000, true],
      [90_000, true, 'vertical', 270_000, false],
      [0, false, 'horizontal', 180_000, true],
      [90_000, false, 'horizontal', 90_000, true],
      [180_000, false, 'horizontal', 0, true],
      [270_000, false, 'horizontal', 270_000, true],
      [270_000, true, 'horizontal', 270_000, false],
    ];
    for (const [rotation, mirrored, axis, exRot, exMir] of rows) {
      const known = new Set(editor.getState().pageObjects.keys());
      must(
        editor.execute(
          createObjects([
            {
              kind: 'symbol',
              pageId: page.id,
              symbolId: sym.id,
              deviceId: q1.id,
              role: 'secondary',
              position: { x: 3000, y: 3000 },
              rotation,
              mirrored,
              connectionNames: {},
              textPlacements: {},
            },
          ]),
        ),
      );
      const id = def([...editor.getState().pageObjects.keys()].find((k) => !known.has(k)));
      const old = editor.getState().pageObjects.get(id) as SymbolInstanceObject;
      const before = layoutSymbolInstance(old, sym, {}, metrics);
      must(
        editor.execute(
          transformObjects({
            objectIds: [id],
            pivot: { x: 2000, y: 1000 },
            operation: { type: 'mirror', axis },
          }),
        ),
      );
      const after = editor.getState().pageObjects.get(id) as SymbolInstanceObject;
      expect([after.rotation, after.mirrored]).toEqual([exRot, exMir]);
      const layout = layoutSymbolInstance(after, sym, {}, metrics);
      before.connections.forEach((c, i) => {
        const expected =
          axis === 'vertical'
            ? { x: 4000 - c.position.x, y: c.position.y }
            : { x: c.position.x, y: 2000 - c.position.y };
        expect(layout.connections[i]?.position).toEqual(expected);
      });
    }
  });

  it('Geometrie stimmt: Anschlüsse, Maßlinien, Bögen, Rechtecke und Kreise', () => {
    const { editor, ids } = setupObjects();
    const pivot = { x: 2500, y: 1700 };
    type Name = 'r1' | 'r2' | 'r3' | 'mv' | 'mh';
    const map = (op: Name, p: Point): Point => {
      const dx = p.x - pivot.x;
      const dy = p.y - pivot.y;
      switch (op) {
        case 'r1':
          return { x: pivot.x - dy, y: pivot.y + dx };
        case 'r2':
          return { x: pivot.x - dx, y: pivot.y - dy };
        case 'r3':
          return { x: pivot.x + dy, y: pivot.y - dx };
        case 'mv':
          return { x: pivot.x - dx, y: p.y };
        case 'mh':
          return { x: p.x, y: pivot.y - dy };
      }
    };
    const ops = [
      ['r1', { type: 'rotate', quarterTurns: 1 }],
      ['r2', { type: 'rotate', quarterTurns: 2 }],
      ['r3', { type: 'rotate', quarterTurns: 3 }],
      ['mv', { type: 'mirror', axis: 'vertical' }],
      ['mh', { type: 'mirror', axis: 'horizontal' }],
    ] as const;
    const arcPoints = (o: Extract<PageObject, { kind: 'arc' }>): Point[] => {
      const at = (a: number): Point => ({
        x: o.center.x + o.radius * Math.cos((a * Math.PI) / 180_000),
        y: o.center.y + o.radius * Math.sin((a * Math.PI) / 180_000),
      });
      return [at(o.startAngle), at(o.startAngle + o.sweepAngle)];
    };
    const norm = (ps: Point[]): string[] =>
      ps.map((p) => `${String(Math.round(p.x))},${String(Math.round(p.y))}`).sort();
    const corners = (r: Extract<PageObject, { kind: 'rectangle' }>): Point[] => [
      { x: r.origin.x, y: r.origin.y },
      { x: r.origin.x + r.width, y: r.origin.y + r.height },
      { x: r.origin.x + r.width, y: r.origin.y },
      { x: r.origin.x, y: r.origin.y + r.height },
    ];
    for (const [name, op] of ops) {
      const e = createDocumentEditor(editor.getState(), {
        generateId: createSequentialIdGenerator('geo'),
        now: () => 0,
      });
      const before = e.getState();
      must(e.execute(transformObjects({ objectIds: ids, pivot, operation: op })));
      for (const id of ids) {
        const a = def(before.pageObjects.get(id));
        const b = def(e.getState().pageObjects.get(id));
        if (a.kind === 'dimension' && b.kind === 'dimension') {
          const ga = computeDimensionGeometry(a).dimensionLine;
          const gb = computeDimensionGeometry(b).dimensionLine;
          expect(norm([gb.start, gb.end])).toEqual(norm([map(name, ga.start), map(name, ga.end)]));
        } else if (a.kind === 'arc' && b.kind === 'arc') {
          expect(norm(arcPoints(b))).toEqual(norm(arcPoints(a).map((p) => map(name, p))));
        } else if (a.kind === 'rectangle' && b.kind === 'rectangle') {
          expect(b.width > 0 && b.height > 0).toBe(true);
          expect(norm(corners(b))).toEqual(norm(corners(a).map((p) => map(name, p))));
        } else if (a.kind === 'symbol' && b.kind === 'symbol') {
          const sym = def(before.projectSymbols.get(a.symbolId));
          const la = layoutSymbolInstance(a, sym, {}, metrics);
          const lb = layoutSymbolInstance(b, sym, {}, metrics);
          la.connections.forEach((c, i) => {
            expect(lb.connections[i]?.position).toEqual(map(name, c.position));
          });
        } else if (a.kind === 'circle' && b.kind === 'circle') {
          expect(b.center).toEqual(map(name, a.center));
        } else if (a.kind === 'text' && b.kind === 'text') {
          expect(b.position).toEqual(map(name, a.position));
        }
      }
    }
  });

  it('Fehler: gesperrter Layer, unbekanntes Objekt; leere Auswahl ist erlaubt', () => {
    const { editor, ids } = setupObjects();
    const pivot = { x: 0, y: 0 };
    const rot = (objectIds: readonly EntityId[]) =>
      transformObjects({ objectIds, pivot, operation: { type: 'rotate', quarterTurns: 1 } });
    expectInvalid(editor, rot([...ids, UNKNOWN_ID]), 'unknownObject');
    must(editor.execute(updateLayer(BuiltinIds.layers.graphics, { locked: true })));
    expectInvalid(editor, rot(ids), 'layerLocked');
    expect(must(editor.execute(rot([]))).changes).toHaveLength(0);
  });
});

describe('Zwischenablage', () => {
  const PROJECT = 'project-a';

  function pageOf(editor: DocumentEditor, index: number) {
    const s = editor.getState();
    const page = def([...s.pages.values()].sort((a, b) => a.number - b.number)[index]);
    return { page, ids: [...s.getPageObjectIds(page.id)] };
  }

  it('Seite 1 kopieren, auf Seite 2 einfügen (renumber): neue IDs, Kennzeichen, relative Geometrie', () => {
    const editor = goldenEditor('cp');
    const p1 = pageOf(editor, 0);
    const p2 = pageOf(editor, 1);
    const state = editor.getState();
    const sel = p1.ids.filter((id) => {
      const o = def(state.pageObjects.get(id));
      return (
        o.kind === 'symbol' &&
        o.deviceId !== null &&
        state.devices.get(o.deviceId)?.productCode !== 'K2'
      );
    });
    const payload = copyToClipboard(state, sel, PROJECT);
    expect(payload.objects).toHaveLength(sel.length);
    expect(payload.devices.map((d) => d.productCode).sort()).toEqual(['K1', 'M1']);
    const position = { x: 20_000, y: 12_000 };
    const before = new Set(state.pageObjects.keys());
    const cs = roundtrip(
      editor,
      pasteObjects(payload, {
        targetPageId: p2.page.id,
        position,
        designation: 'renumber',
        projectId: PROJECT,
      }),
    );
    const created = cs.changes
      .filter((c) => c.kind === 'pageObject')
      .map((c) => c.after as SymbolInstanceObject);
    expect(created).toHaveLength(sel.length);
    for (const o of created) {
      expect(before.has(o.id)).toBe(false);
      expect(o.pageId).toBe(p2.page.id);
    }
    const newCodes = cs.changes
      .filter((c) => c.kind === 'device')
      .map((c) => (c.after as { productCode: string }).productCode)
      .sort();
    expect(newCodes).toEqual(['K3', 'M2']);
    const srcs = payload.objects as SymbolInstanceObject[];
    srcs.forEach((s, i) => {
      const c = def(created[i]);
      expect(c.position).toEqual({
        x: s.position.x - payload.anchor.x + position.x,
        y: s.position.y - payload.anchor.y + position.y,
      });
      expect(c.rotation).toBe(s.rotation);
    });
    expect(created.some((o) => o.role === 'main')).toBe(true);
  });

  it('keep im selben Projekt: gleiche Betriebsmittel, main wird secondary; duplicateObjects', () => {
    const editor = goldenEditor('keep');
    const p2 = pageOf(editor, 1);
    const state = editor.getState();
    const coil = def(
      symbolInstances(state).find(
        (o) =>
          o.role === 'main' &&
          o.deviceId !== null &&
          state.devices.get(o.deviceId)?.productCode === 'K1',
      ),
    );
    const devicesBefore = state.devices.size;
    const payload = copyToClipboard(state, [coil.id], PROJECT);
    const cs = roundtrip(
      editor,
      pasteObjects(payload, {
        targetPageId: p2.page.id,
        position: { x: 8000, y: 8000 },
        designation: 'keep',
        projectId: PROJECT,
      }),
    );
    expect(editor.getState().devices.size).toBe(devicesBefore);
    const pasted = def(
      cs.changes.find((c) => c.kind === 'pageObject')?.after as SymbolInstanceObject | null,
    );
    expect(pasted.deviceId).toBe(coil.deviceId);
    expect(pasted.role).toBe('secondary');
    roundtrip(editor, duplicateObjects([coil.id], { x: 400, y: 400 }, { designation: 'keep' }));
    const cs2 = roundtrip(
      editor,
      duplicateObjects([coil.id], { x: 800, y: 0 }, { designation: 'renumber' }),
    );
    expect(cs2.changes.some((c) => c.kind === 'device')).toBe(true);
    const dup = def(cs2.changes.find((c) => c.kind === 'pageObject')?.after as PageObject | null);
    expect(dup.pageId).toBe(coil.pageId);
    expectInvalid(
      editor,
      duplicateObjects([UNKNOWN_ID], { x: 0, y: 0 }, { designation: 'keep' }),
      'unknownObject',
    );
  });

  it('Einfügen in ein leeres Projekt übernimmt Projektsymbole und Betriebsmittel', () => {
    const src = goldenEditor('src');
    const payload = copyToClipboard(src.getState(), pageOf(src, 0).ids, PROJECT);
    expect(payload.projectSymbols.length).toBeGreaterThan(0);
    const { editor, page } = emptyEditor('dst');
    for (const mode of ['keep', 'renumber'] as const) {
      const e = createDocumentEditor(editor.getState(), {
        generateId: createSequentialIdGenerator(`dst-${mode}`),
        now: () => 0,
      });
      const paste = pasteObjects(payload, {
        targetPageId: page.id,
        position: { x: 4000, y: 4000 },
        designation: mode,
        projectId: 'other',
      });
      roundtrip(e, paste);
      expect(e.getState().projectSymbols.size).toBe(payload.projectSymbols.length);
      expect(e.getState().devices.size).toBe(payload.devices.length);
      expect([...e.getState().devices.values()].map((d) => d.productCode).sort()).toEqual([
        'K1',
        'K2',
        'M1',
      ]);
      must(e.execute(paste));
      expect(e.getState().projectSymbols.size).toBe(payload.projectSymbols.length);
      // Review M4 N10 (M5 T5): `keep` ordnet bei gleichem Kennzeichen das vorhandene Betriebsmittel zu
      expect(e.getState().devices.size).toBe(
        mode === 'keep' ? payload.devices.length : payload.devices.length * 2,
      );
    }
  });

  it('Fehlende Layer werden durch mitgelieferte ersetzt; Fehlerfälle', () => {
    const src = goldenEditor('lay');
    must(src.execute(createLayer({ name: 'Eigen', color: '#123456' })));
    const custom = def([...src.getState().layers.values()].find((l) => l.name === 'Eigen'));
    must(
      src.execute(
        createObjects([
          {
            kind: 'line',
            pageId: def([...src.getState().pages.values()][0]).id,
            layerId: custom.id,
            start: { x: 0, y: 0 },
            end: { x: 100, y: 0 },
            stroke,
          },
        ]),
      ),
    );
    const line = def([...src.getState().pageObjects.values()].find((o) => o.layerId === custom.id));
    const payload = copyToClipboard(src.getState(), [line.id], PROJECT);
    const { editor, page } = emptyEditor('lay2');
    const opts = {
      targetPageId: page.id,
      position: { x: 0, y: 0 },
      designation: 'renumber' as const,
      projectId: 'x',
    };
    const cs = must(editor.execute(pasteObjects(payload, opts)));
    expect((cs.changes[0]?.after as PageObject).layerId).toBe(BuiltinIds.layers.graphics);
    expectInvalid(
      editor,
      pasteObjects(payload, { ...opts, targetPageId: UNKNOWN_ID }),
      'unknownPage',
    );
    expectInvalid(
      editor,
      pasteObjects({ ...payload, formatVersion: 99 }, opts),
      'invalidClipboard',
    );
    must(editor.execute(updateLayer(BuiltinIds.layers.graphics, { locked: true })));
    expectInvalid(editor, pasteObjects(payload, opts), 'layerLocked');
  });

  it('copyToClipboard ist rein und unabhängig von der Reihenfolge der IDs', () => {
    const editor = goldenEditor('det');
    const ids = [...editor.getState().pageObjects.keys()];
    const a = JSON.stringify(copyToClipboard(editor.getState(), ids, PROJECT));
    const b = JSON.stringify(copyToClipboard(editor.getState(), [...ids].reverse(), PROJECT));
    expect(a).toBe(b);
    expect(copyToClipboard(editor.getState(), [], PROJECT).objects).toHaveLength(0);
  });
});
