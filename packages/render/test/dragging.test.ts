import { describe, expect, it } from 'vitest';
import type { DisplayItem, DrawCommand, Layer, PageDisplayList, ResolvedStroke } from '@ecad/core';
import { createPageRenderer, DamageRegion, paintBox } from '../src/index';
import { RecordingContext, type Call } from './helpers';

/** Ziehen zeichnet nur betroffene Kacheln neu, danach steht das volle Bild (ADR 0075, Nachtrag M13). */

const stroke: ResolvedStroke = { color: '#000000', width: 25, lineType: 'solid' };
const viewport = { width: 1200, height: 900, devicePixelRatio: 1 };
const camera = { center: { x: 21_000, y: 14_850 }, scale: 0.028 };

function item(id: string, commands: DrawCommand[], bounds: DisplayItem['bounds']): DisplayItem {
  return { source: { type: 'object', objectId: id }, layerId: null, bounds, commands };
}

/** Kästchen mit Kennzeichen an einer Rasterstelle. */
function part(id: string, x: number, y: number): DisplayItem {
  return item(
    id,
    [
      { op: 'rect', x, y, width: 300, height: 300, stroke, fill: null },
      {
        op: 'text',
        x: x + 350,
        y: y + 200,
        text: `-${id}`,
        height: 250,
        rotation: 0,
        scaleX: 1,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        color: '#000000',
      },
    ],
    { minX: x, minY: y, maxX: x + 700, maxY: y + 300 },
  );
}

function wire(id: string, points: number[]): DisplayItem {
  const xs = points.filter((_, i) => i % 2 === 0);
  const ys = points.filter((_, i) => i % 2 === 1);
  return item(id, [{ op: 'polyline', points, closed: false, stroke, fill: null }], {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  });
}

/** 40 × 25 Kästchen im Abstand von 10 mm. */
const grid = Array.from({ length: 1000 }, (_, i) =>
  part(`k${String(i)}`, 1000 + (i % 40) * 1000, 1000 + Math.floor(i / 40) * 1000),
);

function setup(items: readonly DisplayItem[] = grid) {
  const canvas = () => ({
    width: 0,
    height: 0,
    ctx: new RecordingContext(),
    getContext() {
      return this.ctx;
    },
  });
  const scene = canvas();
  const frames: (() => void)[] = [];
  const renderer = createPageRenderer(scene, canvas(), {
    requestFrame: (cb) => frames.push(cb),
    cancelFrame: () => undefined,
    now: () => 0,
    createCanvas: canvas,
  });
  const list: PageDisplayList = {
    pageId: 'p',
    sheetWidth: 42_000,
    sheetHeight: 29_700,
    items: [...items],
  };
  renderer.setViewport(viewport);
  renderer.setCamera(camera);
  renderer.setViewOptions({ gridVisible: true, snapEnabled: true, snapRadiusPx: 10 }, 400);
  renderer.setDisplayList(list);
  /** Aufrufe des nächsten Bilds auf der Szene. */
  const draw = (): readonly Call[] => {
    scene.ctx.calls = [];
    for (const f of frames.splice(0)) f();
    return scene.ctx.calls;
  };
  draw();
  return { renderer, draw };
}

const partial = (calls: readonly Call[]): boolean => calls.some((c) => c.name === 'clip');
const texts = (calls: readonly Call[]): unknown[] =>
  calls.filter((c) => c.name === 'fillText').map((c) => c.args[0]);

/** Aufrufe eines frisch angelegten Renderers mit diesem Inhalt: gleiche Aufrufe, gleiches Bild. */
function fresh(items: readonly DisplayItem[]): readonly Call[] {
  const { renderer, draw } = setup(items);
  renderer.requestRender();
  return draw();
}

