import { describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  PageObjectLimits,
  canonicalJson,
  createDocumentEditor,
  createDocumentState,
  createDxfImportCommand,
  planDxfImport,
  toDocumentSnapshot,
  validateDxfDrawing,
  type DocumentSnapshot,
  type DocumentState,
  type DxfDrawing,
  type DxfEntity,
  type DxfImportOptions,
  type DxfLayer,
  type PageObject,
} from '../../src/index';
import {
  buildNewProjectSnapshot,
  createRng,
  createSequentialIdGenerator,
  type Rng,
} from '../../src/test-support/index';
import { must } from '../helpers';

/** M9 T3-1: DXF-Import. */

const PageId = buildNewProjectSnapshot().pages[0]?.id ?? '';

const Plain = { layer: '0', color: null, lineWidth: null, lineType: null } as const;

const line = (x1: number, y1: number, x2: number, y2: number): DxfEntity => ({
  ...Plain,
  kind: 'line',
  x1,
  y1,
  x2,
  y2,
});

const dxfLayer = (name: string, extra: Partial<DxfLayer> = {}): DxfLayer => ({
  name,
  color: '#ff0000',
  lineWidth: 50,
  lineType: 'dashed',
  hidden: false,
  entityCount: 1,
  ...extra,
});

const drawing = (entities: readonly DxfEntity[], extra: Partial<DxfDrawing> = {}): DxfDrawing => ({
  version: 'AC1015',
  millimetersPerUnit: 1,
  layers: [dxfLayer('0')],
  entities,
  bounds: null,
  warnings: [],
  ...extra,
});

const options = (extra: Partial<DxfImportOptions> = {}): DxfImportOptions => ({
  pageId: PageId,
  millimetersPerUnit: 1,
  scaleDenominator: 1,
  position: { x: 1000, y: 2000 },
  layerNames: null,
  layerMode: { type: 'single', layerId: BuiltinIds.layers.graphics },
  ...extra,
});

const state = (patch: (s: DocumentSnapshot) => DocumentSnapshot = (s) => s): DocumentState =>
  must(createDocumentState(patch(buildNewProjectSnapshot())));

const normalized = (s: DocumentState): string => canonicalJson(toDocumentSnapshot(s, '', 0));

function run(d: DxfDrawing, o: DxfImportOptions = options(), from: DocumentState = state()) {
  const editor = createDocumentEditor(from, {
    generateId: createSequentialIdGenerator('dxf'),
  });
  const result = editor.execute(createDxfImportCommand(d, o));
  const after = editor.getState();
  const objects = after.getPageObjectIds(o.pageId).flatMap((id) => {
    const found = after.pageObjects.get(id);
    return found === undefined || from.pageObjects.has(id) ? [] : [found];
  });
  return { editor, result, objects, from };
}

const only = (d: DxfDrawing, o?: DxfImportOptions): PageObject => {
  const { result, objects } = run(d, o);
  must(result);
  expect(objects).toHaveLength(1);
  const [object] = objects;
  if (object === undefined) throw new Error('no object');
  return object;
};

