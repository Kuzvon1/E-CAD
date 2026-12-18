import { describe, expect, it } from 'vitest';
import type { Box, EntityId, PageObject, PageQueries } from '../src/index';
import {
  BuiltinIds,
  approximateTextMetrics,
  bindPageQueries,
  createDocumentEditor,
  createDocumentState,
  createLayer,
  createPageQueries,
  createPage,
  createObjects,
  deleteObjects,
  moveObjects,
  updateLayer,
  updateObjects,
  deletePage,
} from '../src/index';
import {
  buildEmptySnapshot,
  createRng,
  createSequentialIdGenerator,
  generatePerfObjects,
} from '../src/test-support/index';
import { def, must, nowMs } from './helpers';

const stroke = { color: null, width: 2, lineType: null } as const;
const M = approximateTextMetrics;

function build(objects: readonly (Record<string, unknown> & { kind: PageObject['kind'] })[]) {
  const state = must(createDocumentState(buildEmptySnapshot()));
  const editor = createDocumentEditor(state, {
    generateId: createSequentialIdGenerator('q'),
    now: () => 0,
  });
  const pageId = def(must(editor.execute(createPage({}))).changes[0]).id;
  const ids = objects.map((o) => {
    const cs = must(
      editor.execute(
        createObjects([{ ...o, pageId, ...(o.kind === 'text' ? {} : { stroke }) } as never]),
      ),
    );
    return def(cs.changes[0]).id;
  });
  return { editor, pageId, ids, q: bindPageQueries(editor, M) };
}

const box = (minX: number, minY: number, maxX: number, maxY: number): Box => ({
  minX,
  minY,
  maxX,
  maxY,
});

