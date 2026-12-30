import type {
  Box,
  Camera,
  DisplayItem,
  EntityId,
  Layer,
  OverlayState,
  PageDisplayList,
  Viewport,
} from '@ecad/core';
import { isCrossReferenceItem } from '../scene/crossReference';
import type { Context2DLike } from './context';
import type { DamageRegion } from './damage';
import type { CanvasImages } from './images';
import { CommandPainter, applyCameraTransform, boxesIntersect } from './painter';

export const GridMinSpacingPx = 8;

export interface SceneDrawParams {
  readonly camera: Camera;
  readonly viewport: Viewport;
  readonly visible: Box;
  readonly layers: ReadonlyMap<EntityId, Layer>;
  readonly grid: { readonly size: number; readonly color: string } | null;
  /** Interaktions-LOD (nur Bildschirm-Backend, nie die Display-Liste). */
  readonly lod?: { readonly textBars: boolean; readonly solidLines: boolean } | undefined;
  /** Textbalken gebündelt zeichnen (ADR 0075): nur für das Zwischenbild während einer Geste. */
  readonly bundleBars?: boolean | undefined;
  /** Nur diese Kacheln neu zeichnen, der Rest bleibt stehen (Ziehen, ADR 0075). */
  readonly region?: DamageRegion | undefined;
  /** M15: Bildquelle. */
  readonly images?: CanvasImages | undefined;
}

export interface SceneDrawResult {
  readonly drawnItems: number;
  readonly culledItems: number;
  readonly strokeCalls: number;
  readonly fillCalls: number;
  readonly textCalls: number;
  readonly barCalls: number;
}

/** Raster-Vielfaches: kleinste ganze Zahl k, sodass `size · k · scale ≥ 8 px`. */
export function gridStep(size: number, scale: number): number {
  const k = Math.ceil(GridMinSpacingPx / (size * scale));
  return size * Math.max(1, k);
}

function drawGrid(
  ctx: Context2DLike,
  params: SceneDrawParams,
  sheet: { width: number; height: number },
): void {
  if (!params.grid) return;
  const step = gridStep(params.grid.size, params.camera.scale);
  const v = params.visible;
  const x0 = Math.max(0, Math.ceil(v.minX / step) * step);
  const y0 = Math.max(0, Math.ceil(v.minY / step) * step);
  const x1 = Math.min(sheet.width, v.maxX);
  const y1 = Math.min(sheet.height, v.maxY);
  const dot = 1 / (params.camera.scale * params.viewport.devicePixelRatio);
  ctx.fillStyle = params.grid.color;
  ctx.beginPath();
  for (let x = x0; x <= x1; x += step) {
    for (let y = y0; y <= y1; y += step) ctx.rect(x - dot / 2, y - dot / 2, dot, dot);
  }
  ctx.fill();
}

/** Zeichnet die Szene: Blatt, Raster, Items (kulliert, gestapelt). Layer-Filter für Bildschirm. */
export function drawScene(
  ctx: Context2DLike,
  list: PageDisplayList,
  params: SceneDrawParams,
): SceneDrawResult {
  const { camera, viewport, region } = params;
  if (region !== undefined) {
    ctx.save();
    region.clipAndClear(ctx);
  } else {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(
      0,
      0,
      viewport.width * viewport.devicePixelRatio,
      viewport.height * viewport.devicePixelRatio,
    );
  }
  const gridParams = region === undefined ? params : { ...params, visible: region.bounds() };
  applyCameraTransform(ctx, camera, viewport);
  const painter = new CommandPainter(ctx, {
    camera,
    viewport,
    textBars: params.lod?.textBars,
    solidLines: params.lod?.solidLines,
    bundleBars: params.bundleBars,
    images: params.images,
  });
  if (region === undefined) params.images?.beginFrame?.();
  let drawn = 0;
  let culled = 0;
  let gridDone = false;
  const sheet = { width: list.sheetWidth, height: list.sheetHeight };
  /** Objekte, deren Layer ausgeblendet ist: ihr Querverweis-Item (direkt dahinter) entfällt mit. */
  let hiddenObjects: Set<EntityId> | null = null;
  for (const item of list.items) {
    if (item.source.type !== 'sheet' && !gridDone) {
      painter.flush();
      drawGrid(ctx, gridParams, sheet);
      gridDone = true;
    }
    if (item.layerId !== null && params.layers.get(item.layerId)?.visible === false) {
      if (item.source.type === 'object' && !isCrossReferenceItem(item)) {
        (hiddenObjects ??= new Set()).add(item.source.objectId);
      }
      culled++;
      continue;
    }
    if (
      hiddenObjects !== null &&
      item.source.type === 'object' &&
      isCrossReferenceItem(item) &&
      hiddenObjects.has(item.source.objectId)
    ) {
      culled++;
      continue;
    }
    if (region === undefined ? !boxesIntersect(item.bounds, params.visible) : !region.hits(item)) {
      culled++;
      continue;
    }
    for (const c of item.commands) painter.draw(c);
    drawn++;
  }
  painter.finish();
  if (!gridDone) drawGrid(ctx, gridParams, sheet);
  if (region !== undefined) ctx.restore();
  return {
    drawnItems: drawn,
    culledItems: culled,
    strokeCalls: painter.strokeCalls,
    fillCalls: painter.fillCalls,
    textCalls: painter.textCalls,
    barCalls: painter.barCalls,
  };
}

