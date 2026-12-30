import type {
  Box,
  Camera,
  DisplayItem,
  EntityId,
  Layer,
  OverlayState,
  PageDisplayList,
  PageRenderer,
  RenderStats,
  Vec2,
  ViewOptions,
  Viewport,
} from '@ecad/core';
import {
  pageToScreen,
  screenToPage,
  visibleBox as cameraVisibleBox,
  zoomToFit as fitCamera,
} from '../camera/camera';
import { displayItemKey, isCrossReferenceItem } from '../scene/crossReference';
import type { CanvasLike, Context2DLike } from './context';
import { DamageMaxItems, DamageMaxShare, DamageRegion } from './damage';
import type { CanvasImages } from './images';
import { drawOverlay, drawScene } from './draw';

/** Austauschbare Umgebung (Tests ersetzen Animationsframe und Uhr). */
export interface RendererEnvironment {
  readonly requestFrame: (callback: () => void) => number;
  readonly cancelFrame: (handle: number) => void;
  readonly now: () => number;
  /** Unsichtbare Zeichenfläche für das Zwischenbild (ADR 0075). */
  readonly createCanvas: () => CanvasLike;
}

function defaultEnvironment(): RendererEnvironment {
  return {
    requestFrame: (cb) =>
      globalThis.requestAnimationFrame(() => {
        cb();
      }),
    cancelFrame: (h) => {
      globalThis.cancelAnimationFrame(h);
    },
    now: () => globalThis.performance.now(),
    createCanvas: () => globalThis.document.createElement('canvas'),
  };
}

/** Ab dieser Anzahl Display-Items nutzt `setInteracting(true)` das Zwischenbild. */
export const LodMinItems = 2000;
/** Ab dieser Anzahl Textbefehle werden Texte während der Interaktion als Balken gezeichnet. */
export const LodMinTextCommands = 200;
/**
 * Pixeldichte des Zwischenbilds im Verhältnis zum Gerät. Die Software-Rasterung ist pixelgebunden:
 * in voller Dichte hält das Nachzeichnen großer Seiten das Fenster mehrere Bilder lang an.
 */
export const LodPixelDensity = 0.5;
/** Rand des Zwischenbilds je Seite, als Anteil der Ausschnittsbreite bzw. -höhe (ADR 0075). */
export const CacheMargin = 0.25;
/** Weicht die Vergrößerung stärker ab als um diesen Faktor, wird das Zwischenbild nachgezeichnet. */
export const CacheMaxZoom = 2;
/** Mindestabstand zweier Nachzeichnungen wegen abweichender Vergrößerung. */
export const CacheRedrawIntervalMs = 150;

/** Das Zwischenbild: was es zeigt. */
interface CacheImage {
  readonly camera: Camera;
  readonly viewport: Viewport;
  readonly drawnAt: number;
}

/** Renderer der Zeichenfläche: `PageRenderer` samt Betriebsarten, die nur das Bildschirm-Backend kennt. */
export interface ScreenRenderer extends PageRenderer {
  setInteracting(on: boolean): void;
  /**
   * Objekte werden gezogen: `updateItems` zeichnet nur die betroffenen Kacheln neu (ADR 0075). `false`
   * stellt das volle Bild in richtiger Reihenfolge her.
   */
  setDragging(on: boolean): void;
  /** M15: Bildquelle setzen; trifft ein Bild ein, wird neu gezeichnet. */
  setImages(images: CanvasImages | null): void;
}

const EmptyOverlay: OverlayState = {
  selectedIds: new Set(),
  hoverId: null,
  preview: [],
  selectionBox: null,
  snapMarker: null,
};

/**
 * Bildschirm-Renderer (ADR 0007): zwei Canvas-Ebenen (Szene, Overlay), höchstens ein Frame je
 * Animationsframe, nur bei Änderung. Mausbewegung (Overlay) zeichnet die Szene nie neu.
 */
function countTexts(items: readonly DisplayItem[]): number {
  let n = 0;
  for (const item of items) for (const c of item.commands) if (c.op === 'text') n++;
  return n;
}