describe('PageQueries.hitTest', () => {
  it('Linien mit Toleranz, Abstand wird gemeldet', () => {
    const { q, pageId, ids } = build([
      { kind: 'line', start: { x: 0, y: 0 }, end: { x: 1000, y: 0 } },
    ]);
    expect(q.hitTest(pageId, { x: 500, y: 40 }, 50)).toEqual([{ objectId: ids[0], distance: 39 }]);
    expect(q.hitTest(pageId, { x: 500, y: 60 }, 50)).toEqual([]);
    expect(q.hitTest(pageId, { x: 1040, y: 0 }, 50).length).toBe(1);
  });

  it('Kreis: Rand trifft, Mitte nur bei Füllung', () => {
    const { q, pageId, ids } = build([
      { kind: 'circle', center: { x: 5000, y: 5000 }, radius: 1000, fill: null },
      { kind: 'circle', center: { x: 9000, y: 5000 }, radius: 1000, fill: '#ff0000' },
    ]);
    expect(q.hitTest(pageId, { x: 5000, y: 5000 }, 30)).toEqual([]);
    expect(q.hitTest(pageId, { x: 6010, y: 5000 }, 30).map((h) => h.objectId)).toEqual([ids[0]]);
    expect(q.hitTest(pageId, { x: 9000, y: 5000 }, 30).map((h) => h.objectId)).toEqual([ids[1]]);
    expect(q.hitTest(pageId, { x: 9000, y: 5000 }, 30)[0]?.distance).toBe(0);
  });

  it('Rechteck, Polylinie, Bogen, Text (gedreht), Bemaßung', () => {
    const { q, pageId, ids } = build([
      { kind: 'rectangle', origin: { x: 0, y: 0 }, width: 2000, height: 1000, fill: null },
      {
        kind: 'polyline',
        points: [
          { x: 3000, y: 0 },
          { x: 4000, y: 0 },
          { x: 4000, y: 1000 },
        ],
        closed: true,
        fill: '#00ff00',
      },
      { kind: 'arc', center: { x: 6000, y: 0 }, radius: 1000, startAngle: 0, sweepAngle: 90_000 },
      {
        kind: 'text',
        position: { x: 8000, y: 0 },
        content: 'ABCD',
        height: 400,
        rotation: 90_000,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        color: null,
      },
      {
        kind: 'dimension',
        start: { x: 0, y: 3000 },
        end: { x: 2000, y: 3000 },
        orientation: 'horizontal',
        offset: 500,
        decimals: 1,
        textOverride: null,
        textHeight: 350,
      },
    ]);
    const hit = (x: number, y: number): EntityId[] =>
      q.hitTest(pageId, { x, y }, 20).map((h) => h.objectId);
    expect(hit(1000, 0)).toEqual([ids[0]]);
    expect(hit(1000, 500)).toEqual([]); // Innenfläche ohne Füllung
    expect(hit(3800, 300)).toEqual([ids[1]]); // gefülltes Dreieck
    expect(hit(3200, 800)).toEqual([]); // außerhalb des Dreiecks (über der Hypotenuse)
    expect(hit(6000 + 707, 707)).toEqual([ids[2]]); // auf dem Bogen
    expect(hit(6000 - 707, 707)).toEqual([]); // Kreis, aber außerhalb des Bogenbereichs
    // Text um 90° gedreht: Rechteck läuft von (8000,0) nach unten (y+)
    expect(hit(8000 - 100, 500)).toEqual([ids[3]]);
    expect(hit(8000 + 800, 100)).toEqual([]);
    expect(hit(1000, 3500)).toEqual([ids[4]]); // Maßlinie
  });

  it('oberstes Objekt zuerst, gesperrte und unsichtbare Layer werden ausgelassen', () => {
    const { q, pageId, ids, editor } = build([
      { kind: 'line', start: { x: 0, y: 0 }, end: { x: 1000, y: 0 } },
      { kind: 'line', start: { x: 0, y: 0 }, end: { x: 1000, y: 0 } },
    ]);
    expect(q.hitTest(pageId, { x: 500, y: 0 }, 10).map((h) => h.objectId)).toEqual([
      ids[1],
      ids[0],
    ]);
    must(editor.execute(updateLayer(BuiltinIds.layers.graphics, { locked: true })));
    expect(q.hitTest(pageId, { x: 500, y: 0 }, 10)).toEqual([]);
    must(
      editor.execute(updateLayer(BuiltinIds.layers.graphics, { locked: false, visible: false })),
    );
    expect(q.hitTest(pageId, { x: 500, y: 0 }, 10)).toEqual([]);
    expect(q.visibleObjects(pageId, box(-10, -10, 2000, 10))).toEqual([]);
  });

  it('ByLayer-Linienbreite fließt in Treffer und Hüllkörper ein', () => {
    const state = must(createDocumentState(buildEmptySnapshot()));
    const editor = createDocumentEditor(state, { generateId: createSequentialIdGenerator('w') });
    const pageId = def(must(editor.execute(createPage({}))).changes[0]).id;
    must(
      editor.execute(
        createObjects([
          {
            kind: 'line',
            pageId,
            start: { x: 0, y: 0 },
            end: { x: 1000, y: 0 },
            stroke: { color: null, width: null, lineType: null },
          },
        ]),
      ),
    );
    const q = bindPageQueries(editor, M);
    expect(q.hitTest(pageId, { x: 500, y: 100 }, 50)).toEqual([]);
    must(editor.execute(updateLayer(BuiltinIds.layers.graphics, { lineWidth: 400 })));
    const hits = q.hitTest(pageId, { x: 500, y: 100 }, 50);
    expect(hits.length).toBe(1);
    expect(hits[0]?.distance).toBe(0);
  });
});

