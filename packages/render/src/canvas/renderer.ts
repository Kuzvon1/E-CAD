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
export function createPageRenderer(
  sceneCanvas: CanvasLike,
  overlayCanvas: CanvasLike,
  environment?: RendererEnvironment,
): PageRenderer {
  const env = environment ?? defaultEnvironment();
  const sceneCtxOrNull = sceneCanvas.getContext('2d');
  const overlayCtxOrNull = overlayCanvas.getContext('2d');
  if (!sceneCtxOrNull || !overlayCtxOrNull)
    throw new Error('createPageRenderer: 2D-Kontext nicht verfügbar');
  const sceneCtx: Context2DLike = sceneCtxOrNull;
  const overlayCtx: Context2DLike = overlayCtxOrNull;

  let list: PageDisplayList | null = null;
  let items: DisplayItem[] = [];
  const byObject = new Map<EntityId, DisplayItem>();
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
    for (const it of items) if (it.source.type === 'object') byObject.set(it.source.objectId, it);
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
    const visible = cameraVisibleBox(camera, viewport);
    let drawn = stats.drawnItems;
    let culled = stats.culledItems;
    if (sceneDirty) {
      if (list) {
        const res = drawScene(
          sceneCtx,
          { ...list, items },
          {
            camera,
            viewport,
            visible,
            layers,
            grid: viewOptions.gridVisible ? { size: gridSize, color: '#9aa0a6' } : null,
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
      drawOverlay(overlayCtx, overlay, byObject, { camera, viewport, visible });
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
      reindex();
      markScene();
    },
    updateItems(changed, removedObjectIds): void {
      if (removedObjectIds.length > 0) {
        const gone = new Set(removedObjectIds);
        items = items.filter((it) => it.source.type !== 'object' || !gone.has(it.source.objectId));
      }
      for (const it of changed) {
        if (it.source.type !== 'object') continue;
        const old = byObject.get(it.source.objectId);
        const idx = old ? items.indexOf(old) : -1;
        if (idx >= 0) items[idx] = it;
        else items.push(it);
      }
      reindex();
      markScene();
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
      const w = Math.max(1, Math.round(next.width * next.devicePixelRatio));
      const h = Math.max(1, Math.round(next.height * next.devicePixelRatio));
      for (const c of [sceneCanvas, overlayCanvas]) {
        c.width = w;
        c.height = h;
        if (c.style) {
          c.style.width = `${String(next.width)}px`;
          c.style.height = `${String(next.height)}px`;
        }
      }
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
