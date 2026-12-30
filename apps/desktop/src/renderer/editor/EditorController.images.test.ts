/** M15 T8: Bild am Zeiger, Eckgriffe mit festem Seitenverhältnis, Einfügen aus der Zwischenablage. */
import { getOrderedPages, ok } from '@ecad/core';
import {
  buildGoldenCrossReferenceDocument,
  createSequentialIdGenerator,
  samplePng,
} from '@ecad/core/test-support';
import type {
  Camera,
  DisplayItem,
  EcadDocumentApi,
  EntityId,
  ImageAsset,
  ImageObject,
  OverlayState,
  PageDisplayList,
  PageRenderer,
  RenderStats,
  Vec2,
  Viewport,
} from '@ecad/core/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ClipboardStore } from '../clipboard/ClipboardStore';
import { DocumentAdapter } from '../document/DocumentAdapter';
import { EditorController } from './EditorController';

const ViewW = 1000;
const ViewH = 800;
const Center = { x: 21_000, y: 14_850 };

class FakeRenderer implements PageRenderer {
  camera: Camera = { center: Center, scale: 0.01 };
  viewport: Viewport = { width: ViewW, height: ViewH, devicePixelRatio: 1 };
  overlay: OverlayState | null = null;
  lists: PageDisplayList[] = [];
  updates: { changed: readonly DisplayItem[]; removed: readonly EntityId[] }[] = [];
  setDisplayList(list: PageDisplayList): void {
    this.lists.push(list);
  }
  updateItems(changed: readonly DisplayItem[], removed: readonly EntityId[]): void {
    this.updates.push({ changed, removed });
  }
  setInteracting(): void {
    // nicht benötigt
  }
  setLayers(): void {
    // nicht benötigt
  }
  setCamera(camera: Camera): void {
    this.camera = camera;
  }
  getCamera(): Camera {
    return this.camera;
  }
  setViewport(viewport: Viewport): void {
    this.viewport = viewport;
  }
  setViewOptions(): void {
    // nicht benötigt
  }
  setOverlay(overlay: OverlayState): void {
    this.overlay = overlay;
  }
  screenToPage(p: Vec2): Vec2 {
    return {
      x: this.camera.center.x + (p.x - this.viewport.width / 2) / this.camera.scale,
      y: this.camera.center.y + (p.y - this.viewport.height / 2) / this.camera.scale,
    };
  }
  pageToScreen(p: Vec2): Vec2 {
    return {
      x: this.viewport.width / 2 + (p.x - this.camera.center.x) * this.camera.scale,
      y: this.viewport.height / 2 + (p.y - this.camera.center.y) * this.camera.scale,
    };
  }
  visibleBox() {
    return { minX: 0, minY: 0, maxX: 42_000, maxY: 29_700 };
  }
  zoomToFit(): void {
    this.camera = { center: Center, scale: 0.01 };
  }
  requestRender(): void {
    // nicht benötigt
  }
  getStats(): RenderStats {
    return {} as RenderStats;
  }
  dispose(): void {
    // nicht benötigt
  }
}

const info = {
  projectId: '00000000-0000-4000-8000-0000000000aa',
  name: 'Test',
  description: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  modifiedAt: '2026-01-01T00:00:00.000Z',
  createdWithAppVersion: '0.0.0',
};

async function setup(adopted: ImageAsset[][] = [], assets: ImageAsset[] = []) {
  const snapshot = buildGoldenCrossReferenceDocument();
  const api = {
    onReset: () => () => undefined,
    onFlushRequested: () => () => undefined,
    getSnapshot: () => Promise.resolve(ok(snapshot)),
    applyChanges: (request: { baseRevision: number }) =>
      Promise.resolve(ok({ revision: request.baseRevision + 1 })),
    flushCompleted: () => Promise.resolve(ok(null)),
  } as unknown as EcadDocumentApi;
  const adapter = new DocumentAdapter({
    api,
    generateId: createSequentialIdGenerator('00000000-0000-4000-8000-'),
    onError: () => undefined,
  });
  await adapter.load();
  const renderer = new FakeRenderer();
  const errors: unknown[] = [];
  const clipboard = new ClipboardStore({
    getImages: () => Promise.resolve(ok(assets)),
    adoptImages: ({ images }) => {
      adopted.push([...images]);
      return Promise.resolve(ok(null));
    },
  });
  const controller = new EditorController({
    adapter,
    renderer,
    clipboard,
    getContext: () => ({ projectInfo: info, translate: (k) => k, language: 'de' }),
    callbacks: {
      promptText: () => Promise.resolve(null),
      onError: (error) => errors.push(error),
    },
    requestFrame: () => 0,
  });
  controller.attach();
  controller.setViewport(ViewW, ViewH, 1);
  const state = () => {
    const current = adapter.state;
    if (current === null) throw new Error('kein Projekt');
    return current;
  };
  const [first, second] = getOrderedPages(state()).map((p) => p.id);
  if (first === undefined || second === undefined) throw new Error('zu wenige Seiten');
  controller.setPage(first);
  const images = (): ImageObject[] =>
    [...state().pageObjects.values()].filter((o): o is ImageObject => o.kind === 'image');
  const click = (page: Vec2): void => {
    const p = renderer.pageToScreen(page);
    controller.pointerMove(p);
    controller.pointerDown({ ...p, button: 0, shift: false });
    controller.pointerUp({ ...p, button: 0 });
  };
  const drag = (from: Vec2, to: Vec2): void => {
    const a = renderer.pageToScreen(from);
    const b = renderer.pageToScreen(to);
    controller.pointerDown({ ...a, button: 0, shift: false });
    controller.pointerMove(b);
    controller.pointerUp({ ...b, button: 0 });
  };
  return { controller, renderer, state, images, click, drag, errors, clipboard, second };
}

