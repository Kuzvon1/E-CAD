/** Ein PNG, dessen Prüfsumme zum Verweis passt, dessen Bilddaten aber nicht zu entpacken sind. */
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import type { ImageAsset } from '@ecad/core/contracts';
import { samplePng } from '@ecad/core/test-support';

export function brokenPng(seed: number): ImageAsset {
  const good = samplePng(seed, 40, 20);
  const bytes = Buffer.from(good.bytes);
  const type = bytes.indexOf('IDAT', 0, 'ascii');
  const length = bytes.readUInt32BE(type - 4);
  // Kopf des zlib-Stroms zerstören; die Prüfsumme des Abschnitts bleibt richtig.
  bytes.fill(0, type + 4, type + 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(type, type + 4 + length)), type + 4 + length);
  const hash = createHash('sha256').update(bytes).digest('hex');
  return { ref: { ...good.ref, hash }, bytes: new Uint8Array(bytes) };
}
