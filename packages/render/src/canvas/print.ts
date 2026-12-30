import type { DisplayItem } from '@ecad/core';
import type { Context2DLike } from './context';
import type { CanvasImages } from './images';
import { CommandPainter } from './painter';

/**
 * Zeichnet Items ohne Kamera, Culling und LOD (ADR 0051): Bildexport und Vorschaubilder. `scale` = Pixel
 * je 1/100 mm; der Ursprung des Blatts liegt links oben.
 */
export function paintItems(
  ctx: Context2DLike,
  items: readonly DisplayItem[],
  scale: number,
  colorOverride?: string,
  /** M15: Bildquelle. Für den Export vorher `preload` abwarten, sonst bleiben graue Plätze. */
  images?: CanvasImages,
): void {
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const painter = new CommandPainter(ctx, {
    camera: { center: { x: 0, y: 0 }, scale },
    viewport: { width: 1, height: 1, devicePixelRatio: 1 },
    colorOverride,
    exactText: true,
    images,
  });
  for (const item of items) for (const command of item.commands) painter.draw(command);
  painter.flush();
}