export function createPageRenderer(
  sceneCanvas: CanvasLike,
  overlayCanvas: CanvasLike,
  environment?: RendererEnvironment,
): ScreenRenderer {
  const env = environment ?? defaultEnvironment();
  const sceneCtxOrNull = sceneCanvas.getContext('2d');
  const overlayCtxOrNull = overlayCanvas.getContext('2d');
  if (!sceneCtxOrNull || !overlayCtxOrNull)
    throw new Error('createPageRenderer: 2D-Kontext nicht verfügbar');
  const sceneCtx: Context2DLike = sceneCtxOrNull;
  const overlayCtx: Context2DLike = overlayCtxOrNull;

  let list: PageDisplayList | null = null;
  let items: DisplayItem[] = [];
  /** Objekt-Item je Objekt (ohne Querverweis-Items; Auswahl/Hover im Overlay). */
  const byObject = new Map<EntityId, DisplayItem>();
  /**
   * Position jedes Items in `items` je Schlüssel (`displayItemKey`: Objekt-ID bzw.
   * `crossReferenceItemId`), nur bei Strukturänderung neu aufgebaut.
   */
  const indexOf = new Map<string, number>();
  let interacting = false;
  let lodActive = false;
  /** Zwischenbild der Geste; die Zeichenfläche wird einmal angelegt und wiederverwendet. */
  let cacheCanvas: CanvasLike | null = null;
  let cacheCtx: Context2DLike | null = null;
  /** `null`, sobald Inhalt, Layer, Raster, Größe oder Pixeldichte geändert sind. */
  let cache: CacheImage | null = null;
  let lodTextBars: boolean | undefined;
  let layers = new Map<EntityId, Layer>();
  let camera: Camera = { center: { x: 0, y: 0 }, scale: 0.05 };
  let viewport: Viewport = { width: 1, height: 1, devicePixelRatio: 1 };
  let viewOptions: ViewOptions = { gridVisible: false, snapEnabled: true, snapRadiusPx: 10 };
  let gridSize = 400;
  let overlay: OverlayState = EmptyOverlay;
  let sceneDirty = true;
  let overlayDirty = true;
  let dragging = false;
  /** Betroffene Kacheln seit dem letzten Bild (nur beim Ziehen, ohne fälliges volles Bild). */
  let damage: DamageRegion | null = null;
  /** Die Szene enthält stückweise gezeichnete Teile. */
  let patched = false;
  let frame: number | null = null;
  let disposed = false;
  let images: CanvasImages | null = null;
  let unsubscribeImages: (() => void) | null = null;
  const frameTimes: number[] = [];
  let stats: RenderStats = { lastFrameMs: 0, averageFrameMs: 0, drawnItems: 0, culledItems: 0 };

  const reindex = (): void => {
    byObject.clear();
    indexOf.clear();
    items.forEach((it, i) => {
      const key = displayItemKey(it);
      if (key === null || it.source.type !== 'object') return;
      if (!isCrossReferenceItem(it)) byObject.set(it.source.objectId, it);
      indexOf.set(key, i);
    });
  };
  const hasManyTexts = (): boolean => {
    lodTextBars ??= countTexts(items) >= LodMinTextCommands;
    return lodTextBars;
  };
  const applySize = (): void => {
    const vp = viewport;
    const w = Math.max(1, Math.round(vp.width * vp.devicePixelRatio));
    const h = Math.max(1, Math.round(vp.height * vp.devicePixelRatio));
    for (const c of [sceneCanvas, overlayCanvas]) {
      c.width = w;
      c.height = h;
      if (c.style) {
        c.style.width = `${String(vp.width)}px`;
        c.style.height = `${String(vp.height)}px`;
      }
    }
  };
  /** LOD ist nur aktiv, wenn Interaktion läuft und die Seite groß genug ist. */
  const syncLod = (): void => {
    const next = interacting && items.length >= LodMinItems;
    if (next === lodActive) return;
    lodActive = next;
    markScene();
  };
  /** Inhalt geändert: Zwischenbild verwerfen und neu zeichnen. */
  const invalidate = (): void => {
    cache = null;
    markScene();
  };
  const markScene = (): void => {
    sceneDirty = true;
    overlayDirty = true;
    schedule();
  };
  /**
   * Kacheln der geänderten Items sammeln; `null`, wenn ohnehin die ganze Szene fällig ist. Kamera, Größe
   * und Layer können sich bis zum Bild nicht ändern, ohne ein volles Bild auszulösen.
   */
  const openDamage = (changes: number): DamageRegion | null => {
    if (!dragging || sceneDirty || lodActive || changes > DamageMaxItems) return null;
    damage ??= new DamageRegion(camera, viewport, sceneCanvas.width, sceneCanvas.height);
    return damage;
  };
  const markOverlay = (): void => {
    overlayDirty = true;
    schedule();
  };
  function schedule(): void {
    if (disposed || frame !== null) return;
    frame = env.requestFrame(render);
  }
  const sceneParams = (cam: Camera, vp: Viewport): Parameters<typeof drawScene>[2] => ({
    camera: cam,
    viewport: vp,
    visible: cameraVisibleBox(cam, vp),
    layers,
    grid: viewOptions.gridVisible ? { size: gridSize, color: '#9aa0a6' } : null,
    images: images ?? undefined,
  });
  /** Zeichnet das Zwischenbild neu: Ausschnitt plus Rand, vereinfacht und mit gebündelten Textbalken. */
  function redrawCache(content: PageDisplayList): CacheImage | null {
    cacheCanvas ??= env.createCanvas();
    cacheCtx ??= cacheCanvas.getContext('2d');
    if (!cacheCtx) return null;
    const dpr = viewport.devicePixelRatio * LodPixelDensity;
    const w = Math.round(viewport.width * dpr * (1 + 2 * CacheMargin));
    const h = Math.round(viewport.height * dpr * (1 + 2 * CacheMargin));
    if (cacheCanvas.width !== w) cacheCanvas.width = w;
    if (cacheCanvas.height !== h) cacheCanvas.height = h;
    const vp: Viewport = { width: w / dpr, height: h / dpr, devicePixelRatio: dpr };
    const res = drawScene(
      cacheCtx,
      { ...content, items },
      {
        ...sceneParams(camera, vp),
        lod: { textBars: hasManyTexts(), solidLines: true },
        bundleBars: true,
      },
    );
    stats = { ...stats, drawnItems: res.drawnItems, culledItems: res.culledItems };
    return { camera, viewport: vp, drawnAt: env.now() };
  }
  /** Lage des Zwischenbilds auf der Szene in Gerätepixeln bei der aktuellen Kamera. */
  function placeCache(image: CacheImage): {
    x: number;
    y: number;
    width: number;
    height: number;
    zoom: number;
    covers: boolean;
  } {
    const dpr = viewport.devicePixelRatio;
    const zoom = camera.scale / image.camera.scale;
    const origin = pageToScreen(
      camera,
      viewport,
      screenToPage(image.camera, image.viewport, { x: 0, y: 0 }),
    );
    const x = origin.x * dpr;
    const y = origin.y * dpr;
    const width = image.viewport.width * dpr * zoom;
    const height = image.viewport.height * dpr * zoom;
    const covers =
      x <= 0.5 &&
      y <= 0.5 &&
      x + width >= sceneCanvas.width - 0.5 &&
      y + height >= sceneCanvas.height - 0.5;
    return { x, y, width, height, zoom, covers };
  }
  /**
   * Bild während der Geste: Zwischenbild verschoben und skaliert. Nachgezeichnet wird sofort, wenn es
   * fehlt oder den Ausschnitt nicht mehr deckt (nie ein leerer Rand), bei zu großer Abweichung der
   * Vergrößerung höchstens alle `CacheRedrawIntervalMs`.
   */
  function composite(content: PageDisplayList): void {
    let image = cache;
    let place = image ? placeCache(image) : null;
    if (
      !image ||
      !place?.covers ||
      ((place.zoom > CacheMaxZoom || place.zoom < 1 / CacheMaxZoom) &&
        env.now() - image.drawnAt >= CacheRedrawIntervalMs)
    ) {
      image = cache = redrawCache(content);
      if (!image) return;
      place = placeCache(image);
    }
    if (!cacheCanvas) return;
    sceneCtx.setTransform(1, 0, 0, 1, 0, 0);
    sceneCtx.clearRect(0, 0, sceneCanvas.width, sceneCanvas.height);
    sceneCtx.drawImage(
      cacheCanvas as unknown as CanvasImageSource,
      place.x,
      place.y,
      place.width,
      place.height,
    );
  }
  function render(): void {
    frame = null;
    if (disposed) return;
    const t0 = env.now();
    const visible = cameraVisibleBox(camera, viewport);
    if (damage !== null && damage.share > DamageMaxShare) sceneDirty = true;
    if (!sceneDirty && damage !== null && list) {
      if (!damage.empty) {
        const params = { ...sceneParams(camera, viewport), region: damage };
        const res = drawScene(sceneCtx, { ...list, items }, params);
        stats = { ...stats, drawnItems: res.drawnItems, culledItems: res.culledItems };
        patched = true;
      }
      damage = null;
    }
    if (sceneDirty) {
      damage = null;
      patched = false;
      if (list && lodActive) composite(list);
      else if (list) {
        const res = drawScene(sceneCtx, { ...list, items }, sceneParams(camera, viewport));
        stats = { ...stats, drawnItems: res.drawnItems, culledItems: res.culledItems };
      } else {
        sceneCtx.setTransform(1, 0, 0, 1, 0, 0);
        sceneCtx.clearRect(0, 0, sceneCanvas.width, sceneCanvas.height);
      }
      sceneDirty = false;
    }
    if (overlayDirty) {
      drawOverlay(overlayCtx, overlay, byObject, { camera, viewport, visible });
      overlayDirty = false;
    }
    const ms = env.now() - t0;
    frameTimes.push(ms);
    if (frameTimes.length > 60) frameTimes.shift();
    stats = {
      lastFrameMs: ms,
      averageFrameMs: frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length,
      drawnItems: stats.drawnItems,
      culledItems: stats.culledItems,
    };
  }

  return {
    setDisplayList(next): void {
      list = next;
      items = [...next.items];
      lodTextBars = undefined;
      reindex();
      syncLod();
      invalidate();
    },
    updateItems(changed, removedObjectIds): void {
      const region = openDamage(changed.length + removedObjectIds.length);
      // Schlüssel: Objekt-ID entfernt alle Items des Objekts, `crossReferenceItemId` nur das Querverweis-Item.
      if (removedObjectIds.length > 0) {
        const gone = new Set<string>(removedObjectIds);
        const before = items.length;
        items = items.filter((it) => {
          if (it.source.type !== 'object') return true;
          const key = displayItemKey(it);
          if (!gone.has(it.source.objectId) && (key === null || !gone.has(key))) return true;
          region?.add(it);
          return false;
        });
        if (items.length !== before) reindex();
      }
      /** Neue Querverweis-Items, die hinter ihr Objekt-Item gehören (einmal einsortiert). */
      const inserts = new Map<EntityId, DisplayItem>();
      for (const it of changed) {
        const key = displayItemKey(it);
        if (key === null || it.source.type !== 'object') continue;
        const id = it.source.objectId;
        const idx = indexOf.get(key);
        if (region !== null) {
          const old = idx === undefined ? undefined : items[idx];
          if (old !== undefined) region.add(old);
          region.add(it);
        }
        if (idx !== undefined) items[idx] = it;
        else if (isCrossReferenceItem(it) && indexOf.has(id)) {
          // neues Querverweis-Item direkt hinter das Objekt-Item (Zeichenreihenfolge wie Neuaufbau)
          inserts.set(id, it);
        } else {
          items.push(it);
          indexOf.set(key, items.length - 1);
        }
        if (!isCrossReferenceItem(it)) byObject.set(id, it);
      }
      if (inserts.size > 0) {
        const next: DisplayItem[] = [];
        for (const it of items) {
          next.push(it);
          if (it.source.type !== 'object' || isCrossReferenceItem(it)) continue;
          const x = inserts.get(it.source.objectId);
          if (x !== undefined) next.push(x);
        }
        items = next;
        reindex();
      }
      lodTextBars = undefined;
      syncLod();
      if (region === null) invalidate();
      else {
        cache = null;
        markOverlay();
      }
    },
    setDragging(on): void {
      if (dragging === on) return;
      dragging = on;
      if (!on && (patched || damage !== null)) markScene();
    },
    setImages(next): void {
      if (images === next) return;
      unsubscribeImages?.();
      images = next;
      unsubscribeImages = next?.subscribe(invalidate) ?? null;
      invalidate();
    },
    setInteracting(on): void {
      if (interacting === on) return;
      interacting = on;
      syncLod();
    },
    setLayers(next): void {
      layers = new Map(next.map((l) => [l.id, l]));
      invalidate();
    },
    setCamera(next): void {
      camera = next;
      markScene();
    },
    getCamera: () => camera,
    setViewport(next): void {
      viewport = next;
      applySize();
      invalidate();
    },
    setViewOptions(options, size): void {
      viewOptions = options;
      gridSize = size;
      invalidate();
    },
    setOverlay(next): void {
      overlay = next;
      markOverlay();
    },
    screenToPage: (p: Vec2) => screenToPage(camera, viewport, p),
    pageToScreen: (p: Vec2) => pageToScreen(camera, viewport, p),
    visibleBox: (): Box => cameraVisibleBox(camera, viewport),
    zoomToFit(): void {
      if (!list) return;
      camera = fitCamera(
        { minX: 0, minY: 0, maxX: list.sheetWidth, maxY: list.sheetHeight },
        viewport,
      );
      markScene();
    },
    requestRender: invalidate,
    getStats: () => stats,
    dispose(): void {
      disposed = true;
      if (frame !== null) env.cancelFrame(frame);
      frame = null;
      unsubscribeImages?.();
      unsubscribeImages = null;
      images = null;
      cache = null;
      if (cacheCanvas) cacheCanvas.width = cacheCanvas.height = 0;
    },
  };
}
