/** PNG: streng zerlegen, bereinigt zusammensetzen, Bildpunkte entpackt liefern (M15, ADR 0094). */
import type { ImageOrientation } from '@ecad/core';
import { ImageLimits } from '@ecad/core';
import { ByteBuilder } from '../bytes';
import { crc32 } from '../import/zip';
import {
  NoOrientation,
  adler32,
  checkDimensions,
  corrupt,
  exifOrientation,
  fail,
  u32,
} from './common';

export interface PngImage {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  /** 0 Grau, 2 RGB, 3 Palette, 4 Grau+Alpha, 6 RGB+Alpha. */
  readonly colorType: number;
  readonly interlaced: boolean;
  readonly header: Uint8Array;
  readonly palette: Uint8Array | null;
  readonly transparency: Uint8Array | null;
  /** Alle IDAT-Daten zusammenhängend (ein zlib-Strom). */
  readonly data: Uint8Array;
  readonly orientation: ImageOrientation;
}

export const PngChannels: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const Depths: Readonly<Record<number, readonly number[]>> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};

export const PngSignature = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

/** Zerlegt eine PNG-Datei; wirft `ImageFailure`. Entpackt nichts. */
export function parsePng(bytes: Uint8Array): PngImage {
  let at = PngSignature.length;
  let header: Uint8Array | null = null;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  let orientation = NoOrientation;
  const data: Uint8Array[] = [];
  let dataClosed = false;
  let ended = false;
  while (!ended) {
    if (at + 12 > bytes.length) corrupt('png is truncated');
    const length = u32(bytes, at);
    if (length > bytes.length - at - 12) corrupt('png chunk exceeds the file');
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (!/^[A-Za-z]{4}$/.test(type)) corrupt('png chunk type');
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (crc32(bytes.subarray(at + 4, at + 8 + length)) !== u32(bytes, at + 8 + length)) {
      corrupt(`png checksum of ${type}`);
    }
    at += 12 + length;
    if ((header === null) !== (type === 'IHDR')) corrupt('png header must come first, once');
    if (data.length > 0 && type !== 'IDAT') dataClosed = true;
    switch (type) {
      case 'IHDR':
        if (length !== 13) corrupt('png header length');
        header = body;
        break;
      case 'PLTE':
        if (palette !== null || data.length > 0 || transparency !== null) corrupt('png palette');
        if (length === 0 || length % 3 !== 0 || length > 768) corrupt('png palette length');
        palette = body;
        break;
      case 'tRNS':
        if (transparency !== null || data.length > 0) corrupt('png transparency');
        transparency = body;
        break;
      case 'IDAT':
        if (dataClosed) corrupt('png image data is not contiguous');
        data.push(body);
        break;
      case 'IEND':
        if (length !== 0) corrupt('png end chunk');
        ended = true;
        break;
      case 'eXIf':
        orientation = exifOrientation(body);
        break;
      default:
        // Großer Anfangsbuchstabe = für die Darstellung nötig.
        if (type.charCodeAt(0) < 0x61) fail('imageNotSupported', `png chunk ${type}`);
    }
  }
  if (header === null || data.length === 0) return corrupt('png without image data');

  const width = u32(header, 0);
  const height = u32(header, 4);
  checkDimensions(width, height);
  const depth = header[8] ?? 0;
  const colorType = header[9] ?? 0;
  if (!Depths[colorType]?.includes(depth)) corrupt('png colour type and depth');
  if (header[10] !== 0 || header[11] !== 0 || (header[12] ?? 2) > 1) corrupt('png methods');
  if (colorType === 3) {
    if (palette === null || palette.length / 3 > 1 << depth) corrupt('png palette size');
  } else if (palette !== null && (colorType === 0 || colorType === 4)) {
    corrupt('png palette not allowed');
  }
  if (transparency !== null) {
    const entries = (palette?.length ?? 0) / 3;
    const valid =
      (colorType === 0 && transparency.length === 2) ||
      (colorType === 2 && transparency.length === 6) ||
      (colorType === 3 && transparency.length >= 1 && transparency.length <= entries);
    if (!valid) corrupt('png transparency length');
  }

  const joined = new ByteBuilder(data.reduce((n, part) => n + part.length, 0) || 1);
  for (const part of data) joined.bytes(part);
  return {
    width,
    height,
    depth,
    colorType,
    interlaced: header[12] === 1,
    header,
    palette,
    transparency,
    data: joined.toBytes(),
    orientation,
  };
}