describe('Ziehen: nur betroffene Kacheln', () => {
  it('zeichnet nur die Umgebung der alten und neuen Lage, auch im ersten Schritt', () => {
    const { renderer, draw } = setup();
    renderer.setDragging(true);
    renderer.updateItems([part('k500', 21_400, 13_400)], []);
    const calls = draw();
    expect(partial(calls)).toBe(true);
    expect(texts(calls)).toContain('-k500');
    expect(texts(calls)).not.toContain('-k0');
    expect(renderer.getStats().drawnItems).toBeLessThan(40);
    // Kacheln liegen auf ganzen Gerätepixeln (kein halb gelöschter Rand)
    for (const c of calls.slice(
      0,
      calls.findIndex((x) => x.name === 'clip'),
    )) {
      if (c.name === 'rect') expect(c.args.every((v) => Number.isInteger(v))).toBe(true);
    }
  });

  it('nach dem Loslassen: gleiche Aufrufe wie ein frisch gezeichnetes Bild', () => {
    const { renderer, draw } = setup();
    const moved = part('k500', 24_600, 16_200);
    renderer.setDragging(true);
    for (const x of [21_400, 23_000, 24_600]) {
      renderer.updateItems([part('k500', x, 16_200)], []);
      expect(partial(draw())).toBe(true);
    }
    renderer.setDragging(false);
    expect(draw()).toEqual(fresh(grid.map((i) => (i === grid[500] ? moved : i))));
    // Undo ist eine gewöhnliche Änderung: volles Bild, wieder wie am Anfang
    renderer.updateItems([part('k500', 21_000, 13_000)], []);
    expect(draw()).toEqual(fresh(grid));
  });

  it('Abbruch im selben Bild wie der letzte Schritt lässt nichts stehen', () => {
    const { renderer, draw } = setup();
    renderer.setDragging(true);
    renderer.updateItems([part('k500', 30_000, 20_000)], []);
    draw();
    renderer.updateItems([part('k500', 21_000, 13_000)], []);
    renderer.setDragging(false);
    expect(draw()).toEqual(fresh(grid));
  });

  it('Ziehen ohne Änderung zeichnet am Ende nicht neu', () => {
    const { renderer, draw } = setup();
    renderer.setDragging(true);
    renderer.setDragging(false);
    expect(draw()).toEqual([]);
  });

  it('mitgezogene Leitung: Kacheln entlang der Abschnitte, nicht das ganze umschließende Rechteck', () => {
    const { renderer, draw } = setup([
      ...grid,
      wire('w', [2100, 1500, 38_100, 1500, 38_100, 24_500]),
    ]);
    renderer.setDragging(true);
    // Ziehpunkt links oben wandert, rechts unten bleibt fest
    renderer.updateItems([wire('w', [2500, 1900, 38_100, 1900, 38_100, 24_500])], []);
    const calls = draw();
    expect(partial(calls)).toBe(true);
    expect(texts(calls)).toContain('-k37');
    // Mitte des Rechtecks bleibt stehen
    expect(texts(calls)).not.toContain('-k500');
  });

  it('nicht ausgewählte, aber mitgeänderte Objekte: geändert, entfernt und neu', () => {
    const { renderer, draw } = setup();
    renderer.setDragging(true);
    renderer.updateItems(
      [part('k500', 21_400, 13_000), part('k90', 11_400, 3000), part('neu', 35_400, 23_400)],
      ['k930'],
    );
    const calls = texts(draw());
    for (const t of ['-k500', '-k90', '-neu']) expect(calls).toContain(t);
    expect(calls).not.toContain('-k930');
    // Nachbar des entfernten Objekts wird mit nachgezeichnet
    expect(calls).toContain('-k931');
    renderer.setDragging(false);
    expect(texts(draw())).toHaveLength(1000);
  });

  it('Schwenken, Zoomen, Größe, Layer und Raster während des Ziehens: volles Bild', () => {
    const { renderer, draw } = setup();
    renderer.setDragging(true);
    const changes: (() => void)[] = [
      () => {
        renderer.setCamera({ center: { x: 20_000, y: 14_850 }, scale: 0.028 });
      },
      () => {
        renderer.setCamera({ center: { x: 20_000, y: 14_850 }, scale: 0.05 });
      },
      () => {
        renderer.setViewport({ width: 900, height: 700, devicePixelRatio: 1.5 });
      },
      () => {
        renderer.setLayers([{ id: 'x', visible: false } as Layer]);
      },
      () => {
        renderer.setViewOptions({ gridVisible: false, snapEnabled: true, snapRadiusPx: 10 }, 400);
      },
    ];
    changes.forEach((change, i) => {
      const x = 21_000 + i * 400;
      // vor und nach der Änderung im selben Bild
      renderer.updateItems([part('k500', x, 13_400)], []);
      change();
      renderer.updateItems([part('k500', x + 200, 13_400)], []);
      const calls = draw();
      expect(calls.length).toBeGreaterThan(0);
      expect(partial(calls)).toBe(false);
      // danach wieder stückweise, mit der neuen Kamera
      renderer.updateItems([part('k500', x + 400, 13_400)], []);
      const next = draw();
      expect(partial(next)).toBe(true);
      expect(texts(next)).toContain('-k500');
    });
  });

  it('Zoomgeste (Zwischenbild) während des Ziehens zeigt den neuen Stand', () => {
    const many = Array.from({ length: 2000 }, (_, i) =>
      part(`m${String(i)}`, 1000 + (i % 50) * 800, 1000 + Math.floor(i / 50) * 600),
    );
    const { renderer, draw } = setup(many);
    renderer.setDragging(true);
    renderer.setInteracting(true);
    draw();
    renderer.updateItems([part('m0', 5000, 5000)], []);
    const calls = draw();
    expect(calls.some((c) => c.name === 'drawImage')).toBe(true);
    expect(partial(calls)).toBe(false);
    renderer.setInteracting(false);
    renderer.setDragging(false);
    expect(draw()).toEqual(fresh(many.map((i, n) => (n === 0 ? part('m0', 5000, 5000) : i))));
  });

  it('alles ausgewählt: ganze Szene statt fast aller Kacheln', () => {
    const { renderer, draw } = setup();
    renderer.setDragging(true);
    renderer.updateItems(
      grid.map((_, i) =>
        part(`k${String(i)}`, 1400 + (i % 40) * 1000, 1000 + Math.floor(i / 40) * 1000),
      ),
      [],
    );
    const calls = draw();
    expect(partial(calls)).toBe(false);
    expect(texts(calls)).toHaveLength(1000);
  });

  it('wenige, aber weit verstreute Änderungen: ab 30 % der Fläche ganze Szene', () => {
    const { renderer, draw } = setup();
    renderer.setDragging(true);
    const scattered = (every: number): DisplayItem[] =>
      grid.flatMap((_, i) =>
        i % every === 0
          ? [part(`k${String(i)}`, 1400 + (i % 40) * 1000, 1000 + Math.floor(i / 40) * 1000)]
          : [],
      );
    renderer.updateItems(scattered(97), []);
    expect(partial(draw())).toBe(true);
    renderer.updateItems(scattered(3), []);
    expect(partial(draw())).toBe(false);
  });

  it('ohne Ziehen zeichnet jede Änderung die ganze Szene', () => {
    const { renderer, draw } = setup();
    renderer.updateItems([part('k500', 21_400, 13_400)], []);
    expect(partial(draw())).toBe(false);
  });
});