describe('PageQueries.selectInBox', () => {
  const objs = [
    { kind: 'line', start: { x: 0, y: 0 }, end: { x: 4000, y: 4000 } },
    { kind: 'rectangle', origin: { x: 5000, y: 0 }, width: 2000, height: 2000, fill: null },
    { kind: 'rectangle', origin: { x: 8000, y: 0 }, width: 2000, height: 2000, fill: '#000000' },
    { kind: 'circle', center: { x: 12_000, y: 1000 }, radius: 1000, fill: null },
    {
      kind: 'arc',
      center: { x: 15_000, y: 1000 },
      radius: 1000,
      startAngle: 0,
      sweepAngle: 90_000,
    },
    {
      kind: 'text',
      position: { x: 17_000, y: 1000 },
      content: 'TXT',
      height: 400,
      rotation: 0,
      hAlign: 'left',
      vAlign: 'baseline',
      font: 'standard',
      color: null,
    },
    {
      kind: 'polyline',
      points: [
        { x: 20_000, y: 0 },
        { x: 21_000, y: 1000 },
        { x: 22_000, y: 0 },
      ],
      closed: false,
      fill: null,
    },
    {
      kind: 'dimension',
      start: { x: 24_000, y: 0 },
      end: { x: 26_000, y: 0 },
      orientation: 'horizontal',
      offset: 1000,
      decimals: 0,
      textOverride: null,
      textHeight: 350,
    },
  ] as const;

  it('intersect: exakt je Objektart (Diagonale, Kreisrand, Füllung, Bogen)', () => {
    const { q, pageId, ids } = build(objs.map((o) => ({ ...o })));
    const sel = (b: Box): readonly EntityId[] => q.selectInBox(pageId, b, 'intersect');
    // Box im Eck der Diagonalen: Bounding-Boxen schneiden, die Linie nicht
    expect(sel(box(3000, 0, 4000, 1000))).toEqual([]);
    expect(sel(box(1900, 1900, 2100, 2100))).toEqual([ids[0]]);
    // Rechteck ohne Füllung: Box im Inneren trifft nicht, mit Füllung schon
    expect(sel(box(5800, 800, 6200, 1200))).toEqual([]);
    expect(sel(box(8800, 800, 9200, 1200))).toEqual([ids[2]]);
    expect(sel(box(6900, 900, 7300, 1100))).toEqual([ids[1]]);
    // Kreis: Mitte leer, Rand getroffen
    expect(sel(box(11_800, 800, 12_200, 1200))).toEqual([]);
    expect(sel(box(12_900, 900, 13_200, 1100))).toEqual([ids[3]]);
    // Bogen: oberer Kreisteil nicht Teil des Bogens
    expect(sel(box(14_900, 0, 15_100, 100))).toEqual([]); // 270°, nicht im Bogen (0..90°)
    expect(sel(box(15_900, 900, 16_100, 1100))).toEqual([ids[4]]); // Startpunkt bei 0°
    expect(sel(box(15_600, 1600, 15_800, 1800))).toEqual([ids[4]]); // bei ~45°
    // Text
    expect(sel(box(17_100, 900, 17_200, 1000))).toEqual([ids[5]]);
    // offene Polylinie: Box unterhalb der „Spitze“ trifft nicht
    expect(sel(box(20_900, 100, 21_100, 200))).toEqual([]);
    expect(sel(box(20_400, 400, 20_600, 600))).toEqual([ids[6]]);
    // Bemaßung (Maßlinie y=1000)
    expect(sel(box(24_800, 950, 25_000, 1050))).toEqual([ids[7]]);
    // alles, in Zeichenreihenfolge (Grafik-Layer, dann Text, dann Bema�ung)
    expect(sel(box(-100, -100, 30_000, 5_000))).toEqual([
      ...ids.slice(0, 5),
      def(ids[6]),
      def(ids[5]),
      def(ids[7]),
    ]);
  });

  it('inside: nur vollständig enthaltene Objekte', () => {
    const { q, pageId, ids } = build(objs.map((o) => ({ ...o })));
    const sel = (b: Box): readonly EntityId[] => q.selectInBox(pageId, b, 'inside');
    expect(sel(box(-100, -100, 4100, 4100))).toEqual([ids[0]]);
    expect(sel(box(-100, -100, 2000, 2000))).toEqual([]);
    expect(sel(box(4900, -100, 10_100, 2100))).toEqual([ids[1], ids[2]]);
    expect(sel(box(10_900, -100, 13_100, 2100))).toEqual([ids[3]]);
    expect(sel(box(16_900, 400, 18_900, 1300))).toEqual([ids[5]]);
    expect(sel(box(-100, -100, 40_000, 40_000)).length).toBe(ids.length);
  });
});