/** Teilbilder: ganzes Bild oder die sieben Durchgänge von Adam7 (x0, y0, dx, dy). */
const Adam7: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

interface Pass {
  readonly x0: number;
  readonly y0: number;
  readonly dx: number;
  readonly dy: number;
  readonly width: number;
  readonly height: number;
  /** Bytes je Zeile ohne Filterbyte. */
  readonly rowBytes: number;
}

function passes(png: PngImage): Pass[] {
  const bits = png.depth * (PngChannels[png.colorType] ?? 1);
  const steps = png.interlaced ? Adam7 : ([[0, 0, 1, 1]] as const);
  return steps
    .map(([x0, y0, dx, dy]) => {
      const width = Math.ceil((png.width - x0) / dx);
      const height = Math.ceil((png.height - y0) / dy);
      return { x0, y0, dx, dy, width, height, rowBytes: Math.ceil((width * bits) / 8) };
    })
    .filter((p) => p.width > 0 && p.height > 0);
}

/**
 * Entpackt den Bilddatenstrom mit genau der Länge, die aus dem Kopf folgt, und prüft Abschluss und Filterbytes.
 * Die Länge wird vor dem Entpacken gegen `maxDecodedBytes` geprüft.
 */
export function inflatePng(
  png: PngImage,
  inflate: (data: Uint8Array, maxOutputLength: number) => Uint8Array,
): Uint8Array {
  const parts = passes(png);
  const expected = parts.reduce((n, p) => n + p.height * (p.rowBytes + 1), 0);
  if (expected > ImageLimits.maxDecodedBytes) fail('imageTooLarge', 'decoded png is too large');
  let raw: Uint8Array;
  try {
    raw = inflate(png.data, expected);
  } catch {
    return corrupt('png image data cannot be decompressed');
  }
  if (raw.length !== expected) corrupt('png image data has the wrong length');
  // Nichts hinter dem Ende des Stroms: Er muss mit der Prüfsumme der entpackten Daten enden.
  if (png.data.length < 6 || u32(png.data, png.data.length - 4) !== adler32(raw)) {
    corrupt('png image data has trailing bytes');
  }
  let at = 0;
  for (const p of parts) {
    for (let y = 0; y < p.height; y++, at += p.rowBytes + 1) {
      if ((raw[at] ?? 5) > 4) corrupt('png row filter');
    }
  }
  return raw;
}

/** Zeilenfilter auflösen (an Ort und Stelle), liefert die Zeile ohne Filterbyte. */
function unfilter(
  raw: Uint8Array,
  start: number,
  previous: number,
  length: number,
  bpp: number,
): void {
  const filter = raw[start - 1] ?? 0;
  if (filter === 0) return;
  for (let i = 0; i < length; i++) {
    const a = i >= bpp ? (raw[start + i - bpp] ?? 0) : 0;
    const b = previous >= 0 ? (raw[previous + i] ?? 0) : 0;
    let add: number;
    if (filter === 1) add = a;
    else if (filter === 2) add = b;
    else if (filter === 3) add = (a + b) >> 1;
    else {
      const c = i >= bpp && previous >= 0 ? (raw[previous + i - bpp] ?? 0) : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    }
    raw[start + i] = (raw[start + i] ?? 0) + add;
  }
}

export interface PngSamples {
  /** Farbwerte bzw. Palettenindizes, verschachtelung aufgelöst; 1 Byte je Wert, bei `bits` 16 zwei (big-endian). */
  readonly color: Uint8Array;
  readonly channels: 1 | 3;
  readonly bits: 8 | 16;
  /** Deckung je Bildpunkt in derselben Breite; `null` = überall deckend. */
  readonly alpha: Uint8Array | null;
}

/**
 * Bildpunkte aus den entpackten Zeilen: Tiefen unter 8 werden zu 8 (Grau auf 0 bis 255 gestreckt, Indizes
 * unverändert), Alphakanal und `tRNS` werden zur eigenen Maske. `raw` wird dabei verändert.
 */
