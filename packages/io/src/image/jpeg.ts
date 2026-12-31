/** JPEG: Segmente streng prüfen und ohne Metadaten neu zusammensetzen; entschlüsselt wird nichts (ADR 0094). */
import type { ImageOrientation } from '@ecad/core';
import { ImageLimits } from '@ecad/core';
import { ByteBuilder } from '../bytes';
import { NoOrientation, checkDimensions, corrupt, exifOrientation, fail, u16 } from './common';

export interface JpegImage {
  readonly width: number;
  readonly height: number;
  readonly components: 1 | 3;
  /** Drei Kanäle, die schon RGB sind (keine Umsetzung aus YCbCr). */
  readonly rgb: boolean;
  /** Bereinigte Datei. */
  readonly bytes: Uint8Array;
  readonly orientation: ImageOrientation;
}

const DQT = 0xdb;
const DHT = 0xc4;
const DRI = 0xdd;
const SOS = 0xda;
const EOI = 0xd9;
const APP0 = 0xe0;
const APP1 = 0xe1;
const APP14 = 0xee;
const COM = 0xfe;

const startsWith = (data: Uint8Array, text: string): boolean =>
  Array.from(text).every((c, i) => data[i] === c.charCodeAt(0));

interface Frame {
  readonly progressive: boolean;
  readonly baseline: boolean;
  readonly width: number;
  readonly height: number;
  readonly components: readonly { readonly id: number; readonly table: number }[];
}

function frameHeader(marker: number, body: Uint8Array): Frame {
  if (body.length < 6) corrupt('jpeg frame header');
  if (body[0] !== 8) fail('imageNotSupported', `jpeg with ${body[0] ?? 0} bits`);
  const height = u16(body, 1);
  const width = u16(body, 3);
  const count = body[5] ?? 0;
  if (count === 4) fail('imageCmyk', 'jpeg with four channels');
  if (count !== 1 && count !== 3) fail('imageNotSupported', `jpeg with ${count} channels`);
  if (body.length !== 6 + count * 3) corrupt('jpeg frame header length');
  checkDimensions(width, height);
  const components = Array.from({ length: count }, (_, i) => {
    const sampling = body[7 + i * 3] ?? 0;
    const h = sampling >> 4;
    const v = sampling & 15;
    const table = body[8 + i * 3] ?? 4;
    if (h < 1 || h > 4 || v < 1 || v > 4 || table > 3) corrupt('jpeg component');
    return { id: body[6 + i * 3] ?? 0, table };
  });
  if (new Set(components.map((c) => c.id)).size !== count) corrupt('jpeg component ids');
  return { progressive: marker === 0xc2, baseline: marker === 0xc0, width, height, components };
}

function quantTables(body: Uint8Array, defined: Set<number>): void {
  let at = 0;
  while (at < body.length) {
    const precision = (body[at] ?? 0) >> 4;
    const id = (body[at] ?? 0) & 15;
    if (precision > 1 || id > 3) corrupt('jpeg quantisation table');
    defined.add(id);
    at += 1 + 64 * (precision + 1);
  }
  if (at !== body.length || body.length === 0) corrupt('jpeg quantisation table length');
}

/** `defined`: Klasse × 4 + Nummer. */
function huffmanTables(body: Uint8Array, defined: Set<number>): void {
  let at = 0;
  while (at < body.length) {
    const kind = (body[at] ?? 0) >> 4;
    const id = (body[at] ?? 0) & 15;
    if (kind > 1 || id > 3 || at + 17 > body.length) corrupt('jpeg huffman table');
    let values = 0;
    let free = 1;
    for (let i = 1; i <= 16; i++) {
      const n = body[at + i] ?? 0;
      free = free * 2 - n;
      if (free < 0) corrupt('jpeg huffman code space');
      values += n;
    }
    if (values > 256) corrupt('jpeg huffman table size');
    defined.add(kind * 4 + id);
    at += 17 + values;
  }
  if (at !== body.length || body.length === 0) corrupt('jpeg huffman table length');
}

function scanHeader(
  body: Uint8Array,
  frame: Frame,
  quant: ReadonlySet<number>,
  huffman: ReadonlySet<number>,
  seen: Set<number>,
): void {
  const count = body[0] ?? 0;
  if (count < 1 || count > frame.components.length || body.length !== 4 + count * 2) {
    corrupt('jpeg scan header');
  }
  const start = body[1 + count * 2] ?? 0;
  const end = body[2 + count * 2] ?? 0;
  const approx = body[3 + count * 2] ?? 0;
  if (frame.progressive) {
    const dc = start === 0;
    if (start > end || end > 63 || (dc && end !== 0) || (!dc && count !== 1)) {
      corrupt('jpeg progressive scan');
    }
    if (approx >> 4 > 13 || (approx & 15) > 13) corrupt('jpeg successive approximation');
  } else if (start !== 0 || end !== 63 || approx !== 0) {
    corrupt('jpeg sequential scan');
  }
  const inScan = new Set<number>();
  for (let i = 0; i < count; i++) {
    const id = body[1 + i * 2] ?? 0;
    const tables = body[2 + i * 2] ?? 0;
    const component = frame.components.find((c) => c.id === id);
    if (component === undefined || inScan.has(id)) return corrupt('jpeg scan component');
    inScan.add(id);
    const dcTable = tables >> 4;
    const acTable = tables & 15;
    const limit = frame.baseline ? 1 : 3;
    if (dcTable > limit || acTable > limit) corrupt('jpeg table selector');
    if (!quant.has(component.table)) corrupt('jpeg quantisation table missing');
    const needsDc = start === 0 && approx >> 4 === 0;
    const needsAc = end > 0;
    if ((needsDc && !huffman.has(dcTable)) || (needsAc && !huffman.has(4 + acTable))) {
      corrupt('jpeg huffman table missing');
    }
    if (start === 0) seen.add(id);
  }
}