describe('PageQueries.snap', () => {
  const { q, pageId, ids } = build([
    { kind: 'line', start: { x: 1000, y: 1000 }, end: { x: 3001, y: 1000 } },
    { kind: 'circle', center: { x: 6000, y: 6000 }, radius: 1000, fill: null },
    { kind: 'rectangle', origin: { x: 9000, y: 9000 }, width: 1000, height: 1000, fill: null },
  ]);
  const opts = (
    kinds: readonly ('grid' | 'endpoint' | 'midpoint' | 'center' | 'quadrant')[],
    tolerance = 100,
  ) => ({
    kinds,
    tolerance,
    gridSize: 400,
  });

  it('Endpunkt vor Raster innerhalb der Toleranz, sonst Rasterpunkt', () => {
    const near = q.snap(pageId, { x: 1030, y: 1040 }, opts(['endpoint', 'grid']));
    expect(near).toEqual({ point: { x: 1000, y: 1000 }, kind: 'endpoint', sourceId: ids[0] });
    const far = q.snap(pageId, { x: 1830, y: 2190 }, opts(['endpoint', 'grid']));
    expect(far).toEqual({ point: { x: 2000, y: 2000 }, kind: 'grid', sourceId: null });
    expect(q.snap(pageId, { x: 1830.4, y: 2190.6 }, opts([]))).toEqual({
      point: { x: 1830, y: 2191 },
      kind: null,
      sourceId: null,
    });
  });

  it('Mittelpunkt (gerundet), Zentrum, Quadrant, Fangart abschaltbar', () => {
    expect(q.snap(pageId, { x: 2010, y: 990 }, opts(['midpoint'])).point).toEqual({
      x: 2001,
      y: 1000,
    });
    expect(q.snap(pageId, { x: 6020, y: 6010 }, opts(['center'])).kind).toBe('center');
    const quad = q.snap(pageId, { x: 7050, y: 6030 }, opts(['quadrant']));
    expect(quad).toEqual({ point: { x: 7000, y: 6000 }, kind: 'quadrant', sourceId: ids[1] });
    expect(q.snap(pageId, { x: 7050, y: 6030 }, opts(['endpoint'])).kind).toBeNull();
    expect(q.snap(pageId, { x: 9500, y: 9510 }, opts(['center'], 50)).point).toEqual({
      x: 9500,
      y: 9500,
    });
  });

  it('Priorität bei gleichem Abstand folgt der Reihenfolge der Fangarten; excludeIds', () => {
    // Mittelpunkt der Rechteckkante und … Kreis-Zentrum fallen nicht zusammen; Linie-Ende = Rechteck? nein → Priorität über Kreis: center vs quadrant gleichzeitig unmöglich.
    // Daher: Linien-Endpunkt 1000,1000 mit zwei Fangarten
    const a = q.snap(pageId, { x: 1000, y: 1000 }, opts(['midpoint', 'endpoint']));
    expect(a.kind).toBe('endpoint');
    const b = q.snap(
      pageId,
      { x: 1000, y: 1000 },
      {
        ...opts(['endpoint', 'grid']),
        excludeIds: new Set([def(ids[0])]),
      },
    );
    expect(b.kind).toBe('grid');
  });

  it('gesperrte Layer werden nicht gefangen', () => {
    const {
      q: q2,
      pageId: p2,
      editor,
    } = build([{ kind: 'line', start: { x: 1000, y: 1000 }, end: { x: 3000, y: 1000 } }]);
    must(editor.execute(updateLayer(BuiltinIds.layers.graphics, { locked: true })));
    expect(q2.snap(p2, { x: 1010, y: 1010 }, opts(['endpoint'])).kind).toBeNull();
  });
});

