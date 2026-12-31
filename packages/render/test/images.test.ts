import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DisplayItem,
  DrawCommand,
  ImageAsset,
  ImageDrawCommand,
  ImageRef,
  PageDisplayList,
} from '@ecad/core';
import { samplePng } from '@ecad/core/test-support';
import { decodeBase64, mirrorOrientation, rotateOrientation } from '@ecad/core';
import {
  CommandPainter,
  ImageLoadingColor,
  createImageCache,
  createPageRenderer,
  decodeImage,
  displayListToSvg,
  imagePointOnSheet,
  paintItems,
  scaledImageSize,
  type CanvasImages,
  type CanvasImageState,
  type DecodedImage,
  type ImageCache,
} from '../src/index';
import { RecordingContext, type Call } from './helpers';

/** M15 T3 (ADR 0094): Bild in Canvas und SVG, Zwischenspeicher, Platzhalter. */

const hash = 'ab'.repeat(32);
const ref: ImageRef = { hash, format: 'png', pixelWidth: 40, pixelHeight: 20 };

/** Acht Lagen. Rechteck: liegt bei 1000/2000; bei 90° und 270° ist es hochkant. */
const pose = (quarterTurns: 0 | 1 | 2 | 3, mirrored: boolean): ImageDrawCommand => ({
  op: 'image',
  x: 1000,
  y: 2000,
  width: quarterTurns % 2 === 1 ? 300 : 600,
  height: quarterTurns % 2 === 1 ? 600 : 300,
  quarterTurns,
  mirrored,
  image: ref,
});

/**
 * Von Hand: wohin die Ecke „links oben“ und die Ecke „rechts oben“ des gespeicherten Bilds auf dem Blatt
 * kommen (L/R = linke/rechte Kante des Rechtecks, O/U = oben/unten).
 */
const expectedCorners: readonly (readonly [0 | 1 | 2 | 3, boolean, string, string])[] = [
  [0, false, 'LO', 'RO'],
  [1, false, 'RO', 'RU'],
  [2, false, 'RU', 'LU'],
  [3, false, 'LU', 'LO'],
  [0, true, 'RO', 'LO'],
  [1, true, 'RU', 'RO'],
  [2, true, 'LU', 'RU'],
  [3, true, 'LO', 'LU'],
];

const cornerName = (c: ImageDrawCommand, p: { x: number; y: number }): string => {
  const x = Math.abs(p.x - c.x) < 1e-6 ? 'L' : Math.abs(p.x - c.x - c.width) < 1e-6 ? 'R' : '?';
  const y = Math.abs(p.y - c.y) < 1e-6 ? 'O' : Math.abs(p.y - c.y - c.height) < 1e-6 ? 'U' : '?';
  return x + y;
};

type Matrix = [number, number, number, number, number, number];
const multiply = (m: Matrix, [a, b, c, d, e, f]: Matrix): Matrix => [
  m[0] * a + m[2] * b,
  m[1] * a + m[3] * b,
  m[0] * c + m[2] * d,
  m[1] * c + m[3] * d,
  m[0] * e + m[2] * f + m[4],
  m[1] * e + m[3] * f + m[5],
];
const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y];
const rotate = (rad: number): Matrix => [
  Math.cos(rad),
  Math.sin(rad),
  -Math.sin(rad),
  Math.cos(rad),
  0,
  0,
];
const scale = (x: number, y: number): Matrix => [x, 0, 0, y, 0, 0];
const apply = (m: Matrix, x: number, y: number) => ({
  x: m[0] * x + m[2] * y + m[4],
  y: m[1] * x + m[3] * y + m[5],
});

/** Seitenlage der beiden Bildecken aus den aufgezeichneten Canvas-Aufrufen. */
function canvasCorners(
  calls: readonly Call[],
): [{ x: number; y: number }, { x: number; y: number }] {
  let m: Matrix = [1, 0, 0, 1, 0, 0];
  for (const call of calls) {
    const a = call.args as number[];
    if (call.name === 'translate') m = multiply(m, translate(a[0] ?? 0, a[1] ?? 0));
    if (call.name === 'rotate') m = multiply(m, rotate(a[0] ?? 0));
    if (call.name === 'scale') m = multiply(m, scale(a[0] ?? 1, a[1] ?? 1));
    if (call.name === 'drawImage') {
      const [, x, y, w] = call.args as [unknown, number, number, number];
      return [apply(m, x, y), apply(m, x + w, y)];
    }
  }
  throw new Error('kein drawImage');
}