const asset = samplePng(1, 300, 150);
const place = { image: asset.ref, quarterTurns: 0 as const, mirrored: false };

describe('Bild am Zeiger', () => {
  it('setzt es mit dem nächsten Klick und wählt es; Seitenverhältnis wie die Datei', async () => {
    const h = await setup();
    expect(h.controller.startImagePlacement(place)).toBe(true);
    expect(h.controller.busy).toBe(true);
    h.click({ x: 10_000, y: 8_000 });
    const [image, more] = h.images();
    expect(more).toBeUndefined();
    expect(image?.origin).toEqual({ x: 10_000, y: 8_000 });
    // 300 × 150 Bildpunkte bei 150 dpi.
    expect([image?.width, image?.height]).toEqual([5080, 2540]);
    expect([...h.controller.selection]).toEqual([image?.id]);
    expect(h.controller.busy).toBe(false);
  });

  it('Leertaste dreht die Vorschau, Esc bricht ohne Objekt ab', async () => {
    const h = await setup();
    h.controller.startImagePlacement(place);
    h.controller.keyDown({ key: ' ', shift: false, ctrl: false });
    h.click({ x: 10_000, y: 8_000 });
    expect(h.images()[0]).toMatchObject({ quarterTurns: 1, width: 2540, height: 5080 });
    h.controller.startImagePlacement(place);
    h.controller.keyDown({ key: 'Escape', shift: false, ctrl: false });
    h.click({ x: 20_000, y: 8_000 });
    expect(h.images()).toHaveLength(1);
  });

  it('Eckgriff ändert die Größe mit festem Seitenverhältnis, ein Undo-Schritt', async () => {
    const h = await setup();
    h.controller.startImagePlacement(place);
    h.click({ x: 10_000, y: 8_000 });
    // unten rechts weit nach rechts, kaum nach unten: die größere Richtung zählt
    h.drag({ x: 15_080, y: 10_540 }, { x: 20_000, y: 10_500 });
    expect(h.images()[0]).toMatchObject({
      origin: { x: 10_000, y: 8_000 },
      width: 10_000,
      height: 5000,
    });
    h.controller.undo();
    expect(h.images()[0]).toMatchObject({ width: 5080, height: 2540 });
    // oben links (auf das Raster gefangen): die Ecke unten rechts bleibt
    h.controller.select([h.images()[0]?.id ?? '']);
    h.drag({ x: 10_000, y: 8_000 }, { x: 12_500, y: 9_500 });
    expect(h.images()[0]).toMatchObject({
      origin: { x: 12_400, y: 9_200 },
      width: 2680,
      height: 1340,
    });
  });
});

describe('Zwischenablage mit Bildern', () => {
  it('legt die Bilder vor dem Einfügen ab', async () => {
    const adopted: ImageAsset[][] = [];
    const h = await setup(adopted, [asset]);
    h.controller.startImagePlacement(place);
    h.click({ x: 10_000, y: 8_000 });
    expect(h.controller.copy()).toBe(true);
    h.controller.setPage(h.second);
    h.controller.startPaste();
    h.click({ x: 12_000, y: 9_000 });
    await vi.waitFor(() => {
      expect(h.images()).toHaveLength(2);
    });
    expect(adopted).toEqual([[asset]]);
    expect(h.errors).toEqual([]);
  });
});