/** Ende der entropiecodierten Daten: erstes `FF`, dem weder `00` noch eine Neustartmarke folgt. */
function endOfScan(bytes: Uint8Array, from: number): number {
  let at = bytes.indexOf(0xff, from);
  while (at >= 0) {
    let next = at + 1;
    while (bytes[next] === 0xff) next++;
    const marker = bytes[next];
    if (marker === undefined) break;
    if (marker !== 0x00 && (marker < 0xd0 || marker > 0xd7)) return at;
    // Weiter hinter der ganzen Folge, nie wieder in ihr: sonst quadratisch.
    at = bytes.indexOf(0xff, next + 1);
  }
  return corrupt('jpeg is truncated');
}

/** Selbst geschriebene Adobe-Marke (APP14) mit Farbumsetzung 0 (keine) oder 1 (YCbCr). */
function adobeMarker(transform: 0 | 1): Uint8Array {
  return Uint8Array.of(
    ...[0xff, APP14, 0x00, 0x0e, 0x41, 0x64, 0x6f, 0x62, 0x65],
    ...[0x00, 0x64, 0x00, 0x00, 0x00, 0x00, transform],
  );
}

/** Prüft und bereinigt eine JPEG-Datei; wirft `ImageFailure`. */
export function parseJpeg(bytes: Uint8Array): JpegImage {
  let at = 2;
  let frame: Frame | null = null;
  let scans = 0;
  let jfif = false;
  let adobe: number | null = null;
  let orientation: ImageOrientation | null = null;
  const quant = new Set<number>();
  const huffman = new Set<number>();
  const seen = new Set<number>();
  const kept: Uint8Array[] = [];
  for (;;) {
    if (bytes[at] !== 0xff) corrupt('jpeg marker expected');
    while (bytes[at + 1] === 0xff) at++;
    const marker = bytes[at + 1];
    if (marker === undefined) corrupt('jpeg is truncated');
    if (marker === EOI) break;
    if (at + 4 > bytes.length) corrupt('jpeg is truncated');
    const length = u16(bytes, at + 2);
    if (length < 2 || at + 2 + length > bytes.length) corrupt('jpeg segment length');
    const segment = bytes.subarray(at, at + 2 + length);
    const body = segment.subarray(4);
    at += 2 + length;
    switch (marker) {
      case 0xc0:
      case 0xc1:
      case 0xc2:
        if (frame !== null) corrupt('jpeg with two frames');
        frame = frameHeader(marker, body);
        kept.push(segment);
        break;
      case DQT:
        quantTables(body, quant);
        kept.push(segment);
        break;
      case DHT:
        huffmanTables(body, huffman);
        kept.push(segment);
        break;
      case DRI:
        if (body.length !== 2) corrupt('jpeg restart interval');
        kept.push(segment);
        break;
      case SOS: {
        if (frame === null) return corrupt('jpeg scan before frame');
        if (++scans > ImageLimits.maxJpegScans) {
          fail('imageNotSupported', `jpeg with more than ${ImageLimits.maxJpegScans} scans`);
        }
        scanHeader(body, frame, quant, huffman, seen);
        const end = endOfScan(bytes, at);
        if (end === at) corrupt('jpeg scan without data');
        kept.push(segment, bytes.subarray(at, end));
        at = end;
        break;
      }
      case APP0:
        jfif ||= startsWith(body, 'JFIF\0');
        break;
      case APP1:
        if (orientation === null && startsWith(body, 'Exif\0\0')) {
          orientation = exifOrientation(body.subarray(6));
        }
        break;
      case APP14:
        if (startsWith(body, 'Adobe') && body.length >= 12) adobe = body[11] ?? 0;
        break;
      default:
        // Übrige APPn und Kommentare entfallen. Alles andere (verlustfrei, hierarchisch, arithmetisch …) nicht.
        if ((marker < APP0 || marker > 0xef) && marker !== COM) {
          fail('imageNotSupported', `jpeg marker 0x${marker.toString(16)}`);
        }
    }
  }
  if (frame === null || scans === 0) return corrupt('jpeg without image data');
  if (seen.size !== frame.components.length) corrupt('jpeg channel without data');

  // Farbumsetzung wie libjpeg bestimmen, dann nur festhalten, was ohne die entfernten Marken verloren ginge.
  let rgb = false;
  let marker: Uint8Array | null = null;
  if (frame.components.length === 3) {
    const named = frame.components.map((c) => String.fromCharCode(c.id)).join('') === 'RGB';
    rgb = !jfif && (adobe === null ? named : adobe === 0);
    if (rgb) marker = adobeMarker(0);
    else if (named) marker = adobeMarker(1);
  }

  const out = new ByteBuilder(bytes.length + 32);
  out.bytes(Uint8Array.of(0xff, 0xd8));
  if (marker !== null) out.bytes(marker);
  for (const part of kept) out.bytes(part);
  out.bytes(Uint8Array.of(0xff, EOI));
  return {
    width: frame.width,
    height: frame.height,
    components: frame.components.length === 3 ? 3 : 1,
    rgb,
    bytes: out.toBytes(),
    orientation: orientation ?? NoOrientation,
  };
}