describe('Geometrie', () => {
  it('Contract-Beispiel: A3 quer, Linie und Bogen mit gespiegeltem y', () => {
    // Zeichnung in mm, y nach oben, Blatthöhe 297: Linie (10; 277)–(110; 277), Bogen 270° + 90°.
    const d = drawing(
      [
        line(10, 277, 110, 277),
        { ...Plain, kind: 'arc', cx: 100, cy: 197, r: 20, startAngle: 270, sweep: 90 },
      ],
      { bounds: { minX: 10, minY: 177, maxX: 120, maxY: 277 } },
    );
    const { result, objects } = run(d, options({ position: { x: 1000, y: 2000 } }));
    must(result);
    expect(objects).toMatchObject([
      { kind: 'line', start: { x: 1000, y: 2000 }, end: { x: 11_000, y: 2000 } },
      {
        kind: 'arc',
        center: { x: 10_000, y: 10_000 },
        radius: 2000,
        startAngle: 0,
        sweepAngle: 90_000,
      },
    ]);
  });

  it('Maßstab 1:5, Zoll und Verschiebung', () => {
    // 10 Zoll = 254 mm, im Maßstab 1:5 = 50,8 mm.
    const d = drawing([line(0, 0, 10, 0), line(0, 0, 0, -5)]);
    const o = options({
      millimetersPerUnit: 25.4,
      scaleDenominator: 5,
      position: { x: 500, y: 700 },
    });
    const { result, objects } = run(d, o);
    must(result);
    expect(objects).toMatchObject([
      { start: { x: 500, y: 700 }, end: { x: 5580, y: 700 } },
      { start: { x: 500, y: 700 }, end: { x: 500, y: 3240 } },
    ]);
  });

  it('die Lage gilt für die ganze Zeichnung, auch wenn nur ein Layer übernommen wird', () => {
    const d = drawing([line(0, 100, 10, 100), { ...line(50, 40, 60, 40), layer: 'B' }], {
      bounds: { minX: 0, minY: 40, maxX: 60, maxY: 100 },
    });
    expect(only(d, options({ layerNames: ['B'] }))).toMatchObject({
      start: { x: 6000, y: 8000 },
    });
  });

  it('achsparalleles geschlossenes Viereck wird Rechteck, ein schiefes bleibt Linienzug', () => {
    const poly = (points: number[]): DxfEntity => ({
      ...Plain,
      kind: 'polyline',
      points,
      closed: true,
      filled: false,
      outlined: true,
    });
    const at = options({ position: { x: 0, y: 0 } });
    expect(only(drawing([poly([0, 0, 40, 0, 40, 30, 0, 30])]), at)).toMatchObject({
      kind: 'rectangle',
      origin: { x: 0, y: 0 },
      width: 4000,
      height: 3000,
    });
    // Auch senkrecht begonnen und mit wiederholtem Anfangspunkt.
    expect(only(drawing([poly([0, 0, 0, 30, 40, 30, 40, 0, 0, 0])]), at)).toMatchObject({
      kind: 'rectangle',
      width: 4000,
    });
    expect(only(drawing([poly([0, 0, 40, 0, 45, 30, 0, 30])]), at)).toMatchObject({
      kind: 'polyline',
      closed: true,
    });
  });

  it('Text: Höhe auf die Grenzen geklemmt, Drehung gespiegelt', () => {
    const text = (height: number): DxfEntity => ({
      ...Plain,
      kind: 'text',
      x: 0,
      y: 0,
      content: 'A\nB',
      height,
      rotation: 90,
      hAlign: 'center',
      vAlign: 'baseline',
    });
    expect(only(drawing([text(3.5)]))).toMatchObject({
      height: 350,
      rotation: 270_000,
      content: 'A\nB',
      hAlign: 'center',
      vAlign: 'baseline',
    });
    expect(only(drawing([text(0.01)]))).toMatchObject({ height: PageObjectLimits.minTextHeight });
    expect(only(drawing([text(5000)]))).toMatchObject({ height: PageObjectLimits.maxTextHeight });
  });

  it('nach dem Runden Verschwundenes wird gezählt, nicht angelegt', () => {
    const d = drawing([
      line(0, 0, 0.001, 0),
      { ...Plain, kind: 'circle', cx: 0, cy: 0, r: 0.001, filled: false, outlined: true },
      { ...Plain, kind: 'arc', cx: 0, cy: 0, r: 5, startAngle: 0, sweep: 0.0001 },
      line(0, 0, 10, 0),
    ]);
    expect(planDxfImport(state(), d, options())).toMatchObject({
      objectCount: 1,
      droppedCount: 3,
      problem: null,
    });
  });

  it('teilt lange Linienzüge ohne Lücke', () => {
    const max = PageObjectLimits.maxPolylinePoints;
    const points = Array.from({ length: max + 5 }, (_, i) => [i / 10, i % 2]).flat();
    const d = drawing([
      { ...Plain, kind: 'polyline', points, closed: true, filled: false, outlined: true },
    ]);
    const { result, objects } = run(d);
    must(result);
    const parts = objects.map((o) => (o.kind === 'polyline' ? o.points : []));
    expect(parts.map((p) => p.length)).toEqual([max, 7]);
    expect(parts[1]?.[0]).toEqual(parts[0]?.[max - 1]);
    // Der geschlossene Zug endet wieder am Anfang.
    expect(parts[1]?.[6]).toEqual(parts[0]?.[0]);
    expect(objects.every((o) => o.kind === 'polyline' && !o.closed)).toBe(true);
  });

  it('gefüllte Flächen liegen vor den Linien, sonst bleibt die Reihenfolge der Datei', () => {
    const filled: DxfEntity = {
      ...Plain,
      kind: 'circle',
      cx: 5,
      cy: 5,
      r: 2,
      filled: true,
      outlined: false,
    };
    const { result, objects } = run(drawing([line(0, 0, 10, 0), filled, line(0, 1, 10, 1)]));
    must(result);
    expect(objects.map((o) => o.kind)).toEqual(['circle', 'line', 'line']);
    expect(objects.map((o) => o.z)).toEqual([1, 2, 3]);
    expect(objects[0]).toMatchObject({ fill: '#ff0000', stroke: { width: 1 } });
    expect(objects[1]).toMatchObject({ start: { y: 2700 } });
  });
});

