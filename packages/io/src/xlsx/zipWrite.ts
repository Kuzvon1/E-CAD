/**
 * Kleiner ZIP-Schreiber für XLSX (ADR 0053): fester Zeitstempel 1980-01-01, feste Reihenfolge, kein ZIP64.
 * Gegenstück zum Leser `import/zip.ts`; Namen sind hier nur eigene ASCII-Konstanten.
 */
import type { DeflateFunction } from '@ecad/core';
import { TabularImportLimits as L } from '@ecad/core';
import { ByteBuilder } from '../bytes';
import { crc32 } from '../import/zip';

export interface ZipPart {
  readonly name: string;
  readonly data: Uint8Array;
}

/** DOS-Datum 1980-01-01, Uhrzeit 0. */
const DosDate = 0x21;
const Version = 20;

const u16 = (out: ByteBuilder, v: number): void => {
  out.byte(v);
  out.byte(v >>> 8);
};
const u32 = (out: ByteBuilder, v: number): void => {
  u16(out, v & 0xffff);
  u16(out, v >>> 16);
};

/** Packen, außer der Leser würde das Verhältnis als Zip-Bombe ablehnen. */
function pack(data: Uint8Array, deflateRaw: DeflateFunction | null): [number, Uint8Array] {
  if (deflateRaw === null) return [0, data];
  const packed = deflateRaw(data);
  return data.length > packed.length * L.maxCompressionRatio ? [0, data] : [8, packed];
}

export function writeZip(
  parts: readonly ZipPart[],
  deflateRaw: DeflateFunction | null,
): Uint8Array {
  const out = new ByteBuilder();
  const central = new ByteBuilder(4096);
  for (const part of parts) {
    const [method, packed] = pack(part.data, deflateRaw);
    const offset = out.length;
    // Gemeinsamer Teil von lokalem und zentralem Kopf.
    const common = (target: ByteBuilder): void => {
      u16(target, Version);
      u16(target, 0);
      u16(target, method);
      u16(target, 0);
      u16(target, DosDate);
      u32(target, crc32(part.data));
      u32(target, packed.length);
      u32(target, part.data.length);
      u16(target, part.name.length);
      u16(target, 0);
    };
    u32(out, 0x04034b50);
    common(out);
    out.ascii(part.name);
    out.bytes(packed);

    u32(central, 0x02014b50);
    u16(central, Version);
    common(central);
    u16(central, 0);
    u16(central, 0);
    u16(central, 0);
    u32(central, 0);
    u32(central, offset);
    central.ascii(part.name);
  }
  const directory = central.toBytes();
  const directoryOffset = out.length;
  out.bytes(directory);
  u32(out, 0x06054b50);
  u16(out, 0);
  u16(out, 0);
  u16(out, parts.length);
  u16(out, parts.length);
  u32(out, directory.length);
  u32(out, directoryOffset);
  u16(out, 0);
  return out.toBytes();
}