/** Dasselbe aus dem SVG-Element. */
function svgCorners(element: string): [{ x: number; y: number }, { x: number; y: number }] {
  const attr = (name: string): string => new RegExp(` ${name}="([^"]*)"`).exec(element)?.[1] ?? '';
  let m: Matrix = [1, 0, 0, 1, 0, 0];
  for (const [, op, args] of attr('transform').matchAll(/(\w+)\(([^)]*)\)/g)) {
    const [a = 0, b = 0] = (args ?? '').split(' ').map(Number);
    if (op === 'translate') m = multiply(m, translate(a, b));
    if (op === 'rotate') m = multiply(m, rotate((a * Math.PI) / 180));
    if (op === 'scale') m = multiply(m, scale(a, b));
  }
  const [x, y, w] = [Number(attr('x')), Number(attr('y')), Number(attr('width'))];
  return [apply(m, x, y), apply(m, x + w, y)];
}

const fakeImage = { tag: 'bitmap' } as unknown as CanvasImageSource;
const source = (state: CanvasImageState): CanvasImages => ({
  get: () => state,
  subscribe: () => () => undefined,
});

const paint = (command: DrawCommand, images?: CanvasImages, colorOverride?: string) => {
  const ctx = new RecordingContext();
  const painter = new CommandPainter(ctx, {
    camera: { center: { x: 0, y: 0 }, scale: 1 },
    viewport: { width: 1, height: 1, devicePixelRatio: 1 },
    images,
    colorOverride,
  });
  painter.draw(command);
  painter.finish();
  return ctx;
};

const list = (commands: DrawCommand[]): PageDisplayList => ({
  pageId: 'p',
  sheetWidth: 21_000,
  sheetHeight: 29_700,
  items: [
    {
      source: { type: 'object', objectId: 'i' },
      layerId: null,
      bounds: { minX: 0, minY: 0, maxX: 21_000, maxY: 29_700 },
      commands,
    },
  ],
});

const bytes = samplePng(1, 40, 20).bytes;
const images = (h: string): Uint8Array | null => (h === hash ? bytes : null);

describe('acht Lagen', () => {
  it.each(expectedCorners)('%s Vierteldrehungen, gespiegelt %s', (turns, mirrored, tl, tr) => {
    const c = pose(turns, mirrored);
    const closed = [imagePointOnSheet(c, 0, 0), imagePointOnSheet(c, 1, 0)];
    expect(closed.map((p) => cornerName(c, p))).toEqual([tl, tr]);
    const canvas = canvasCorners(paint(c, source({ status: 'ready', image: fakeImage })).calls);
    expect(canvas.map((p) => cornerName(c, p))).toEqual([tl, tr]);
    const element = /<image [^>]*>/.exec(displayListToSvg(list([c]), { images }))?.[0] ?? '';
    expect(svgCorners(element).map((p) => cornerName(c, p))).toEqual([tl, tr]);
  });

  it('passt zu den Lagebefehlen aus core (Drehen und Spiegeln)', () => {
    for (const [turns, mirrored] of expectedCorners) {
      const c = pose(turns, mirrored);
      const center = { x: c.x + c.width / 2, y: c.y + c.height / 2 };
      for (const [s, t] of [
        [0, 0],
        [1, 0],
        [0.25, 0.75],
      ] as const) {
        const p = imagePointOnSheet(c, s, t);
        const turned = { ...pose(rotateOrientation(c).quarterTurns, mirrored) };
        const tc = { x: turned.x + turned.width / 2, y: turned.y + turned.height / 2 };
        const q = imagePointOnSheet(turned, s, t);
        // Im Uhrzeigersinn um die Mitte (y nach unten): (x, y) -> (-y, x).
        expect(q.x - tc.x).toBeCloseTo(-(p.y - center.y));
        expect(q.y - tc.y).toBeCloseTo(p.x - center.x);
        const flipped = mirrorOrientation(c, 'vertical');
        const m = imagePointOnSheet({ ...c, ...flipped }, s, t);
        expect(m.x - center.x).toBeCloseTo(-(p.x - center.x));
        expect(m.y - center.y).toBeCloseTo(p.y - center.y);
      }
    }
  });
});

