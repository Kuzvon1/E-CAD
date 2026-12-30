/** Größe eines neu eingesetzten Bilds auf dem Blatt (1/100 mm), Seitenverhältnis wie die Datei. */
import { ImageLimits, type ImageRef } from '@ecad/core/contracts';

/** Natürliche Größe bei dieser Auflösung, höchstens `maxEdge`. */
const NaturalDpi = 150;
const DefaultMaxEdge = 8_000;

export function defaultImageSize(
  ref: ImageRef,
  quarterTurns: number,
  limit: { readonly width: number; readonly height: number } = {
    width: DefaultMaxEdge,
    height: DefaultMaxEdge,
  },
): { readonly width: number; readonly height: number } {
  const turned = quarterTurns % 2 === 1;
  const perPixel = 2540 / NaturalDpi;
  const width = (turned ? ref.pixelHeight : ref.pixelWidth) * perPixel;
  const height = (turned ? ref.pixelWidth : ref.pixelHeight) * perPixel;
  const factor = Math.min(1, limit.width / width, limit.height / height);
  return {
    width: Math.max(ImageLimits.minEdge, Math.round(width * factor)),
    height: Math.max(ImageLimits.minEdge, Math.round(height * factor)),
  };
}
