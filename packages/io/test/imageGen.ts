/**
 * Im Test selbst erzeugte Bilder (M15 T2): PNG in allen Farbarten, Tiefen und verschachtelt, JPEG mit einem kleinen
 * Encoder (einfarbige 8×8-Blöcke, daher verlustfrei nachrechenbar), EXIF-Block. Keine fremden Dateien.
 */
import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';

export const codecs = {
  inflate: (data: Uint8Array, maxOutputLength: number): Uint8Array =>
    inflateSync(data, { maxOutputLength }),
  sha256: (data: Uint8Array): string => createHash('sha256').update(data).digest('hex'),
};

export const ascii = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0) & 255);
const word = (n: number): number[] => [(n >> 8) & 255, n & 255];
const long = (n: number): number[] => [...word(n >>> 16), ...word(n & 65_535)];

export const bytesOf = (...parts: (number[] | Uint8Array)[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

function crc(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function chunk(type: string, data: number[] | Uint8Array): Uint8Array {
  const body = bytesOf(ascii(type), data);
  return bytesOf(long(data.length), body, long(crc(body)));
}

export const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function ihdr(
  width: number,
  height: number,
  depth: number,
  colorType: number,
  interlace = 0,
): Uint8Array {
  return chunk('IHDR', [...long(width), ...long(height), depth, colorType, 0, 0, interlace]);
}

export interface PngSpec {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly colorType: number;
  readonly interlaced?: boolean;
  /** Rohwerte in der Tiefe der Datei (bei Palette der Index). */
  readonly sample: (x: number, y: number, channel: number) => number;
  readonly palette?: number[];
  readonly transparency?: number[];
  /** Zusätzliche Abschnitte vor den Bilddaten. */
  readonly extra?: Uint8Array[];
}

export const channelsOf: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

const Adam7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

/** Gefilterte Zeilen (alle fünf Filterarten im Wechsel). */
export function pngRows(spec: PngSpec): Uint8Array {
  const channels = channelsOf[spec.colorType] ?? 1;
  const bpp = Math.max(1, (spec.depth * channels) >> 3);
  const out: number[] = [];
  let row = 0;
  for (const [x0, y0, dx, dy] of spec.interlaced ? Adam7 : ([[0, 0, 1, 1]] as const)) {
    const width = Math.ceil((spec.width - x0) / dx);
    const height = Math.ceil((spec.height - y0) / dy);
    if (width <= 0 || height <= 0) continue;
    let previous: number[] = [];
    for (let y = 0; y < height; y++, row++) {
      const line = new Array<number>(Math.ceil((width * channels * spec.depth) / 8)).fill(0);
      for (let x = 0; x < width; x++) {
        for (let c = 0; c < channels; c++) {
          const v = spec.sample(x0 + x * dx, y0 + y * dy, c);
          const n = x * channels + c;
          if (spec.depth === 16) line.splice(n * 2, 2, v >> 8, v & 255);
          else if (spec.depth === 8) line[n] = v;
          else {
            const at = (n * spec.depth) >> 3;
            line[at] = (line[at] ?? 0) | (v << (8 - spec.depth - ((n * spec.depth) & 7)));
          }
        }
      }
      const filter = row % 5;
      out.push(filter);
      line.forEach((v, i) => {
        const a = i >= bpp ? (line[i - bpp] ?? 0) : 0;
        const b = previous[i] ?? 0;
        const c = i >= bpp ? (previous[i - bpp] ?? 0) : 0;
        const p = a + b - c;
        const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
        const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        out.push((v - ([0, a, b, (a + b) >> 1, paeth][filter] ?? 0)) & 255);
      });
      previous = line;
    }
  }
  return Uint8Array.from(out);
}

export function png(spec: PngSpec): Uint8Array {
  const data = deflateSync(pngRows(spec));
  return bytesOf(
    pngSignature,
    ihdr(spec.width, spec.height, spec.depth, spec.colorType, spec.interlaced ? 1 : 0),
    ...(spec.palette ? [chunk('PLTE', spec.palette)] : []),
    ...(spec.transparency ? [chunk('tRNS', spec.transparency)] : []),
    ...(spec.extra ?? []),
    // Zwei Datenabschnitte: der Leser fügt sie zusammen.
    chunk('IDAT', data.subarray(0, 7)),
    chunk('IDAT', data.subarray(7)),
    chunk('IEND', []),
  );
}

// ---------------------------------------------------------------------------
// EXIF und JPEG
// ---------------------------------------------------------------------------

/** TIFF-Block mit Drehung und dahinter beliebigem Text (Ort, Name). */
export function tiff(orientation: number, little = true, tail = ''): number[] {
  const u16 = (n: number): number[] => (little ? [n & 255, n >> 8] : word(n));
  const u32 = (n: number): number[] => (little ? [n & 255, (n >> 8) & 255, 0, 0] : long(n));
  return [
    ...ascii(little ? 'II' : 'MM'),
    ...u16(42),
    ...u32(8),
    ...u16(1),
    ...u16(0x0112),
    ...u16(3),
    ...u32(1),
    ...u16(orientation),
    0,
    0,
    ...u32(0),
    ...ascii(tail),
  ];
}

export const segment = (marker: number, body: number[] | Uint8Array): Uint8Array =>
  bytesOf([0xff, marker], word(body.length + 2), body);

export interface JpegSpec {
  readonly width: number;
  readonly height: number;
  readonly progressive?: boolean;
  /** Ein oder drei Kanäle; Wert je Block und Kanal (so, wie gespeichert). */
  readonly channels: 1 | 3 | 4;
  readonly block: (bx: number, by: number, channel: number) => number;
  /** Segmente direkt nach SOI (Metadaten). */
  readonly extra?: Uint8Array[];
  readonly ids?: readonly number[];
  readonly precision?: number;
  readonly sof?: number;
  /** Zusätzliche AC-Durchgänge (progressiv) für die Grenze. */
  readonly extraScans?: number;
}

class Bits {
  readonly out: number[] = [];
  private value = 0;
  private count = 0;

  add(bits: number, n: number): void {
    for (let i = n - 1; i >= 0; i--) {
      this.value = (this.value << 1) | ((bits >> i) & 1);
      if (++this.count === 8) {
        this.out.push(this.value);
        if (this.value === 0xff) this.out.push(0);
        this.value = this.count = 0;
      }
    }
  }

  end(): number[] {
    if (this.count > 0) this.add(0xff, 8 - this.count);
    return this.out;
  }
}

/** DC: Kategorien 0 bis 11 mit je 4 Bit. AC: nur „Blockende“ mit 1 Bit. Quantisierung überall 1. */
export function jpeg(spec: JpegSpec): Uint8Array {
  const { width, height, channels, progressive = false } = spec;
  const ids = spec.ids ?? [1, 2, 3, 4].slice(0, channels);
  const columns = Math.ceil(width / 8);
  const rows = Math.ceil(height / 8);
  const dc = (bits: Bits, previous: number[], bx: number, by: number, c: number): void => {
    const value = (spec.block(bx, by, c) - 128) * 8;
    const diff = value - (previous[c] ?? 0);
    previous[c] = value;
    const category = diff === 0 ? 0 : Math.abs(diff).toString(2).length;
    bits.add(category, 4);
    bits.add(diff < 0 ? diff + (1 << category) - 1 : diff, category);
  };
  const scan = (components: number[], start: number, end: number): Uint8Array => {
    const bits = new Bits();
    const previous: number[] = [];
    for (let by = 0; by < rows; by++) {
      for (let bx = 0; bx < columns; bx++) {
        for (const c of components) {
          if (start === 0) dc(bits, previous, bx, by, c);
          if (end > 0) bits.add(0, 1);
        }
      }
    }
    const header = [components.length];
    for (const c of components) header.push(ids[c] ?? 0, 0);
    header.push(start, end, 0);
    return bytesOf(segment(0xda, header), bits.end());
  };
  const all = Array.from({ length: channels }, (_, i) => i);
  const frame = [spec.precision ?? 8, ...word(height), ...word(width), channels];
  for (const c of all) frame.push(ids[c] ?? 0, 0x11, 0);
  const scans = progressive
    ? [scan(all, 0, 0), ...all.map((c) => scan([c], 1, 63))]
    : [scan(all, 0, 63)];
  for (let i = 0; i < (spec.extraScans ?? 0); i++) scans.push(scan([0], 1, 63));
  return bytesOf(
    [0xff, 0xd8],
    ...(spec.extra ?? []),
    segment(0xdb, [0, ...new Array<number>(64).fill(1)]),
    segment(spec.sof ?? (progressive ? 0xc2 : 0xc0), frame),
    segment(0xc4, [0x00, 0, 0, 0, 12, ...new Array<number>(12).fill(0), ...Array(12).keys()]),
    segment(0xc4, [0x10, 1, ...new Array<number>(15).fill(0), 0]),
    ...scans,
    [0xff, 0xd9],
  );
}