describe('Canvas ohne Bilddaten', () => {
  const c = pose(0, false);
  const frameWithCross = (ctx: RecordingContext): void => {
    expect(ctx.count('drawImage')).toBe(0);
    expect(ctx.count('rect')).toBe(1);
    expect(ctx.count('lineTo')).toBe(2);
  };

  it('ohne Bildquelle und bei fehlendem Bild: Rahmen mit Kreuz', () => {
    frameWithCross(paint(c));
    frameWithCross(paint(c, source({ status: 'missing' })));
  });

  it('werfende Bildquelle oder geschlossenes Bild: Platzhalter statt Fehler', () => {
    frameWithCross(
      paint(c, {
        get: () => {
          throw new Error('kaputt');
        },
        subscribe: () => () => undefined,
      }),
    );
    const ctx = new RecordingContext();
    ctx.drawImage = () => {
      throw new Error('InvalidStateError');
    };
    const painter = new CommandPainter(ctx, {
      camera: { center: { x: 0, y: 0 }, scale: 1 },
      viewport: { width: 1, height: 1, devicePixelRatio: 1 },
      images: source({ status: 'ready', image: fakeImage }),
    });
    expect(() => {
      painter.draw(c);
      painter.finish();
    }).not.toThrow();
    expect(ctx.count('save')).toBe(ctx.count('restore'));
    expect(ctx.count('lineTo')).toBe(2);
  });

  it('unterwegs: grauer Platz; Hervorhebung: nur der Umriss', () => {
    const loading = paint(c, source({ status: 'loading' }));
    expect(loading.calls.filter((x) => x.name === 'fill').map((x) => x.args[0])).toEqual([
      ImageLoadingColor,
    ]);
    const marked = paint(c, source({ status: 'ready', image: fakeImage }), '#1a73e8');
    expect(marked.count('drawImage')).toBe(0);
    expect(marked.count('rect')).toBe(1);
    expect(marked.count('lineTo')).toBe(0);
  });

  it('Bildexport zeichnet aus der übergebenen Quelle', () => {
    const ctx = new RecordingContext();
    paintItems(ctx, list([c]).items, 0.1, undefined, source({ status: 'ready', image: fakeImage }));
    expect(ctx.count('drawImage')).toBe(1);
  });
});

describe('SVG', () => {
  it('bettet als data: ein; ohne Daten Rahmen mit Kreuz', () => {
    const l = list([pose(0, false)]);
    const svg = displayListToSvg(l, { images });
    const href = /href="data:image\/png;base64,([^"]*)"/.exec(svg)?.[1] ?? '';
    expect(decodeBase64(href)).toEqual(bytes);
    for (const without of [displayListToSvg(l), displayListToSvg(l, { images: () => null })]) {
      expect(without).not.toContain('<image');
      expect(without.match(/<line /g)).toHaveLength(2);
    }
  });

  it('fremde Farbwerte verlassen das Attribut nicht und nennen keine Adresse', () => {
    const svg = displayListToSvg(
      list([
        {
          op: 'rect',
          x: 0,
          y: 0,
          width: 1,
          height: 1,
          fill: 'url(https://example.invalid/x)',
          stroke: { color: '"/><script>', width: 1, lineType: 'solid' },
        },
      ]),
    );
    expect(svg).not.toContain('script');
    expect(svg).not.toContain('url(');
  });
});

// ---------------------------------------------------------------------------
// Zwischenspeicher
// ---------------------------------------------------------------------------

const refOf = (n: number, w = 40, h = 20): ImageRef => ({
  hash: n.toString(16).padStart(64, '0'),
  format: 'png',
  pixelWidth: w,
  pixelHeight: h,
});

function setupCache(known: readonly ImageRef[], maxBytes?: number, maxEdge?: number) {
  const loads: string[][] = [];
  const closed: string[] = [];
  const sizes: { width: number; height: number }[] = [];
  const assets = new Map(known.map((r) => [r.hash, { ref: r, bytes } satisfies ImageAsset]));
  const cache = createImageCache({
    maxBytes,
    maxEdge,
    load: (hashes) => {
      loads.push([...hashes]);
      if (hashes.some((h) => !assets.has(h))) return Promise.reject(new Error('imageMissing'));
      return Promise.resolve(hashes.flatMap((h) => assets.get(h) ?? []));
    },
    decode: (asset, size) => {
      sizes.push(size);
      return Promise.resolve({
        ...size,
        close: () => closed.push(asset.ref.hash),
      } as unknown as DecodedImage);
    },
  });
  return { cache, loads, closed, sizes };
}