export function pngSamples(png: PngImage, raw: Uint8Array): PngSamples {
  const { width, height, depth, colorType } = png;
  const sourceChannels = PngChannels[colorType] ?? 1;
  const channels = colorType === 2 || colorType === 6 ? 3 : 1;
  const size = depth === 16 ? 2 : 1;
  const hasAlphaChannel = colorType === 4 || colorType === 6;
  const masked = hasAlphaChannel || png.transparency !== null;
  const color = new Uint8Array(width * height * channels * size);
  const alpha = masked ? new Uint8Array(width * height * size).fill(255) : null;
  const scale = colorType === 0 && depth < 8 ? 255 / ((1 << depth) - 1) : 1;
  const key =
    png.transparency !== null && colorType !== 3
      ? Array.from({ length: channels }, (_, i) => {
          const t = png.transparency ?? new Uint8Array(0);
          return (((t[i * 2] ?? 0) << 8) | (t[i * 2 + 1] ?? 0)) & ((1 << depth) - 1);
        })
      : null;
  const bpp = Math.max(1, (depth * sourceChannels) >> 3);
  const sample = [0, 0, 0, 0];
  let at = 0;
  for (const p of passes(png)) {
    let previous = -1;
    for (let row = 0; row < p.height; row++, at += p.rowBytes + 1) {
      const start = at + 1;
      unfilter(raw, start, previous, p.rowBytes, bpp);
      previous = start;
      for (let column = 0; column < p.width; column++) {
        const pixel = (p.y0 + row * p.dy) * width + p.x0 + column * p.dx;
        for (let c = 0; c < sourceChannels; c++) {
          const n = column * sourceChannels + c;
          if (depth === 8) sample[c] = raw[start + n] ?? 0;
          else if (depth === 16) {
            sample[c] = ((raw[start + n * 2] ?? 0) << 8) | (raw[start + n * 2 + 1] ?? 0);
          } else {
            const byte = raw[start + ((n * depth) >> 3)] ?? 0;
            sample[c] = (byte >> (8 - depth - ((n * depth) & 7))) & ((1 << depth) - 1);
          }
        }
        for (let c = 0; c < channels; c++) {
          const v = (sample[c] ?? 0) * scale;
          if (size === 1) color[pixel * channels + c] = v;
          else {
            color[(pixel * channels + c) * 2] = v >> 8;
            color[(pixel * channels + c) * 2 + 1] = v & 255;
          }
        }
        if (alpha === null) continue;
        if (hasAlphaChannel) {
          const v = sample[sourceChannels - 1] ?? 0;
          if (size === 1) alpha[pixel] = v;
          else {
            alpha[pixel * 2] = v >> 8;
            alpha[pixel * 2 + 1] = v & 255;
          }
        } else if (key === null) {
          alpha[pixel] = png.transparency?.[sample[0] ?? 0] ?? 255;
        } else if (key.every((v, c) => v === sample[c])) {
          alpha.fill(0, pixel * size, (pixel + 1) * size);
        }
      }
    }
  }
  const opaque = alpha === null || alpha.every((v) => v === 255);
  return { color, channels, bits: size === 2 ? 16 : 8, alpha: opaque ? null : alpha };
}

function chunk(out: ByteBuilder, type: string, data: Uint8Array): void {
  const body = new ByteBuilder(data.length + 4);
  body.ascii(type);
  body.bytes(data);
  const bytes = body.toBytes();
  const word = (n: number): void => {
    out.bytes(Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255));
  };
  word(data.length);
  out.bytes(bytes);
  word(crc32(bytes));
}

/** Nur IHDR, PLTE, tRNS, ein IDAT und IEND. */
export function buildPng(png: PngImage): Uint8Array {
  const out = new ByteBuilder(png.data.length + 1_024);
  out.bytes(PngSignature);
  chunk(out, 'IHDR', png.header);
  if (png.palette !== null) chunk(out, 'PLTE', png.palette);
  if (png.transparency !== null) chunk(out, 'tRNS', png.transparency);
  chunk(out, 'IDAT', png.data);
  chunk(out, 'IEND', new Uint8Array(0));
  return out.toBytes();
}