export const OverlayColors = {
  selection: '#1a73e8',
  hover: '#7fb2f0',
  insideBox: '#1a73e8',
  intersectBox: '#2e9d4a',
  snap: '#d93025',
  preview: '#e37400',
  connection: '#d93025',
  /** M3: hervorgehobenes Netz. */
  netHighlight: '#e8710a',
  /** M3: offene Anschlüsse/Leitungsenden. */
  openEnd: '#d93025',
  /** M3: Markierung der Regelprüfung je Schwere. */
  ruleError: '#d93025',
  ruleWarning: '#f29900',
  ruleInfo: '#1a73e8',
  /** M4: Klickbereich eines Querverweisziels unter dem Mauszeiger. */
  crossReferenceHover: '#1a73e8',
  /** M4: Sprungziel nach „Querverweis folgen“. */
  jumpMarker: '#e8710a',
} as const;

/** Bildschirmgrößen der M3-Overlay-Marken in CSS-Pixeln. */
export const OverlayMarkerPx = {
  /** Halbe Kantenlänge des Kreuzes für offene Enden. */
  openEnd: 4,
  /** Radius der Netzpunkte. */
  netPoint: 3,
  /** Radius des Rings der Regelmarke. */
  rule: 12,
  /** Zusätzliche Strichbreite der Netz-Hervorhebung (Gerätepixel). */
  netExtraWidth: 2,
  /** M4: Abstand des Hover-Rahmens um den Klickbereich eines Querverweises. */
  crossReferenceHoverPad: 2,
  /** M4: Abstand des Sprungmarkers um den Hüllkörper des Ziels. */
  jumpMarkerPad: 6,
} as const;

/**
 * Zeichnet das Overlay (Netz-Hervorhebung, Auswahl, Hover, Vorschau, Auswahlrahmen, Anschlussmarken,
 * offene Enden, Regelmarke, Fangmarke). Nur Bildschirm, nie gedruckt.
 */