describe('Layer und Stil', () => {
  const styled: DxfEntity = {
    ...line(0, 0, 10, 0),
    layer: 'Maschine',
    color: '#00ff00',
    lineWidth: 35,
  };
  const d = drawing([styled, line(0, 5, 10, 5)], {
    layers: [dxfLayer('0'), dxfLayer('Maschine', { color: '#0000ff', lineType: 'dotted' })],
  });

  it('single: alles auf einem Layer, Eigenschaften bleiben am Objekt', () => {
    const { result, objects } = run(d);
    must(result);
    expect(objects.map((o) => o.layerId)).toEqual([
      BuiltinIds.layers.graphics,
      BuiltinIds.layers.graphics,
    ]);
    expect(objects).toMatchObject([
      { stroke: { color: '#00ff00', width: 35, lineType: 'dotted' } },
      { stroke: { color: '#ff0000', width: 50, lineType: 'dashed' } },
    ]);
  });

  it('byName: legt Layer an, Objekte sagen „vom Layer“', () => {
    const o = options({ layerMode: { type: 'byName' } });
    expect(planDxfImport(state(), d, o).newLayerNames).toEqual(['0', 'Maschine']);
    const { result, objects, editor } = run(d, o);
    must(result);
    const layers = editor.getState().layers;
    expect(objects.map((x) => layers.get(x.layerId)?.name).sort()).toEqual(['0', 'Maschine']);
    expect(objects.find((x) => x.kind === 'line' && x.start.y === 2500)).toMatchObject({
      stroke: { color: '#00ff00', width: 35, lineType: null },
    });
    expect(objects.find((x) => x.kind === 'line' && x.start.y === 2000)).toMatchObject({
      stroke: { color: null, width: null, lineType: null },
    });
  });

  it('byName: verwendet den eigenen Layer gleichen Namens, nie einen mitgelieferten', () => {
    const custom = {
      id: '00000000-0000-4000-9999-000000000001',
      name: 'maschine',
      builtinKey: null,
      color: '#123456',
      lineWidth: 25,
      lineType: 'solid' as const,
      visible: true,
      locked: false,
      printable: true,
      sortOrder: 99,
    };
    const from = state((s) => ({
      ...s,
      layers: [
        ...s.layers.map((l) => (l.builtinKey === 'graphics' ? { ...l, name: '0' } : l)),
        custom,
      ],
    }));
    const o = options({ layerMode: { type: 'byName' } });
    expect(planDxfImport(from, d, o).newLayerNames).toEqual(['0']);
    const { result, objects } = run(d, o, from);
    must(result);
    expect(objects.map((x) => x.layerId)).toContain(custom.id);
    expect(objects.map((x) => x.layerId)).not.toContain(BuiltinIds.layers.graphics);
  });

  it('ausgeblendete Layer nur, wenn ausdrücklich gewählt', () => {
    const hidden = drawing([styled], { layers: [dxfLayer('Maschine', { hidden: true })] });
    expect(planDxfImport(state(), hidden, options()).problem).toBe('nothingToImport');
    expect(planDxfImport(state(), hidden, options({ layerNames: ['Maschine'] })).objectCount).toBe(
      1,
    );
  });

  it('gesperrter Ziellayer lehnt ab und ändert nichts', () => {
    const from = state((s) => ({
      ...s,
      layers: s.layers.map((l) => (l.builtinKey === 'graphics' ? { ...l, locked: true } : l)),
    }));
    expect(planDxfImport(from, d, options()).problem).toBe('layerLocked');
    const { result, editor } = run(d, options(), from);
    expect(result).toMatchObject({ ok: false, error: { params: { reason: 'layerLocked' } } });
    expect(editor.canUndo()).toBe(false);
  });

  it.each([
    ['invalidOptions', { millimetersPerUnit: 0 }],
    ['invalidOptions', { scaleDenominator: Number.NaN }],
    ['invalidOptions', { position: { x: 0.5, y: 0 } }],
    ['pageMissing', { pageId: 'fehlt' }],
    ['layerMissing', { layerMode: { type: 'single' as const, layerId: 'fehlt' } }],
    ['outOfRange', { millimetersPerUnit: 1e9 }],
    ['nothingToImport', { layerNames: [] }],
  ])('Problem %s', (problem, extra) => {
    const o = options(extra);
    expect(planDxfImport(state(), d, o).problem).toBe(problem);
    const editor = createDocumentEditor(state(), {
      generateId: createSequentialIdGenerator('dxf'),
    });
    expect(editor.execute(createDxfImportCommand(d, o))).toMatchObject({
      ok: false,
      error: { params: { reason: problem } },
    });
  });

  it('Grenzen für Layer und Objekte je Seite', () => {
    const names = Array.from({ length: 250 }, (_, i) => `L${String(i)}`);
    const many = drawing(
      names.map((layer) => ({ ...line(0, 0, 1, 0), layer })),
      { layers: names.map((n) => dxfLayer(n)) },
    );
    expect(planDxfImport(state(), many, options({ layerMode: { type: 'byName' } })).problem).toBe(
      'tooManyLayers',
    );
    const full = drawing(
      Array.from({ length: PageObjectLimits.maxObjectsPerPage + 1 }, () => line(0, 0, 1, 0)),
    );
    expect(planDxfImport(state(), full, options()).problem).toBe('tooManyObjects');
  });

  it('meldet, ob die Zeichnung auf dem Blatt liegt', () => {
    const fits = (x2: number) =>
      planDxfImport(state(), drawing([line(0, 0, x2, 0)]), options()).fitsSheet;
    expect(fits(400)).toBe(true);
    expect(fits(420)).toBe(false);
  });
});

