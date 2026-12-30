/** Bilder in JSON-Dateien (Makro, Schriftfeldvorlage): Base64 und Prüfung fremder Angaben (M15, ADR 0094). */
import {
  ImageFormats,
  ImageLimits,
  type EmbeddedImage,
  type ImageAsset,
  type ImageFormat,
  type ImageRef,
} from '../contracts/images';
import { asRec, checkKeys, fail, int, oneOf, type Rec } from '../model/primitives';
import { sha256Hex } from './sha256';

const Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const Values = new Map(Array.from(Alphabet, (c, i) => [c, i] as const));
const Base64Pattern = /^[A-Za-z0-9+/]*={0,2}$/;
const HashPattern = new RegExp(ImageLimits.hashPattern);

export function encodeBase64(bytes: Uint8Array): string {
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const [a = 0, b = 0, c = 0] = bytes.subarray(i, i + 3);
    const n = (a << 16) | (b << 8) | c;
    const rest = bytes.length - i;
    out.push(
      Alphabet.charAt(n >>> 18),
      Alphabet.charAt((n >>> 12) & 63),
      rest > 1 ? Alphabet.charAt((n >>> 6) & 63) : '=',
      rest > 2 ? Alphabet.charAt(n & 63) : '=',
    );
  }
  return out.join('');
}

/** `null`: keine gültige Base64-Zeichenkette ohne Zeilenumbruch. */
export function decodeBase64(text: string): Uint8Array | null {
  if (text.length % 4 !== 0 || !Base64Pattern.test(text)) return null;
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array((text.length / 4) * 3 - padding);
  let at = 0;
  for (let i = 0; i < text.length; i += 4) {
    let n = 0;
    for (let k = 0; k < 4; k++) n = (n << 6) | (Values.get(text.charAt(i + k)) ?? 0);
    for (const shift of [16, 8, 0]) if (at < bytes.length) bytes[at++] = (n >>> shift) & 0xff;
  }
  return bytes;
}

/** Format am Dateianfang; `null`: weder PNG noch JPEG. */
export function sniffImageFormat(bytes: Uint8Array): ImageFormat | null {
  const starts = (...sig: number[]): boolean => sig.every((v, i) => bytes[i] === v);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  return starts(0xff, 0xd8, 0xff) ? 'jpeg' : null;
}

/** Form und Grenzen eines Verweises; wirft `ValidationFailure`. */
export function checkImageRef(value: unknown, field: string): ImageRef {
  const r = asRec(value, field);
  checkKeys(r, ['hash', 'format', 'pixelWidth', 'pixelHeight'], field);
  const hash = r['hash'];
  if (typeof hash !== 'string' || !HashPattern.test(hash)) fail('invalidId', `${field}.hash`);
  oneOf(r['format'], ImageFormats, `${field}.format`);
  const w = int(r['pixelWidth'], `${field}.pixelWidth`, 1, ImageLimits.maxEdgePixels);
  const h = int(r['pixelHeight'], `${field}.pixelHeight`, 1, ImageLimits.maxEdgePixels);
  if (w * h > ImageLimits.maxPixels) fail('outOfRange', field);
  return value as ImageRef;
}

export const toEmbeddedImages = (assets: readonly ImageAsset[]): EmbeddedImage[] =>
  [...assets]
    .sort((a, b) => (a.ref.hash < b.ref.hash ? -1 : 1))
    .map((a) => ({ ref: a.ref, data: encodeBase64(a.bytes) }));

/** Nur für bereits geprüfte Angaben (`checkEmbeddedImages`). */
export const fromEmbeddedImages = (images: readonly EmbeddedImage[]): ImageAsset[] =>
  images.map((i) => ({ ref: i.ref, bytes: decodeBase64(i.data) ?? new Uint8Array(0) }));

const sameRef = (a: ImageRef, b: ImageRef): boolean =>
  a.hash === b.hash &&
  a.format === b.format &&
  a.pixelWidth === b.pixelWidth &&
  a.pixelHeight === b.pixelHeight;

/**
 * `images` einer Datei gegen die Verweise ihres Inhalts: je Verweis genau ein Eintrag mit passender Prüfsumme,
 * keine überzähligen, Summe höchstens `maxEmbeddedBytes`. Den Aufbau der Bilddaten prüft erst der Worker
 * (`verifyImages`). Wirft `ValidationFailure`.
 */
export function checkEmbeddedImages(
  value: unknown,
  refs: readonly ImageRef[],
  field: string,
): void {
  const list: readonly unknown[] = value === undefined ? [] : (value as readonly unknown[]);
  if (!Array.isArray(list)) fail('notArray', field);
  if (list.length > ImageLimits.maxImages) fail('tooMany', field);
  const byHash = new Map<string, ImageRef>();
  let total = 0;
  list.forEach((entry, i) => {
    const at = `${field}[${String(i)}]`;
    const r: Rec = asRec(entry, at);
    checkKeys(r, ['ref', 'data'], at);
    const ref = checkImageRef(r['ref'], `${at}.ref`);
    if (byHash.has(ref.hash)) fail('duplicateKey', `${at}.ref.hash`);
    byHash.set(ref.hash, ref);
    const data = r['data'];
    if (typeof data !== 'string') fail('notString', `${at}.data`);
    total += Math.floor((data.length / 4) * 3);
    if (total > ImageLimits.maxEmbeddedBytes + 2 * list.length) fail('tooMany', field);
    const bytes = decodeBase64(data);
    if (bytes === null) fail('invalidFormat', `${at}.data`);
    if (sniffImageFormat(bytes) !== ref.format) fail('invalidFormat', `${at}.data`);
    if (sha256Hex(bytes) !== ref.hash) fail('invalidFormat', `${at}.ref.hash`);
  });
  for (const ref of refs) {
    const found = byHash.get(ref.hash);
    if (found === undefined || !sameRef(found, ref)) fail('imageMissing', field);
  }
  if (byHash.size !== new Set(refs.map((r) => r.hash)).size) fail('invalidFormat', field);
}