export function drawOverlay(
  ctx: Context2DLike,
  overlay: OverlayState,
  itemsByObject: ReadonlyMap<EntityId, DisplayItem>,
  params: Pick<SceneDrawParams, 'camera' | 'viewport' | 'visible'>,
): void {
  const { camera, viewport } = params;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(
    0,
    0,
    viewport.width * viewport.devicePixelRatio,
    viewport.height * viewport.devicePixelRatio,
  );
  applyCameraTransform(ctx, camera, viewport);

  const paint = (ids: Iterable<EntityId>, color: string, extra: number): void => {
    const p = new CommandPainter(ctx, {
      camera,
      viewport,
      colorOverride: color,
      extraWidthPx: extra,
    });
    for (const id of ids) {
      const item = itemsByObject.get(id);
      if (!item || !boxesIntersect(item.bounds, params.visible)) continue;
      for (const c of item.commands) p.draw(c);
    }
    p.flush();
  };
  const css = 1 / camera.scale;
  const px = css / viewport.devicePixelRatio;
  const net = overlay.netHighlight;
  if (net !== undefined) {
    paint(net.objectIds, OverlayColors.netHighlight, OverlayMarkerPx.netExtraWidth);
    if (net.points.length > 0) {
      const rad = OverlayMarkerPx.netPoint * css;
      ctx.fillStyle = OverlayColors.netHighlight;
      ctx.beginPath();
      for (const m of net.points) {
        ctx.moveTo(m.x + rad, m.y);
        ctx.arc(m.x, m.y, rad, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }
  if (overlay.hoverId !== null && !overlay.selectedIds.has(overlay.hoverId)) {
    paint([overlay.hoverId], OverlayColors.hover, 1);
  }
  paint(overlay.selectedIds, OverlayColors.selection, 1);

  if (overlay.preview.length > 0) {
    const p = new CommandPainter(ctx, { camera, viewport, colorOverride: OverlayColors.preview });
    for (const c of overlay.preview) p.draw(c);
    p.flush();
  }

  if (overlay.selectionBox) {
    const { box, mode } = overlay.selectionBox;
    const color = mode === 'inside' ? OverlayColors.insideBox : OverlayColors.intersectBox;
    ctx.lineWidth = px;
    ctx.strokeStyle = color;
    ctx.setLineDash(mode === 'intersect' ? [4 * css, 4 * css] : []);
    ctx.beginPath();
    ctx.rect(box.minX, box.minY, box.maxX - box.minX, box.maxY - box.minY);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (overlay.connectionMarkers !== undefined && overlay.connectionMarkers.length > 0) {
    // Bildschirmgröße fest: Radius 4 px
    const rad = 4 * css;
    ctx.lineWidth = px * 1.5;
    ctx.strokeStyle = OverlayColors.connection;
    ctx.setLineDash([]);
    ctx.beginPath();
    for (const m of overlay.connectionMarkers) {
      ctx.moveTo(m.x + rad, m.y);
      ctx.arc(m.x, m.y, rad, 0, Math.PI * 2);
    }
    ctx.stroke();
  }
  if (overlay.openEndMarkers !== undefined && overlay.openEndMarkers.length > 0) {
    // Kreuz fester Bildschirmgröße
    const s = OverlayMarkerPx.openEnd * css;
    ctx.lineWidth = px * 1.5;
    ctx.strokeStyle = OverlayColors.openEnd;
    ctx.setLineDash([]);
    ctx.beginPath();
    for (const m of overlay.openEndMarkers) {
      ctx.moveTo(m.x - s, m.y - s);
      ctx.lineTo(m.x + s, m.y + s);
      ctx.moveTo(m.x - s, m.y + s);
      ctx.lineTo(m.x + s, m.y - s);
    }
    ctx.stroke();
  }
  if (overlay.ruleMarker !== undefined) {
    const { point, severity } = overlay.ruleMarker;
    const rad = OverlayMarkerPx.rule * css;
    ctx.lineWidth = px * 2;
    ctx.strokeStyle =
      severity === 'error'
        ? OverlayColors.ruleError
        : severity === 'warning'
          ? OverlayColors.ruleWarning
          : OverlayColors.ruleInfo;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(point.x + rad, point.y);
    ctx.arc(point.x, point.y, rad, 0, Math.PI * 2);
    ctx.moveTo(point.x + rad * 0.5, point.y);
    ctx.arc(point.x, point.y, rad * 0.5, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (overlay.crossReferenceHover !== undefined) {
    // Rahmen (1 px) plus Unterstreichung (2 px) des Klickbereichs: „Doppelklick springt“
    const b = overlay.crossReferenceHover;
    const pad = OverlayMarkerPx.crossReferenceHoverPad * css;
    ctx.strokeStyle = OverlayColors.crossReferenceHover;
    ctx.setLineDash([]);
    ctx.lineWidth = px;
    ctx.beginPath();
    ctx.rect(b.minX - pad, b.minY - pad, b.maxX - b.minX + 2 * pad, b.maxY - b.minY + 2 * pad);
    ctx.stroke();
    ctx.lineWidth = px * 2;
    ctx.beginPath();
    ctx.moveTo(b.minX - pad, b.maxY + pad);
    ctx.lineTo(b.maxX + pad, b.maxY + pad);
    ctx.stroke();
  }
  if (overlay.jumpMarker !== undefined) {
    // kräftiger Rahmen um das Sprungziel (Aufrufer entfernt ihn nach ≈ 1 s)
    const b = overlay.jumpMarker;
    const pad = OverlayMarkerPx.jumpMarkerPad * css;
    ctx.strokeStyle = OverlayColors.jumpMarker;
    ctx.lineWidth = px * 3;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.rect(b.minX - pad, b.minY - pad, b.maxX - b.minX + 2 * pad, b.maxY - b.minY + 2 * pad);
    ctx.stroke();
  }
  if (overlay.snapMarker) {
    const { point } = overlay.snapMarker;
    const s = 5 * css;
    ctx.lineWidth = px * 1.5;
    ctx.strokeStyle = OverlayColors.snap;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.rect(point.x - s, point.y - s, 2 * s, 2 * s);
    ctx.moveTo(point.x - s, point.y);
    ctx.lineTo(point.x + s, point.y);
    ctx.moveTo(point.x, point.y - s);
    ctx.lineTo(point.x, point.y + s);
    ctx.stroke();
  }
}
