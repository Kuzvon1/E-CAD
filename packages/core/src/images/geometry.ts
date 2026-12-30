/** Rechteck und Lage von Bildern (M15, ADR 0094): erst waagerecht spiegeln, dann im Uhrzeigersinn drehen. */
import type { ImageOrientation, ImagePlacement } from '../contracts/images';
import type { Point } from '../contracts/geometry';

export function imageCorners(p: Pick<ImagePlacement, 'origin' | 'width' | 'height'>): Point[] {
  const { x, y } = p.origin;
  return [
    { x, y },
    { x: x + p.width, y },
    { x: x + p.width, y: y + p.height },
    { x, y: y + p.height },
  ];
}

const quarter = (n: number): ImageOrientation['quarterTurns'] =>
  (((n % 4) + 4) % 4) as ImageOrientation['quarterTurns'];

/** Lage nach einer weiteren Vierteldrehung im Uhrzeigersinn. */
export function rotateOrientation(o: ImageOrientation): ImageOrientation {
  return { quarterTurns: quarter(o.quarterTurns + 1), mirrored: o.mirrored };
}

/** Lage nach Spiegeln an einer senkrechten bzw. waagerechten Achse des Blatts. */
export function mirrorOrientation(
  o: ImageOrientation,
  axis: 'vertical' | 'horizontal',
): ImageOrientation {
  return {
    quarterTurns: quarter((axis === 'vertical' ? 0 : 2) - o.quarterTurns),
    mirrored: !o.mirrored,
  };
}
