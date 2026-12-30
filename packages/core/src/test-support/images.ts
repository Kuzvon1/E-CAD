/** Kleine, gültige PNG-Dateien für Tests (M15): Graustufen, unkomprimiert in zlib verpackt. */
import type { ImageAsset } from '../contracts/images';
import { sha256Hex } from '../images/sha256';

function crc32(bytes: readonly number[]): number {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

const u32 = (n: number): number[] => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function chunk(type: string, data: readonly number[]): number[] {
  const body = Array.from(type, (c) => c.charCodeAt(0)).concat(data);
  return [...u32(data.length), ...body, ...u32(crc32(body))];
}

function zlibStored(data: readonly number[]): number[] {
  const out = [0x78, 0x01];
  for (let at = 0; at < data.length; at += 0xffff) {
    const part = data.slice(at, at + 0xffff);
    const n = part.length;
    out.push(at + n >= data.length ? 1 : 0, n & 255, n >>> 8, ~n & 255, (~n >>> 8) & 255);
    out.push(...part);
  }
  let a = 1;
  let b = 0;
  for (const v of data) {
    a = (a + v) % 65_521;
    b = (b + a) % 65_521;
  }
  return out.concat(u32(b * 65_536 + a));
}

/** Verschiedene `seed` ergeben verschiedene Bilder. */
export function samplePng(seed: number, width = 4, height = 3): ImageAsset {
  const rows: number[] = [];
  for (let y = 0; y < height; y++) {
    rows.push(0);
    for (let x = 0; x < width; x++) rows.push((seed * 31 + x * 7 + y * 13) & 255);
  }
  // Der Startwert steht zusätzlich in den ersten Bildpunkten, damit große Werte sich unterscheiden.
  u32(seed).forEach((v, i) => {
    if (i < width) rows[1 + i] = v;
  });
  const bytes = new Uint8Array([
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    ...chunk('IHDR', [...u32(width), ...u32(height), 8, 0, 0, 0, 0]),
    ...chunk('IDAT', zlibStored(rows)),
    ...chunk('IEND', []),
  ]);
  return {
    ref: { hash: sha256Hex(bytes), format: 'png', pixelWidth: width, pixelHeight: height },
    bytes,
  };
}