function randomEntity(rng: Rng, layers: readonly string[]): DxfEntity {
  const style = {
    layer: rng.pick(layers),
    color: rng.bool() ? null : '#00ff00',
    lineWidth: rng.bool() ? null : rng.int(0, 2000),
    lineType: rng.bool() ? null : ('dashed' as const),
  };
  const n = (): number => rng.int(-200, 200) / (rng.bool() ? 1 : 1000);
  const r = rng.int(0, 500) / 100;
  switch (rng.int(0, 4)) {
    case 0:
      return { ...style, kind: 'line', x1: n(), y1: n(), x2: n(), y2: n() };
    case 1:
      return {
        ...style,
        kind: 'polyline',
        points: Array.from({ length: 2 * rng.int(2, 6) }, n),
        closed: rng.bool(),
        filled: rng.bool(0.3),
        outlined: rng.bool(0.8),
      };
    case 2:
      return {
        ...style,
        kind: 'circle',
        cx: n(),
        cy: n(),
        r: r + 0.001,
        filled: rng.bool(0.3),
        outlined: rng.bool(0.8),
      };
    case 3:
      return {
        ...style,
        kind: 'arc',
        cx: n(),
        cy: n(),
        r: r + 0.001,
        startAngle: rng.int(-720, 720),
        sweep: rng.int(1, 359_999) / 1000,
      };
    default:
      return {
        ...style,
        kind: 'text',
        x: n(),
        y: n(),
        content: rng.pick(['', 'Text', 'zwei\nZeilen', '\t']),
        height: rng.int(0, 20),
        rotation: rng.int(-360, 360),
        hAlign: rng.pick(['left', 'center', 'right']),
        vAlign: rng.pick(['top', 'middle', 'baseline', 'bottom']),
      };
  }
}

