import { describe, expect, it } from 'vitest';
import type {
  DisplayItem,
  DrawCommand,
  PageDisplayList,
  PageRenderer,
  ResolvedStroke,
} from '@ecad/core';
import { LineTypePatterns } from '@ecad/core';
import { buildGoldenDocument } from '@ecad/core/test-support';
import {
  applyCameraTransform,
  buildPageDisplayList,
  createPageRenderer,
  drawScene,
  gridStep,
} from '../src/index';
import { RecordingContext, pageIdBy, sceneContext, stateOf } from './helpers';

const solid: ResolvedStroke = { color: '#000000', width: 25, lineType: 'solid' };
const viewport = { width: 1000, height: 800, devicePixelRatio: 2 };
const camera = { center: { x: 5000, y: 4000 }, scale: 0.05 };
const visible = { minX: 0, minY: 0, maxX: 10_000, maxY: 8000 };

function lineItem(i: number, x: number, stroke = solid): DisplayItem {
  const c: DrawCommand = { op: 'line', x1: x, y1: i, x2: x + 100, y2: i + 100, stroke };
  return {
    source: { type: 'object', objectId: `o${String(i)}` },
    layerId: null,
    bounds: { minX: x, minY: i, maxX: x + 100, maxY: i + 100 },
    commands: [c],
  };
}
const listOf = (items: DisplayItem[]): PageDisplayList => ({
  pageId: 'p',
  sheetWidth: 42_000,
  sheetHeight: 29_700,
  items,
});
const params = { camera, viewport, visible, layers: new Map(), grid: null };

