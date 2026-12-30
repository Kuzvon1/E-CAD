/** Eckgriffe eines ausgewählten Bilds: Größe ändern mit festem Seitenverhältnis (M15). Rein geometrisch. */
import { ImageLimits, type Point, type ResolvedStroke, type Vec2 } from '@ecad/core/contracts';
import type { DrawCommand } from '@ecad/core/contracts';

export interface ImageBox {
  readonly origin: Point;
  readonly width: number;
  readonly height: number;
}

/** 0 oben links, im Uhrzeigersinn. */
export type ImageCorner = 0 | 1 | 2 | 3;

const Corners: readonly ImageCorner[] = [0, 1, 2, 3];
const stroke: ResolvedStroke = { color: '#e37400', width: 25, lineType: 'solid' };

const cornerPoint = (box: ImageBox, corner: ImageCorner): Point => ({
  x: box.origin.x + (corner === 1 || corner === 2 ? box.width : 0),
  y: box.origin.y + (corner >= 2 ? box.height : 0),
});

export function hitImageCorner(box: ImageBox, page: Vec2, tolerance: number): ImageCorner | null {
  return (
    Corners.find((corner) => {
      const p = cornerPoint(box, corner);
      return Math.abs(p.x - page.x) <= tolerance && Math.abs(p.y - page.y) <= tolerance;
    }) ?? null
  );
}

/** Die gegenüberliegende Ecke bleibt; die weiter gezogene Richtung bestimmt den Faktor. */
export function resizeImageBox(box: ImageBox, corner: ImageCorner, to: Vec2): ImageBox {
  const fixed = cornerPoint(box, ((corner + 2) % 4) as ImageCorner);
  const signX = corner === 1 || corner === 2 ? 1 : -1;
  const signY = corner >= 2 ? 1 : -1;
  const factor = Math.max(
    (signX * (to.x - fixed.x)) / box.width,
    (signY * (to.y - fixed.y)) / box.height,
    ImageLimits.minEdge / Math.min(box.width, box.height),
  );
  const width = Math.round(box.width * factor);
  const height = Math.round(box.height * factor);
  return {
    origin: { x: signX > 0 ? fixed.x : fixed.x - width, y: signY > 0 ? fixed.y : fixed.y - height },
    width,
    height,
  };
}

/** Kleine Quadrate an den Ecken, `size` = Kantenlänge in Seitenmaß. */
export function imageGripCommands(box: ImageBox, size: number): DrawCommand[] {
  const half = Math.round(size / 2);
  return Corners.map((corner) => {
    const p = cornerPoint(box, corner);
    return {
      op: 'rect' as const,
      x: p.x - half,
      y: p.y - half,
      width: 2 * half,
      height: 2 * half,
      stroke,
      fill: null,
    };
  });
}
