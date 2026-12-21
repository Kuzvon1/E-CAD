import type { InflateRawFunction } from '@ecad/core';
import { TabularImportLimits as L } from '@ecad/core';
import { fail } from './failure';

/**
 * Minimaler ZIP-Leser (ADR 0037). Nur zentrales Verzeichnis, Methoden 0 (stored) und 8 (deflate), kein
 * ZIP64, keine Verschlüsselung, keine Aufteilung auf Datenträger. Namen sind nur Schlüssel einer Tabelle,
 * es gibt keinen Dateisystemzugriff. Entpackt wird über die injizierte Funktion mit Ausgabegrenze.
 */

const SigEocd = 0x06054b50;
const SigZip64Locator = 0x07064b50;
const SigCentral = 0x02014b50;
const SigLocal = 0x04034b50;

/** Verhältnisprüfung erst ab dieser entpackten Größe (kleine Einträge sind durch die Summen begrenzt). */
const RatioCheckMinBytes = 64 * 1024;

export interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localOffset: number;
}

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of data) {
    c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function u16(b: Uint8Array, o: number): number {
  return (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
}
function u32(b: Uint8Array, o: number): number {
  return (
    ((b[o] ?? 0) | ((b[o + 1] ?? 0) << 8) | ((b[o + 2] ?? 0) << 16) | ((b[o + 3] ?? 0) << 24)) >>> 0
  );
}

/** Namen: nur sichtbares ASCII, kein `\`, kein `:`, keine absoluten Pfade, keine `..`-/`.`-Segmente. */
function checkName(bytes: Uint8Array, start: number, length: number): string {
  if (length === 0) fail('zipBadName', 'empty entry name');
  let s = '';
  for (let i = 0; i < length; i++) {
    const c = bytes[start + i] ?? 0;
    if (c < 0x20 || c > 0x7e || c === 0x5c || c === 0x3a) {
      fail('zipBadName', 'entry name contains unsupported characters');
    }
    s += String.fromCharCode(c);
  }
  if (s.startsWith('/')) fail('zipBadName', 'absolute entry path');
  for (const seg of s.split('/')) {
    if (seg === '..' || seg === '.') fail('zipBadName', 'entry path contains . or .. segment');
  }
  return s;
}

export class ZipArchive {
  private readonly entries = new Map<string, ZipEntry>();
  private readonly bytes: Uint8Array;
  private readonly inflateRaw: InflateRawFunction;
  private readonly centralOffset: number;
  private readBudget = 0;

  constructor(bytes: Uint8Array, inflateRaw: InflateRawFunction) {
    this.bytes = bytes;
    this.inflateRaw = inflateRaw;
    if (bytes.length > L.maxFileBytes) {
      fail('fileTooLarge', 'file exceeds maxFileBytes', { limit: L.maxFileBytes });
    }
    if (bytes.length < 22) fail('notZip', 'file is too short for a ZIP archive');
    if (u32(bytes, 0) !== SigLocal && u32(bytes, 0) !== SigEocd) {
      if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
        fail(
          'legacyOrEncrypted',
          'binary Office file (xls) or encrypted workbook is not supported',
        );
      }
      fail('notZip', 'file is not a ZIP archive');
    }
    const eocd = this.findEocd();
    const disk = u16(bytes, eocd + 4);
    const cdDisk = u16(bytes, eocd + 6);
    const entriesOnDisk = u16(bytes, eocd + 8);
    const total = u16(bytes, eocd + 10);
    const cdSize = u32(bytes, eocd + 12);
    const cdOffset = u32(bytes, eocd + 16);
    if (eocd >= 20 && u32(bytes, eocd - 20) === SigZip64Locator) {
      fail('zip64', 'ZIP64 archives are not supported');
    }
    if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      fail('zip64', 'ZIP64 archives are not supported');
    }
    if (disk !== 0 || cdDisk !== 0 || entriesOnDisk !== total) {
      fail('zipMultiDisk', 'multi-disk archives are not supported');
    }
    if (total > L.maxZipEntries) {
      fail('tooManyEntries', 'archive has too many entries', { limit: L.maxZipEntries });
    }
    if (cdOffset + cdSize > eocd) fail('zipCorrupt', 'central directory lies outside the file');
    this.centralOffset = cdOffset;
    this.readCentralDirectory(cdOffset, cdSize, total);
  }

  private findEocd(): number {
    const b = this.bytes;
    const lowest = Math.max(0, b.length - 22 - 0xffff);
    for (let p = b.length - 22; p >= lowest; p--) {
      if (u32(b, p) === SigEocd) {
        const commentLength = u16(b, p + 20);
        if (p + 22 + commentLength <= b.length) return p;
      }
    }
    fail('zipTruncated', 'end of central directory not found (truncated or not a ZIP file)');
  }

  private readCentralDirectory(offset: number, size: number, count: number): void {
    const b = this.bytes;
    let p = offset;
    const end = offset + size;
    for (let n = 0; n < count; n++) {
      if (p + 46 > end || u32(b, p) !== SigCentral) {
        fail('zipCorrupt', 'central directory is damaged');
      }
      const flags = u16(b, p + 8);
      const method = u16(b, p + 10);
      const crc = u32(b, p + 16);
      const compressedSize = u32(b, p + 20);
      const uncompressedSize = u32(b, p + 24);
      const nameLength = u16(b, p + 28);
      const extraLength = u16(b, p + 30);
      const commentLength = u16(b, p + 32);
      const diskStart = u16(b, p + 34);
      const localOffset = u32(b, p + 42);
      const next = p + 46 + nameLength + extraLength + commentLength;
      if (next > end) fail('zipCorrupt', 'central directory entry exceeds the directory');
      const name = checkName(b, p + 46, nameLength);
      if ((flags & 0x0001) !== 0 || (flags & 0x0040) !== 0) {
        fail('zipEncrypted', 'encrypted entries are not supported');
      }
      if (
        compressedSize === 0xffffffff ||
        uncompressedSize === 0xffffffff ||
        localOffset === 0xffffffff
      ) {
        fail('zip64', 'ZIP64 entries are not supported');
      }
      if (diskStart !== 0) fail('zipMultiDisk', 'multi-disk archives are not supported');
      if (method !== 0 && method !== 8) {
        fail('zipUnsupportedMethod', 'only stored and deflate entries are supported', { method });
      }
      if (this.entries.has(name)) fail('zipDuplicateName', 'duplicate entry name');
      if (!name.endsWith('/')) {
        if (uncompressedSize > L.maxEntryUncompressedBytes) {
          fail('entryTooLarge', 'entry exceeds maxEntryUncompressedBytes', {
            limit: L.maxEntryUncompressedBytes,
          });
        }
        if (method === 0 && compressedSize !== uncompressedSize) {
          fail('zipCorrupt', 'stored entry has different sizes');
        }
        if (
          uncompressedSize >= RatioCheckMinBytes &&
          uncompressedSize > compressedSize * L.maxCompressionRatio
        ) {
          fail('compressionRatio', 'entry compression ratio exceeds the limit', {
            limit: L.maxCompressionRatio,
          });
        }
        if (localOffset + 30 > offset) fail('zipCorrupt', 'local header lies outside the file');
      }
      this.entries.set(name, {
        name,
        method,
        crc,
        compressedSize,
        uncompressedSize,
        localOffset,
      });
      p = next;
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** Entpackt einen Eintrag (Grenzen, CRC-32); `null` wenn es ihn nicht gibt. */
  read(name: string): Uint8Array | null {
    const e = this.entries.get(name);
    if (e === undefined) return null;
    const b = this.bytes;
    const o = e.localOffset;
    if (u32(b, o) !== SigLocal) fail('zipCorrupt', 'local header signature missing');
    const flags = u16(b, o + 6);
    if ((flags & 0x0001) !== 0) fail('zipEncrypted', 'encrypted entries are not supported');
    const method = u16(b, o + 8);
    const nameLength = u16(b, o + 26);
    const extraLength = u16(b, o + 28);
    if (method !== e.method) fail('zipCorrupt', 'local header disagrees with the directory');
    if (checkName(b, o + 30, nameLength) !== name) {
      fail('zipCorrupt', 'local header name disagrees with the directory');
    }
    const dataStart = o + 30 + nameLength + extraLength;
    const dataEnd = dataStart + e.compressedSize;
    if (dataEnd > this.centralOffset) fail('zipTruncated', 'entry data exceeds the file');
    this.readBudget += e.uncompressedSize;
    if (this.readBudget > L.maxTotalUncompressedBytes) {
      fail('totalTooLarge', 'sum of unpacked entries exceeds maxTotalUncompressedBytes', {
        limit: L.maxTotalUncompressedBytes,
      });
    }
    const raw = b.subarray(dataStart, dataEnd);
    let out: Uint8Array;
    if (e.method === 0) {
      out = raw;
    } else {
      try {
        out = this.inflateRaw(raw, Math.max(1, e.uncompressedSize));
      } catch {
        fail('inflateFailed', 'entry could not be unpacked (damaged data or size limit exceeded)');
      }
    }
    if (out.length !== e.uncompressedSize) {
      fail('zipSizeMismatch', 'unpacked size differs from the directory');
    }
    if (crc32(out) !== e.crc) fail('zipCrcMismatch', 'CRC-32 check failed');
    return out;
  }
}