describe('Canvas-Backend', () => {
  it('Transformation: Seitenpunkt landet am richtigen Gerätepixel', () => {
    const ctx = new RecordingContext();
    applyCameraTransform(ctx, camera, viewport);
    const t = ctx.calls.at(-1)?.args as number[];
    const [a, , , d, e, f] = t as [number, number, number, number, number, number];
    expect(a).toBeCloseTo(0.1, 12);
    expect(d).toBeCloseTo(0.1, 12);
    // Kameramitte (5000,4000) → Mitte des Geräte-Viewports (1000, 800)
    expect(a * 5000 + e).toBeCloseTo(1000, 9);
    expect(d * 4000 + f).toBeCloseTo(800, 9);
  });

  it('Strichmuster aus LineTypePatterns (Vielfache der Linienbreite)', () => {
    const ctx = new RecordingContext();
    const s: ResolvedStroke = { color: '#112233', width: 40, lineType: 'dashDot' };
    drawScene(ctx, listOf([lineItem(0, 100, s)]), params);
    const dash = ctx.calls.filter((c) => c.name === 'setLineDash').at(-1)?.args[0];
    expect(dash).toEqual(LineTypePatterns.dashDot.map((p) => p * 40));
    const solidCtx = new RecordingContext();
    drawScene(solidCtx, listOf([lineItem(0, 100)]), params);
    expect(solidCtx.calls.filter((c) => c.name === 'setLineDash').at(-1)?.args[0]).toEqual([]);
  });

  it('Mindestbreite 1 Gerätepixel', () => {
    const ctx = new RecordingContext();
    drawScene(ctx, listOf([lineItem(0, 100, { ...solid, width: 1 })]), params);
    const call = ctx.calls.find((c) => c.name === 'stroke');
    expect(call?.args[1]).toBeCloseTo(1 / 0.1, 9); // 10 Seiteneinheiten = 1 Gerätepixel
  });

  it('Batching: 10 000 Linien gleichen Stils → ≤ 10 stroke()-Aufrufe', () => {
    const items = Array.from({ length: 10_000 }, (_, i) => lineItem(i % 7000, (i * 13) % 9000));
    const ctx = new RecordingContext();
    const res = drawScene(ctx, listOf(items), params);
    expect(ctx.count('stroke')).toBeLessThanOrEqual(10);
    expect(res.drawnItems).toBe(10_000);
  });

  it('Stilwechsel unterbricht den Stapel, Reihenfolge bleibt', () => {
    const red = { ...solid, color: '#ff0000' };
    const items = [lineItem(0, 0), lineItem(1, 0, red), lineItem(2, 0)];
    const ctx = new RecordingContext();
    drawScene(ctx, listOf(items), params);
    expect(ctx.calls.filter((c) => c.name === 'stroke').map((c) => c.args[0])).toEqual([
      '#000000',
      '#ff0000',
      '#000000',
    ]);
  });

  it('Culling: außerhalb liegende Items werden nicht gezeichnet', () => {
    const items = [lineItem(0, 100), lineItem(10, 50_000), lineItem(20, -9000)];
    const ctx = new RecordingContext();
    const res = drawScene(ctx, listOf(items), params);
    expect(res.drawnItems).toBe(1);
    expect(res.culledItems).toBe(2);
    expect(ctx.count('moveTo')).toBe(1);
  });

  it('LOD: Text unter 3 px Bildschirmhöhe als Balken, darüber als Text', () => {
    const text = (height: number): DisplayItem => ({
      source: { type: 'object', objectId: 't' },
      layerId: null,
      bounds: { minX: 0, minY: 0, maxX: 5000, maxY: 5000 },
      commands: [
        {
          op: 'text',
          x: 100,
          y: 400,
          text: 'Hallo',
          height,
          rotation: 0,
          hAlign: 'left',
          vAlign: 'baseline',
          font: 'standard',
          color: '#000000',
          scaleX: 1,
        },
      ],
    });
    const small = new RecordingContext();
    drawScene(small, listOf([text(50)]), params); // 50 × 0,05 = 2,5 px
    expect(small.count('fillText')).toBe(0);
    expect(small.count('fillRect')).toBe(1);
    const big = new RecordingContext();
    drawScene(big, listOf([text(350)]), params); // 17,5 px
    expect(big.count('fillText')).toBe(1);
    expect(big.count('fillRect')).toBe(0);
  });

  it('Raster: Abstand mindestens 8 px, sonst nächstgrößeres Vielfaches', () => {
    expect(gridStep(400, 0.05)).toBe(400); // 20 px
    expect(gridStep(400, 0.01)).toBe(800); // 4 px → ×2 = 8 px
    expect(gridStep(100, 0.01)).toBe(800);
    expect(gridStep(400, 0.0005) * 0.0005).toBeGreaterThanOrEqual(8);
  });

  it('Golden-Dokument zeichnet ohne Fehler und mit Text/Strichen', () => {
    const g = buildGoldenDocument();
    const list = buildPageDisplayList(pageIdBy(g, 'A3'), sceneContext(stateOf(g)));
    const ctx = new RecordingContext();
    const res = drawScene(ctx, list, {
      ...params,
      visible: { minX: 0, minY: 0, maxX: 42_000, maxY: 29_700 },
      camera: { ...camera, scale: 0.1 },
    });
    expect(res.textCalls).toBeGreaterThan(50);
    expect(ctx.count('arc')).toBeGreaterThan(5);
  });
});