describe('Bemalte Fläche', () => {
  const text = (rotation: number, value: string): DisplayItem =>
    item(
      't',
      [
        {
          op: 'text',
          x: 1000,
          y: 1000,
          text: value,
          height: 300,
          rotation,
          scaleX: 1,
          hAlign: 'left',
          vAlign: 'baseline',
          font: 'standard',
          color: '#000000',
        },
      ],
      { minX: 1000, minY: 1000, maxX: 1000, maxY: 1000 },
    );

  it('Text: echte Breite, nicht der genäherte Hüllkörper; gedreht entsprechend', () => {
    const flat = paintBox(text(0, 'WWWWWWWW'));
    expect(flat.maxX).toBeGreaterThan(1000 + 8 * 300);
    const upright = paintBox(text(90_000, 'WWWWWWWW'));
    expect(upright.maxY - upright.minY).toBeCloseTo(flat.maxX - flat.minX, 3);
    expect(upright.maxX - upright.minX).toBeCloseTo(flat.maxY - flat.minY, 3);
  });

  it('außerhalb der Zeichenfläche ist nichts betroffen', () => {
    const region = new DamageRegion(camera, viewport, 1200, 900);
    region.add(part('a', -90_000, 0));
    expect(region.empty).toBe(true);
    expect(region.hits(part('b', 21_000, 14_850))).toBe(false);
  });
});