describe('Vorschau = Ergebnis des Befehls', () => {
  it('300 Zufallszeichnungen: gleiche Zahlen, Layer, Ausdehnung; Undo bytegleich', () => {
    let imported = 0;
    for (let seed = 0; seed < 300; seed++) {
      const rng = createRng(seed);
      const names = ['0', 'A', 'B'];
      const d = drawing(
        Array.from({ length: rng.int(1, 12) }, () => randomEntity(rng, names)),
        { layers: names.map((name) => dxfLayer(name, { hidden: name === 'B' && rng.bool() })) },
      );
      must(validateDxfDrawing(d));
      const o = options({
        millimetersPerUnit: rng.pick([1, 25.4, 1000]),
        scaleDenominator: rng.pick([1, 5, 100]),
        position: { x: rng.int(-1000, 40_000), y: rng.int(-1000, 30_000) },
        layerNames: rng.bool() ? null : ['A', 'B'],
        layerMode: rng.bool()
          ? { type: 'byName' }
          : { type: 'single', layerId: BuiltinIds.layers.graphics },
      });
      const from = state();
      const plan = planDxfImport(from, d, o);
      const { result, objects, editor } = run(d, o, from);
      if (plan.problem !== null) {
        expect(result).toMatchObject({ ok: false, error: { params: { reason: plan.problem } } });
        expect(editor.getState()).toBe(from);
        continue;
      }
      imported++;
      must(result);
      const after = editor.getState();
      expect(objects).toHaveLength(plan.objectCount);
      expect(after.pageObjects.size - from.pageObjects.size).toBe(plan.objectCount);
      expect(objects.every((x) => x.kind !== 'wire' && x.kind !== 'symbol')).toBe(true);
      expect(
        [...after.layers.values()]
          .filter((l) => !from.layers.has(l.id))
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((l) => l.name),
      ).toEqual(plan.newLayerNames);
      // Der Endzustand ist auch als Schnappschuss gültig.
      must(createDocumentState(toDocumentSnapshot(after, '', 0)));
      must(editor.undo());
      expect(editor.canUndo()).toBe(false);
      expect(normalized(editor.getState())).toBe(normalized(from));
    }
    expect(imported).toBeGreaterThan(150);
  }, 60_000);
});

