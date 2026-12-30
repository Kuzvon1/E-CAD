/** Gemeinsames der Bildleser (M15, ADR 0094): Fehler, Prüfsummen, EXIF-Drehung. */
import type { ImageErrorReason, ImageOrientation } from '@ecad/core';
import { ImageLimits } from '@ecad/core';

export class ImageFailure extends Error {
  constructor(
    readonly reason: ImageErrorReason,
    message: string,
  ) {
    super(message);
  }
}

export function fail(reason: ImageErrorReason, message: string): never {
  throw new ImageFailure(reason, message);
}

export function corrupt(message: string): never {
  return fail('imageCorrupt', message);
}

export function checkDimensions(width: number, height: number): void {
  if (width < 1 || height < 1) corrupt('image has no size');
  if (width > ImageLimits.maxEdgePixels || height > ImageLimits.maxEdgePixels) {
    fail('imageTooManyPixels', `edge above ${ImageLimits.maxEdgePixels} pixels`);
  }
  if (width * height > ImageLimits.maxPixels) {
    fail('imageTooManyPixels', `more than ${ImageLimits.maxPixels} pixels`);
  }
}

/** Adler-32 (Abschluss eines zlib-Stroms). */
export function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let at = 0; at < data.length;) {
    const end = Math.min(data.length, at + 5_552);
    for (; at < end; at++) {
      a += data[at] ?? 0;
      b += a;
    }
    a %= 65_521;
    b %= 65_521;
  }
  return b * 65_536 + a;
}

export const u16 = (b: Uint8Array, at: number): number => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
export const u32 = (b: Uint8Array, at: number): number => u16(b, at) * 65_536 + u16(b, at + 2);

export const NoOrientation: ImageOrientation = { quarterTurns: 0, mirrored: false };

/** EXIF-Werte 1 bis 8 als „erst waagerecht spiegeln, dann im Uhrzeigersinn drehen“. */
const Orientations: readonly ImageOrientation[] = [
  NoOrientation,
  { quarterTurns: 0, mirrored: true },
  { quarterTurns: 2, mirrored: false },
  { quarterTurns: 2, mirrored: true },
  { quarterTurns: 3, mirrored: true },
  { quarterTurns: 1, mirrored: false },
  { quarterTurns: 1, mirrored: true },
  { quarterTurns: 3, mirrored: false },
];

/**
 * Drehung aus einem TIFF-Block (EXIF, Tag 0x0112 im ersten Verzeichnis). Alles Fehlerhafte ergibt „keine Drehung“:
 * Die Angaben werden ohnehin verworfen und machen das Bild nicht unbrauchbar.
 */
export function exifOrientation(tiff: Uint8Array): ImageOrientation {
  const little = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!little && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return NoOrientation;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const short = (at: number): number => view.getUint16(at, little);
  if (tiff.length < 8 || short(2) !== 42) return NoOrientation;
  const ifd = view.getUint32(4, little);
  if (ifd + 2 > tiff.length) return NoOrientation;
  const count = short(ifd);
  for (let i = 0; i < count; i++) {
    const at = ifd + 2 + i * 12;
    if (at + 12 > tiff.length) break;
    if (short(at) !== 0x0112) continue;
    if (short(at + 2) !== 3 || view.getUint32(at + 4, little) !== 1) break;
    return Orientations[short(at + 8) - 1] ?? NoOrientation;
  }
  return NoOrientation;
}