describe('PageRenderer', () => {
  function setup() {
    const scene = {
      width: 0,
      height: 0,
      ctx: new RecordingContext(),
      getContext() {
        return this.ctx;
      },
    };
    const overlay = {
      width: 0,
      height: 0,
      ctx: new RecordingContext(),
      getContext() {
        return this.ctx;
      },
    };
    const frames: (() => void)[] = [];
    let t = 0;
    const caches: (typeof scene)[] = [];
    const renderer = createPageRenderer(scene, overlay, {
      requestFrame: (cb) => frames.push(cb),
      cancelFrame: () => undefined,
      now: () => (t += 1),
      createCanvas: () => {
        const canvas = { ...scene, ctx: new RecordingContext() };
        caches.push(canvas);
        return canvas;
      },
    });
    const flush = (): void => {
      const f = frames.splice(0);
      f.forEach((cb) => {
        cb();
      });
    };
    const cacheCalls = (name: string) => caches[0]?.ctx.calls.filter((c) => c.name === name) ?? [];
    const advance = (ms: number): void => {
      t += ms;
    };
    return { scene, overlay, renderer, frames, flush, caches, cacheCalls, advance };
  }

  it('höchstens ein Frame je Animationsframe, nur bei Änderung', () => {
    const { renderer, frames, flush, scene } = setup();
    renderer.setViewport({ width: 400, height: 300, devicePixelRatio: 2 });
    renderer.setDisplayList(listOf([lineItem(0, 100)]));
    renderer.setCamera({ center: { x: 500, y: 500 }, scale: 0.1 });
    expect(frames).toHaveLength(1);
    expect([scene.width, scene.height]).toEqual([800, 600]);
    flush();
    expect(frames).toHaveLength(0);
    expect(renderer.getStats().drawnItems).toBe(1);
  });

  it('Overlay-Änderung zeichnet die Szene nicht neu', () => {
    const { renderer, flush, scene, overlay } = setup();
    renderer.setViewport({ width: 400, height: 300, devicePixelRatio: 1 });
    renderer.setDisplayList(listOf([lineItem(0, 100)]));
    renderer.setCamera({ center: { x: 500, y: 500 }, scale: 0.1 });
    flush();
    const sceneStrokes = scene.ctx.count('stroke');
    const overlayStrokes = overlay.ctx.count('stroke');
    renderer.setOverlay({
      selectedIds: new Set(['o0']),
      hoverId: null,
      preview: [],
      selectionBox: null,
      snapMarker: { point: { x: 500, y: 500 }, kind: 'grid' },
    });
    flush();
    expect(scene.ctx.count('stroke')).toBe(sceneStrokes);
    expect(overlay.ctx.count('stroke')).toBeGreaterThan(overlayStrokes);
  });

  it('screenToPage/pageToScreen, zoomToFit, updateItems', () => {
    const { renderer, flush } = setup();
    renderer.setViewport({ width: 1000, height: 600, devicePixelRatio: 1 });
    renderer.setDisplayList(listOf([lineItem(0, 100), lineItem(5, 200)]));
    renderer.zoomToFit();
    const p = renderer.screenToPage({ x: 300, y: 200 });
    const s = renderer.pageToScreen(p);
    expect(s.x).toBeCloseTo(300, 9);
    expect(s.y).toBeCloseTo(200, 9);
    const v = renderer.visibleBox();
    expect(v.minX).toBeLessThanOrEqual(0);
    expect(v.maxX).toBeGreaterThanOrEqual(42_000);
    flush();
    renderer.updateItems([lineItem(5, 300)], ['o0']);
    flush();
    expect(renderer.getStats().drawnItems).toBe(1);
    renderer.dispose();
  });

  describe('Interaktions-LOD (setInteracting)', () => {
    const dashed: ResolvedStroke = { color: '#000000', width: 25, lineType: 'dashed' };
    const textItem = (i: number): DisplayItem => ({
      source: { type: 'object', objectId: `t${String(i)}` },
      layerId: null,
      bounds: { minX: 0, minY: 0, maxX: 5000, maxY: 5000 },
      commands: [
        {
          op: 'text',
          x: 100,
          y: 400,
          text: 'Hallo',
          height: 350,
          rotation: 0,
          hAlign: 'left',
          vAlign: 'baseline',
          font: 'standard',
          color: '#000000',
          scaleX: 1,
        },
      ],
    });
    const big = (n: number): DisplayItem[] =>
      Array.from({ length: n }, (_, i) => lineItem(i, (i * 7) % 9000, dashed));

    it('Regression H1: verschobene/gelöschte Objekte bleiben nach Interaktion an/aus korrekt', () => {
      const { renderer, flush, scene } = setup();
      renderer.setViewport({ width: 1000, height: 800, devicePixelRatio: 1 });
      renderer.setCamera(camera);
      const items = big(2500);
      renderer.setDisplayList(listOf(items));
      flush();
      renderer.updateItems([lineItem(5, 8888, dashed)], []); // o5 verschoben
      renderer.updateItems([], ['o0']); // o0 gelöscht
      renderer.setInteracting(true);
      renderer.setCamera({ ...camera, scale: 0.051 });
      flush();
      expect(renderer.getStats().drawnItems).toBe(2499);
      renderer.setInteracting(false);
      scene.ctx.calls.length = 0;
      flush();
      expect(renderer.getStats().drawnItems).toBe(2499);
      const moves = scene.ctx.calls.filter((c) => c.name === 'moveTo').map((c) => c.args);
      expect(moves).toHaveLength(2499);
      expect(moves.some((a) => a[0] === 8888 && a[1] === 5)).toBe(true);
      expect(moves.some((a) => a[0] === 0 && a[1] === 0)).toBe(false);
      expect(moves.some((a) => a[0] === 35 && a[1] === 5)).toBe(false);
    });

    it('Zwischenbild nur ab 2000 Items; halbe Pixeldichte, je Seite ein Viertel größer, Canvasgröße bleibt', () => {
      const small = setup();
      small.renderer.setViewport({ width: 400, height: 300, devicePixelRatio: 2 });
      small.renderer.setDisplayList(listOf(big(10)));
      small.renderer.setInteracting(true);
      small.flush();
      expect(small.caches).toHaveLength(0);

      const { renderer, flush, scene, caches, cacheCalls } = setup();
      renderer.setViewport({ width: 400, height: 300, devicePixelRatio: 2 });
      renderer.setCamera(camera);
      renderer.setDisplayList(listOf(big(2500)));
      flush();
      scene.ctx.calls.length = 0;
      renderer.setInteracting(true);
      flush();
      expect([scene.width, scene.height]).toEqual([800, 600]);
      expect([caches[0]?.width, caches[0]?.height]).toEqual([600, 450]);
      expect(cacheCalls('setLineDash').every((c) => (c.args[0] as number[]).length === 0)).toBe(
        true,
      );
      expect(scene.ctx.calls.find((c) => c.name === 'drawImage')?.args.slice(1)).toEqual([
        -200, -150, 1200, 900,
      ]);
      expect(scene.ctx.count('stroke')).toBe(0);
      renderer.setInteracting(false);
      scene.ctx.calls.length = 0;
      flush();
      expect(scene.ctx.count('drawImage')).toBe(0);
      expect(scene.ctx.calls.filter((c) => c.name === 'setLineDash').at(-1)?.args[0]).not.toEqual(
        [],
      );
    });

    it('Verschieben nutzt das Zwischenbild; nachgezeichnet wird, sobald ein Rand leer bliebe', () => {
      const { renderer, flush, scene, cacheCalls } = setup();
      renderer.setViewport({ width: 1000, height: 800, devicePixelRatio: 1 });
      renderer.setCamera(camera);
      renderer.setDisplayList(listOf(big(2500)));
      renderer.setInteracting(true);
      flush();
      // drei Bildschirmbreiten in Schritten von 50 px: das Bild deckt in jedem Frame den Ausschnitt
      for (let i = 1; i <= 60; i++) {
        renderer.setCamera({
          ...camera,
          center: { x: camera.center.x + (i * 50) / camera.scale, y: camera.center.y },
        });
        scene.ctx.calls.length = 0;
        flush();
        const [, x, y, w, h] = scene.ctx.calls.find((c) => c.name === 'drawImage')
          ?.args as number[];
        expect(x).toBeLessThanOrEqual(0.5);
        expect(y).toBeLessThanOrEqual(0.5);
        expect((x ?? 0) + (w ?? 0)).toBeGreaterThanOrEqual(999.5);
        expect((y ?? 0) + (h ?? 0)).toBeGreaterThanOrEqual(799.5);
      }
      // Rand 250 px: nur jeder sechste Schritt zeichnet nach
      expect(cacheCalls('clearRect').length).toBeLessThanOrEqual(12);
    });

    it('starkes Hineinzoomen zeichnet höchstens alle 150 ms nach', () => {
      const { renderer, flush, cacheCalls, advance } = setup();
      renderer.setViewport({ width: 1000, height: 800, devicePixelRatio: 1 });
      renderer.setCamera(camera);
      renderer.setDisplayList(listOf(big(2500)));
      renderer.setInteracting(true);
      flush();
      const zoom = (factor: number): void => {
        renderer.setCamera({ ...camera, scale: camera.scale * factor });
        flush();
      };
      zoom(1.9);
      expect(cacheCalls('clearRect')).toHaveLength(1);
      zoom(3);
      expect(cacheCalls('clearRect')).toHaveLength(1); // noch keine 150 ms
      advance(150);
      zoom(3.1);
      expect(cacheCalls('clearRect')).toHaveLength(2);
    });

    it.each([
      [
        'updateItems',
        (r: PageRenderer) => {
          r.updateItems([lineItem(5, 8888)], []);
        },
      ],
      [
        'setDisplayList',
        (r: PageRenderer) => {
          r.setDisplayList(listOf(big(2500)));
        },
      ],
      [
        'setLayers',
        (r: PageRenderer) => {
          r.setLayers([]);
        },
      ],
      [
        'Raster',
        (r: PageRenderer) => {
          r.setViewOptions({ gridVisible: true, snapEnabled: true, snapRadiusPx: 10 }, 800);
        },
      ],
      [
        'Pixeldichte',
        (r: PageRenderer) => {
          r.setViewport({ width: 1000, height: 800, devicePixelRatio: 1.5 });
        },
      ],
    ])('%s verwirft das Zwischenbild: im nächsten Frame neu gezeichnet', (_name, change) => {
      const { renderer, flush, cacheCalls } = setup();
      renderer.setViewport({ width: 1000, height: 800, devicePixelRatio: 1 });
      renderer.setCamera(camera);
      renderer.setDisplayList(listOf(big(2500)));
      renderer.setInteracting(true);
      flush();
      expect(cacheCalls('clearRect')).toHaveLength(1);
      change(renderer);
      flush();
      expect(cacheCalls('clearRect')).toHaveLength(2);
    });

    it('50 Seitenwechsel: eine einzige Zwischenfläche, nach dispose freigegeben', () => {
      const { renderer, flush, caches } = setup();
      renderer.setViewport({ width: 400, height: 300, devicePixelRatio: 1 });
      renderer.setCamera(camera);
      for (let i = 0; i < 50; i++) {
        renderer.setDisplayList(listOf(big(2500)));
        renderer.setInteracting(true);
        flush();
        renderer.setInteracting(false);
        flush();
      }
      expect(caches).toHaveLength(1);
      expect(caches[0]?.width).toBe(300);
      renderer.dispose();
      expect(caches[0]?.width).toBe(0);
    });

    it('Texte werden ab 200 Textbefehlen als Balken gezeichnet (ein Füllpfad), danach wieder als Text', () => {
      const { renderer, flush, scene, cacheCalls } = setup();
      renderer.setViewport({ width: 1000, height: 800, devicePixelRatio: 1 });
      renderer.setCamera(camera);
      renderer.setDisplayList(
        listOf([...big(2000), ...Array.from({ length: 200 }, (_, i) => textItem(i))]),
      );
      flush();
      expect(scene.ctx.count('fillText')).toBe(200);
      renderer.setInteracting(true);
      flush();
      expect(cacheCalls('fillText')).toHaveLength(0);
      expect(cacheCalls('rect')).toHaveLength(200);
      expect(cacheCalls('fill')).toHaveLength(1);
      expect(cacheCalls('save')).toHaveLength(0);
      renderer.setInteracting(false);
      flush();
      expect(scene.ctx.count('fillText')).toBe(400);
    });

    it('updateItems ist linear: 2000 Änderungen auf 10 000 Items in wenigen Millisekunden', () => {
      const { renderer } = setup();
      renderer.setDisplayList(listOf(big(10_000)));
      const changed = Array.from({ length: 2000 }, (_, i) => lineItem(i, 1234, dashed));
      const t0 = performance.now();
      renderer.updateItems(changed, []);
      expect(performance.now() - t0).toBeLessThan(500);
    });
  });
});