describe('validateDxfDrawing', () => {
  const good = drawing([line(0, 0, 1, 1)], {
    bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
    warnings: [{ code: 'entitySkipped', params: { type: '3DFACE', count: 1 } }],
  });

  it('nimmt eine gültige Zeichnung an', () => {
    expect(validateDxfDrawing(good)).toEqual({ ok: true, value: good });
  });

  const entity = (patch: object) => ({ ...good, entities: [{ ...good.entities[0], ...patch }] });

  it.each([
    ['kein Objekt', null],
    ['unbekanntes Feld', { ...good, extra: 1 }],
    ['Einheit 0', { ...good, millimetersPerUnit: 0 }],
    ['NaN', entity({ x1: Number.NaN })],
    ['zu groß', entity({ x2: 1e300 })],
    ['unbekannte Art', entity({ kind: 'spline' })],
    ['Feld am Element', entity({ extra: true })],
    ['Farbe', entity({ color: 'rot' })],
    ['Linienart', entity({ lineType: 'wavy' })],
    ['Punkte ungerade', entity({ kind: 'polyline' })],
    ['Ausdehnung verdreht', { ...good, bounds: { minX: 1, minY: 0, maxX: 0, maxY: 1 } }],
    ['Warnung', { ...good, warnings: [{ code: 'x', params: {} }] }],
    ['zu viele Layer', { ...good, layers: Array.from({ length: 1001 }, () => dxfLayer('a')) }],
    ['Elemente keine Liste', { ...good, entities: {} }],
  ])('%s: dxfUnreadable', (_name, payload) => {
    expect(validateDxfDrawing(payload)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', params: { reason: 'dxfUnreadable' } },
    });
  });
});

describe('Undo-Name', () => {
  it('der Import hat einen eigenen Namen für „Rückgängig“', () => {
    const drawing = {
      version: '',
      millimetersPerUnit: 1,
      layers: [],
      entities: [],
      bounds: null,
      warnings: [],
    };
    const options = {
      pageId: '',
      millimetersPerUnit: 1,
      scaleDenominator: 1,
      position: { x: 0, y: 0 },
      layerNames: null,
      layerMode: { type: 'byName' as const },
    };
    expect(createDxfImportCommand(drawing, options).labelKey).toBe('commands.importDxf');
  });
});

describe('Steuerzeichen und halbe Ersatzpaare (Review M9 N4)', () => {
  const text = (content: string, layer = '0'): DxfEntity => ({
    ...Plain,
    layer,
    kind: 'text',
    x: 0,
    y: 0,
    content,
    height: 2.5,
    rotation: 0,
    hAlign: 'left',
    vAlign: 'bottom',
  });
  it('werden aus Texten entfernt; Zeilenumbrüche und ganze Ersatzpaare bleiben', () => {
    const max = PageObjectLimits.maxTextLength;
    const d = drawing([
      text('a\u0000b\u0007\u007f\u0085\ud800c\udc00\ufffe\r\nd\te \u{1F600}'),
      text('\u0007\ud800'),
      text(`${'x'.repeat(max - 1)}\u{1F600}`),
    ]);
    expect(planDxfImport(state(), d, options()).droppedCount).toBe(1);
    expect(run(d).objects.map((o) => (o.kind === 'text' ? o.content : ''))).toEqual([
      'abc\nd e \u{1F600}',
      'x'.repeat(max - 1),
    ]);
  });

  it('Layernamen werden bereinigt, leere werden „0“, gleich gewordene verlieren nichts', () => {
    const names = ['A\u0007B', 'AB', '   ', '\ud800', '0', ''];
    const d = drawing(
      names.map((n) => text('t', n)),
      { layers: names.map((n) => dxfLayer(n)) },
    );
    const byName = options({ layerMode: { type: 'byName' } });
    const plan = planDxfImport(state(), d, byName);
    expect(plan.problem).toBeNull();
    expect(plan.newLayerNames).toEqual(['AB', '0']);
    const { editor, objects } = run(d, byName);
    const s = editor.getState();
    expect(objects.map((o) => s.layers.get(o.layerId)?.name)).toEqual([
      'AB',
      'AB',
      '0',
      '0',
      '0',
      '0',
    ]);
    expect(new Set(objects.map((o) => `${o.layerId}|${String(o.z)}`)).size).toBe(6);
    must(createDocumentState(toDocumentSnapshot(s, '', 0)));
  });
});
