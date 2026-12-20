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
import { drawOverlay, drawScene } from './draw';

/** Austauschbare Umgebung (Tests ersetzen Animationsframe und Uhr). */
export interface RendererEnvironment {
  readonly requestFrame: (callback: () => void) => number;
  readonly cancelFrame: (handle: number) => void;
  readonly now: () => number;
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
  };
}

/** Ab dieser Anzahl Display-Items vereinfacht `setInteracting(true)` die Darstellung. */
export const LodMinItems = 2000;
/** Ab dieser Anzahl Textbefehle werden Texte während der Interaktion als Balken gezeichnet. */
export const LodMinTextCommands = 200;
/** Faktor auf das Gerätepixelverhältnis während der Interaktion (Software-Rasterung ist pixelgebunden). */
export const LodPixelDensity = 0.5;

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
): PageRenderer & { setInteracting(on: boolean): void } {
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
  let lodTextBars: boolean | undefined;
  let layers = new Map<EntityId, Layer>();
  let camera: Camera = { center: { x: 0, y: 0 }, scale: 0.05 };
  let viewport: Viewport = { width: 1, height: 1, devicePixelRatio: 1 };
  let viewOptions: ViewOptions = { gridVisible: false, snapEnabled: true, snapRadiusPx: 10 };
  let gridSize = 400;
  let overlay: OverlayState = EmptyOverlay;
  let sceneDirty = true;
  let overlayDirty = true;
  let frame: number | null = null;
  let disposed = false;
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
  const effectiveViewport = (): Viewport =>
    lodActive
      ? { ...viewport, devicePixelRatio: viewport.devicePixelRatio * LodPixelDensity }
      : viewport;
  const applySize = (): void => {
    const vp = effectiveViewport();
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
    applySize();
    markScene();
  };
  const markScene = (): void => {
    sceneDirty = true;
    overlayDirty = true;
    schedule();
  };
  const markOverlay = (): void => {
    overlayDirty = true;
    schedule();
  };
  function schedule(): void {
    if (disposed || frame !== null) return;
    frame = env.requestFrame(render);
  }
  function render(): void {
    frame = null;
    if (disposed) return;
    const t0 = env.now();
    const vp = effectiveViewport();
    const visible = cameraVisibleBox(camera, vp);
    let drawn = stats.drawnItems;
    let culled = stats.culledItems;
    if (sceneDirty) {
      if (list) {
        const res = drawScene(
          sceneCtx,
          { ...list, items },
          {
            camera,
            viewport: vp,
            visible,
            layers,
            grid: viewOptions.gridVisible ? { size: gridSize, color: '#9aa0a6' } : null,
            lod: lodActive ? { textBars: hasManyTexts(), solidLines: true } : undefined,
          },
        );
        drawn = res.drawnItems;
        culled = res.culledItems;
      } else {
        sceneCtx.setTransform(1, 0, 0, 1, 0, 0);
        sceneCtx.clearRect(0, 0, sceneCanvas.width, sceneCanvas.height);
      }
      sceneDirty = false;
    }
    if (overlayDirty) {
      drawOverlay(overlayCtx, overlay, byObject, { camera, viewport: vp, visible });
      overlayDirty = false;
    }
    const ms = env.now() - t0;
    frameTimes.push(ms);
    if (frameTimes.length > 60) frameTimes.shift();
    stats = {
      lastFrameMs: ms,
      averageFrameMs: frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length,
      drawnItems: drawn,
      culledItems: culled,
    };
  }

  return {
    setDisplayList(next): void {
      list = next;
      items = [...next.items];
      lodTextBars = undefined;
      reindex();
      syncLod();
      markScene();
    },
    updateItems(changed, removedObjectIds): void {
      // Schlüssel: Objekt-ID entfernt alle Items des Objekts, `crossReferenceItemId` nur das Querverweis-Item.
      if (removedObjectIds.length > 0) {
        const gone = new Set<string>(removedObjectIds);
        const before = items.length;
        items = items.filter((it) => {
          if (it.source.type !== 'object') return true;
          if (gone.has(it.source.objectId)) return false;
          const key = displayItemKey(it);
          return key === null || !gone.has(key);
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
      markScene();
    },
    setInteracting(on): void {
      if (interacting === on) return;
      interacting = on;
      syncLod();
    },
    setLayers(next): void {
      layers = new Map(next.map((l) => [l.id, l]));
      markScene();
    },
    setCamera(next): void {
      camera = next;
      markScene();
    },
    getCamera: () => camera,
    setViewport(next): void {
      viewport = next;
      applySize();
      markScene();
    },
    setViewOptions(options, size): void {
      viewOptions = options;
      gridSize = size;
      markScene();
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
    requestRender: markScene,
    getStats: () => stats,
    dispose(): void {
      disposed = true;
      if (frame !== null) env.cancelFrame(frame);
      frame = null;
    },
  };
}