const settle = (cache: ImageCache): Promise<void> => cache.preload([]);

describe('Zwischenspeicher', () => {
  it('lädt die Anfragen eines Bilds zusammen und meldet einmal', async () => {
    const [a, b] = [refOf(1), refOf(2)];
    const { cache, loads } = setupCache([a, b]);
    let told = 0;
    cache.subscribe(() => told++);
    expect(cache.get(a).status).toBe('loading');
    expect(cache.get(b).status).toBe('loading');
    expect(cache.get(a).status).toBe('loading');
    await settle(cache);
    expect(loads).toEqual([[a.hash, b.hash]]);
    expect(told).toBe(1);
    expect(cache.get(a).status).toBe('ready');
    expect(cache.byteSize).toBe(2 * 40 * 20 * 4);
  });

  it('ein fehlendes Bild lässt die übrigen nicht fehlen', async () => {
    const [a, b] = [refOf(1), refOf(2)];
    const { cache, loads } = setupCache([a]);
    cache.get(a);
    cache.get(b);
    await settle(cache);
    expect(cache.get(a).status).toBe('ready');
    expect(cache.get(b).status).toBe('missing');
    expect(loads).toHaveLength(3);
    cache.clear();
    expect(cache.byteSize).toBe(0);
    expect(cache.get(b).status).toBe('loading');
  });

  it('verkleinert auf 2048 Punkte; Entschlüsselungsfehler heißt fehlt', async () => {
    const big = refOf(3, 5000, 2000);
    const { cache, sizes } = setupCache([big]);
    await cache.preload([big]);
    expect(sizes).toEqual([{ width: 2048, height: 819 }]);
    expect(scaledImageSize(big, Infinity)).toEqual({ width: 5000, height: 2000 });
    const broken = createImageCache({
      load: () => Promise.resolve([{ ref: big, bytes }]),
      decode: () => Promise.reject(new Error('corrupt')),
    });
    await broken.preload([big]);
    expect(broken.get(big).status).toBe('missing');
  });

  it('verdrängt die am längsten unbenutzten, nie die des laufenden Bilds', async () => {
    const [a, b, c] = [refOf(1), refOf(2), refOf(3)];
    const one = 40 * 20 * 4;
    const { cache, closed } = setupCache([a, b, c], 2 * one);
    await cache.preload([a]);
    await cache.preload([b]);
    cache.beginFrame?.();
    cache.beginFrame?.();
    cache.get(b);
    await cache.preload([c]);
    expect(closed).toEqual([a.hash]);
    expect(cache.byteSize).toBe(2 * one);
    // Alle drei in einem Bild: über der Grenze, aber nichts Sichtbares fällt weg (sonst Ladeschleife).
    cache.beginFrame?.();
    cache.beginFrame?.();
    for (const r of [a, b, c]) cache.get(r);
    await settle(cache);
    expect(cache.byteSize).toBe(3 * one);
  });

  it('während des Ladens verworfen: das Bild wird geschlossen, nicht behalten', async () => {
    const a = refOf(1);
    const { cache } = setupCache([a]);
    cache.get(a);
    cache.dispose();
    await settle(cache);
    expect(cache.byteSize).toBe(0);
  });
});

