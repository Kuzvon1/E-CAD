/**
 * Maße aus dem Bildkopf, ohne zu entschlüsseln (M15, ADR 0094). Vor jeder Übergabe an den Browser: Eine fremde
 * Projekt- oder Makrodatei kann Daten tragen, deren Kopf viel größere Maße nennt als der Verweis.
 */
import { ImageLimits, type ImageAsset } from '../contracts/images';
import { sniffImageFormat } from './files';

export interface ImageHeaderSize {
  readonly width: number;
  readonly height: number;
}

const u16 = (b: Uint8Array, at: number): number => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u32 = (b: Uint8Array, at: number): number => u16(b, at) * 65_536 + u16(b, at + 2);

function pngSize(bytes: Uint8Array): ImageHeaderSize | null {
  // Signatur, Länge, „IHDR“: Der Kopf steht immer als Erstes.
  const header = bytes.length >= 24 && String.fromCharCode(...bytes.subarray(12, 16)) === 'IHDR';
  return header ? { width: u32(bytes, 16), height: u32(bytes, 20) } : null;
}

/** SOF0 bis SOF15 ohne DHT (C4), JPG (C8) und DAC (CC). */
const isFrame = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

function jpegSize(bytes: Uint8Array): ImageHeaderSize | null {
  let at = 2;
  while (bytes[at] === 0xff) {
    while (bytes[at + 1] === 0xff) at++;
    const marker = bytes[at + 1];
    if (marker === undefined || marker === 0xda || marker === 0xd9) return null;
    if (isFrame(marker)) {
      return at + 9 <= bytes.length
        ? { width: u16(bytes, at + 7), height: u16(bytes, at + 5) }
        : null;
    }
    const length = u16(bytes, at + 2);
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

/** `null`: weder PNG noch JPEG mit lesbarem Kopf. */
export function imageHeaderSize(bytes: Uint8Array): ImageHeaderSize | null {
  const format = sniffImageFormat(bytes);
  if (format === null) return null;
  return format === 'png' ? pngSize(bytes) : jpegSize(bytes);
}

/** Kopf lesbar, gleich dem Verweis und innerhalb der Grenzen: nur dann darf entschlüsselt werden. */
export function imageHeaderFits({ ref, bytes }: ImageAsset): boolean {
  const size = imageHeaderSize(bytes);
  return (
    size !== null &&
    size.width === ref.pixelWidth &&
    size.height === ref.pixelHeight &&
    size.width <= ImageLimits.maxEdgePixels &&
    size.height <= ImageLimits.maxEdgePixels &&
    size.width * size.height <= ImageLimits.maxPixels
  );
}
