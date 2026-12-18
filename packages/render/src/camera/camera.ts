import type { Box, Camera, Vec2, Viewport } from '@ecad/core';
import { CameraLimits } from '@ecad/core';

/** Skala in die Grenzen aus `CameraLimits` zwingen. */
export function clampScale(scale: number): number {
  return Math.min(CameraLimits.maxScale, Math.max(CameraLimits.minScale, scale));
}

/** Bildschirm (CSS-Pixel im Viewport) → Seite. */
export function screenToPage(
  camera: Camera,
  viewport: Pick<Viewport, 'width' | 'height'>,
  p: Vec2,
): Vec2 {
  return {
    x: camera.center.x + (p.x - viewport.width / 2) / camera.scale,
    y: camera.center.y + (p.y - viewport.height / 2) / camera.scale,
  };
}

/** Seite → Bildschirm (CSS-Pixel). */
export function pageToScreen(
  camera: Camera,
  viewport: Pick<Viewport, 'width' | 'height'>,
  p: Vec2,
): Vec2 {
  return {
    x: (p.x - camera.center.x) * camera.scale + viewport.width / 2,
    y: (p.y - camera.center.y) * camera.scale + viewport.height / 2,
  };
}

/** Sichtbarer Seitenbereich. */
export function visibleBox(camera: Camera, viewport: Pick<Viewport, 'width' | 'height'>): Box {
  const hw = viewport.width / 2 / camera.scale;
  const hh = viewport.height / 2 / camera.scale;
  return {
    minX: camera.center.x - hw,
    minY: camera.center.y - hh,
    maxX: camera.center.x + hw,
    maxY: camera.center.y + hh,
  };
}

/** Zoomt um `factor` (> 1 = hinein) und hält den Seitenpunkt unter `cursor` (Bildschirm) fest. */
export function zoomAt(
  camera: Camera,
  viewport: Pick<Viewport, 'width' | 'height'>,
  cursor: Vec2,
  factor: number,
): Camera {
  const scale = clampScale(camera.scale * factor);
  const anchor = screenToPage(camera, viewport, cursor);
  return {
    scale,
    center: {
      x: anchor.x - (cursor.x - viewport.width / 2) / scale,
      y: anchor.y - (cursor.y - viewport.height / 2) / scale,
    },
  };
}

/** Mausradschritte (positiv = hinein) → Zoomfaktor `wheelZoomFactor ^ steps`. */
export function wheelFactor(steps: number): number {
  return Math.pow(CameraLimits.wheelZoomFactor, steps);
}

/** Verschiebt die Ansicht um eine Mausbewegung in Bildschirmpixeln (Inhalt folgt der Maus). */
export function panBy(camera: Camera, dxPx: number, dyPx: number): Camera {
  return {
    scale: camera.scale,
    center: { x: camera.center.x - dxPx / camera.scale, y: camera.center.y - dyPx / camera.scale },
  };
}

/** Kamera, die `box` mit Rand `marginPx` vollständig zeigt (zentriert). */
export function zoomToFit(
  box: Box,
  viewport: Pick<Viewport, 'width' | 'height'>,
  marginPx = 16,
): Camera {
  const w = Math.max(1, box.maxX - box.minX);
  const h = Math.max(1, box.maxY - box.minY);
  const availW = Math.max(1, viewport.width - 2 * marginPx);
  const availH = Math.max(1, viewport.height - 2 * marginPx);
  return {
    scale: clampScale(Math.min(availW / w, availH / h)),
    center: { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 },
  };
}