describe('Entschlüsseln', () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = (width: number, height: number) => {
    const close = vi.fn();
    const create = vi.fn((_blob: Blob, _options: ImageBitmapOptions) =>
      Promise.resolve({ width, height, close }),
    );
    vi.stubGlobal('createImageBitmap', create);
    return { create, close };
  };

  it('volle Größe ohne Vorgabe; verkleinert nur auf Verlangen', async () => {
    const full = stub(40, 20);
    await decodeImage({ ref, bytes });
    expect(full.create.mock.calls[0]?.[1]).toEqual({});
    expect(full.create.mock.calls[0]?.[0].type).toBe('image/png');
    const small = stub(20, 10);
    await decodeImage({ ref, bytes }, { width: 20, height: 10 });
    expect(small.create.mock.calls[0]?.[1]).toMatchObject({ resizeWidth: 20, resizeHeight: 10 });
  });

  it('abweichende Maße werfen und geben das Bild frei', async () => {
    const wrong = stub(41, 20);
    await expect(decodeImage({ ref, bytes })).rejects.toThrow();
    expect(wrong.close).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Bildschirm
// ---------------------------------------------------------------------------

function screen(items: DisplayItem[], source_: CanvasImages) {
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
    now: () => performance.now(),
    createCanvas: canvas,
  });
  renderer.setImages(source_);
  renderer.setViewport({ width: 1600, height: 1000, devicePixelRatio: 1 });
  renderer.setCamera({ center: { x: 21_000, y: 14_850 }, scale: 0.033 });
  renderer.setDisplayList({ pageId: 'p', sheetWidth: 42_000, sheetHeight: 29_700, items });
  const flush = (): void => {
    for (const f of frames.splice(0)) f();
  };
  flush();
  return { renderer, scene: scene.ctx, flush };
}

describe('Bildschirm-Renderer', () => {
  it('zeichnet neu, wenn das Bild eintrifft, und meldet sich beim Entsorgen ab', async () => {
    const a = refOf(1);
    const { cache } = setupCache([a]);
    const item: DisplayItem = {
      source: { type: 'object', objectId: 'i' },
      layerId: null,
      bounds: { minX: 1000, minY: 2000, maxX: 1600, maxY: 2300 },
      commands: [{ ...pose(0, false), image: a }],
    };
    const { renderer, scene, flush } = screen([item], cache);
    expect(scene.count('drawImage')).toBe(0);
    await settle(cache);
    flush();
    expect(scene.count('drawImage')).toBe(1);
    renderer.dispose();
    cache.clear();
    cache.get(a);
    await settle(cache);
    flush();
    expect(scene.count('drawImage')).toBe(1);
  });

  it('Ziehen auf voller Seite mit großem Bild bleibt im Budget (33 ms je Schritt)', () => {
    // Bild über das halbe Blatt unter 2000 Kästchen mit Kennzeichen.
    const stroke = { color: '#000000', width: 25, lineType: 'solid' } as const;
    const background: DisplayItem = {
      source: { type: 'object', objectId: 'img' },
      layerId: null,
      bounds: { minX: 2000, minY: 2000, maxX: 30_000, maxY: 20_000 },
      commands: [{ ...pose(0, false), x: 2000, y: 2000, width: 28_000, height: 18_000 }],
    };
    const part = (i: number, dx: number): DisplayItem => {
      const x = 1000 + (i % 50) * 800 + dx;
      const y = 1000 + Math.floor(i / 50) * 700;
      return {
        source: { type: 'object', objectId: `k${String(i)}` },
        layerId: null,
        bounds: { minX: x, minY: y, maxX: x + 700, maxY: y + 300 },
        commands: [
          { op: 'rect', x, y, width: 300, height: 300, stroke, fill: null },
          {
            op: 'text',
            x: x + 350,
            y: y + 200,
            text: `-K${String(i)}`,
            height: 180,
            rotation: 0,
            scaleX: 1,
            hAlign: 'left',
            vAlign: 'baseline',
            font: 'standard',
            color: '#000000',
          },
        ],
      };
    };
    const items = [background, ...Array.from({ length: 2000 }, (_, i) => part(i, 0))];
    const { renderer, scene, flush } = screen(items, source({ status: 'ready', image: fakeImage }));
    renderer.setDragging(true);
    const times: number[] = [];
    scene.calls = [];
    for (let step = 1; step <= 30; step++) {
      const t0 = performance.now();
      renderer.updateItems([part(505, step * 50)], []);
      flush();
      times.push(performance.now() - t0);
    }
    const median = times.sort((a, b) => a - b)[15] ?? 0;
    // Nur betroffene Kacheln: je Schritt das Bild darunter und wenige Nachbarn, nicht die Seite.
    expect(scene.count('drawImage')).toBe(30);
    expect(scene.count('fillText')).toBeLessThan(30 * 40);
    process.stdout.write(
      `[perf] M15 Ziehen über Bild (Fake-Kontext): Median ${median.toFixed(2)} ms\n`,
    );
    expect(median).toBeLessThanOrEqual(33);
  });
});