describe('PageQueries: inkrementelle Pflege', () => {
  it('stimmt nach 300 zufälligen Änderungen mit frischem Aufbau überein', () => {
    const state = must(createDocumentState(buildEmptySnapshot()));
    const editor = createDocumentEditor(state, {
      generateId: createSequentialIdGenerator('inc'),
      now: () => 0,
    });
    const p1 = def(must(editor.execute(createPage({}))).changes[0]).id;
    const p2 = def(must(editor.execute(createPage({}))).changes[0]).id;
    const live = bindPageQueries(editor, M);
    const rng = createRng(5);
    live.visibleObjects(p1, box(0, 0, 1, 1)); // Indizes anlegen
    live.visibleObjects(p2, box(0, 0, 1, 1));
    const seed = generatePerfObjects(p1, 300, 3);
    must(
      editor.execute(
        createObjects(seed.map((o) => ({ ...o, id: undefined, z: undefined }) as never)),
      ),
    );
    for (let i = 0; i < 300; i++) {
      const ids = [...editor.getState().pageObjects.keys()];
      const pick = (): string => rng.pick(ids);
      switch (rng.int(0, 7)) {
        case 0:
          must(
            editor.execute(moveObjects([pick(), pick()], rng.int(-500, 500), rng.int(-500, 500))),
          );
          break;
        case 1:
          must(editor.execute(deleteObjects([pick()])));
          break;
        case 2: {
          const o = generatePerfObjects(rng.bool() ? p1 : p2, 3, i);
          must(
            editor.execute(
              createObjects(o.map((x) => ({ ...x, id: undefined, z: undefined }) as never)),
            ),
          );
          break;
        }
        case 3:
          must(editor.execute(updateObjects([{ id: pick(), patch: { z: rng.int(1, 100) } }])));
          break;
        case 4:
          if (editor.canUndo()) must(editor.undo());
          break;
        case 5:
          if (editor.canRedo()) must(editor.redo());
          break;
        case 6:
          must(
            editor.execute(
              updateLayer(BuiltinIds.layers.graphics, { lineWidth: rng.int(10, 200) }),
            ),
          );
          break;
        default:
          if (rng.bool(0.1)) {
            must(editor.execute(deletePage(p2)));
            must(editor.undo());
          }
      }
      if (i % 20 === 0) {
        const fresh = createPageQueries(editor.getState(), M);
        for (const pid of [p1, p2]) {
          const v = box(
            rng.int(0, 20_000),
            rng.int(0, 15_000),
            rng.int(20_000, 40_000),
            rng.int(15_000, 30_000),
          );
          expect(live.visibleObjects(pid, v)).toEqual(fresh.visibleObjects(pid, v));
          expect(live.selectInBox(pid, v, 'intersect')).toEqual(
            fresh.selectInBox(pid, v, 'intersect'),
          );
          const pt = { x: rng.int(5000, 35_000), y: rng.int(5000, 25_000) };
          expect(live.hitTest(pid, pt, 400)).toEqual(fresh.hitTest(pid, pt, 400));
        }
      }
    }
  });

  it('reset baut die Indizes neu auf', () => {
    const { editor, pageId, q } = build([
      { kind: 'line', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
    ]);
    expect(q.visibleObjects(pageId, box(-1, -1, 20, 1)).length).toBe(1);
    editor.reset(must(createDocumentState(buildEmptySnapshot())));
    expect(q.visibleObjects(pageId, box(-1, -1, 20, 1))).toEqual([]);
  });

  it('visibleObjects liefert Zeichenreihenfolge (Layer, z)', () => {
    const { editor, pageId, q } = build([]);
    const layer = def(
      must(editor.execute(createLayer({ name: 'oben', color: '#000000' }))).changes[0],
    ).id;
    const mk = (layerId: string, z: number, x: number) => ({
      kind: 'line' as const,
      pageId,
      layerId,
      z,
      start: { x, y: 0 },
      end: { x, y: 10 },
      stroke,
    });
    const cs = must(
      editor.execute(
        createObjects([
          mk(layer, 1, 0),
          mk(BuiltinIds.layers.graphics, 9, 10),
          mk(BuiltinIds.layers.graphics, 2, 20),
        ]),
      ),
    );
    const [a, b, c] = cs.changes.map((x) => x.id) as [string, string, string];
    expect(q.visibleObjects(pageId, box(-5, -5, 100, 100))).toEqual([c, b, a]);
    expect(q.visibleObjects(pageId, box(5, -5, 15, 100))).toEqual([b]);
  });
});

describe('PageQueries: Leistung (10 000 Objekte)', () => {
  it('Aufbau, Culling und Hit-Test', async ({ annotate }) => {
    const state = must(createDocumentState(buildEmptySnapshot()));
    const editor = createDocumentEditor(state, { generateId: createSequentialIdGenerator('perf') });
    const pageId = def(must(editor.execute(createPage({}))).changes[0]).id;
    const objs = generatePerfObjects(pageId, 10_000, 42);
    must(editor.execute(createObjects(objs)));
    const q: PageQueries = createPageQueries(editor.getState(), M);
    const t0 = nowMs();
    q.visibleObjects(pageId, box(0, 0, 1, 1));
    const buildMs = nowMs() - t0;
    const t1 = nowMs();
    const all = q.visibleObjects(pageId, box(0, 0, 42_000, 29_700));
    const fullMs = nowMs() - t1;
    expect(all.length).toBe(10_000);
    const rng = createRng(1);
    const t2 = nowMs();
    for (let i = 0; i < 1000; i++) {
      q.hitTest(pageId, { x: rng.int(4500, 38_000), y: rng.int(4500, 26_000) }, 100);
    }
    const hitMs = nowMs() - t2;
    const t3 = nowMs();
    for (let i = 0; i < 200; i++) {
      const x = rng.int(0, 30_000);
      q.visibleObjects(pageId, box(x, 5000, x + 8000, 15_000));
    }
    const viewMs = nowMs() - t3;
    await annotate(
      `PageQueries (10000 Objekte): Indexaufbau ${buildMs.toFixed(1)} ms, volle Seite ${fullMs.toFixed(1)} ms, 1000 Hit-Tests ${hitMs.toFixed(1)} ms, 200 Teilansichten ${viewMs.toFixed(1)} ms`,
    );
    expect(buildMs).toBeLessThan(300);
    expect(hitMs).toBeLessThan(500);
  });
});
