// M15-Review W3: fremde Dateien dürfen den Leser nicht festhalten.
import { describe, expect, it } from 'vitest';
import { readImage } from '../src/index';
import { bytesOf, codecs, jpeg } from './imageGen';

const plain = jpeg({ width: 8, height: 8, channels: 1, block: () => 90 });

/** Eine `FF`-Folge mit `00` am Ende mitten in den Bilddaten (vor der Endemarke). */
const stuffed = (length: number): Uint8Array =>
  bytesOf(plain.subarray(0, -2), new Uint8Array(length).fill(0xff), [0x00, 0xff, 0xd9]);

describe('Laufzeit des JPEG-Lesers', () => {
  it('liest 8 MB FF vor 00 in linearer Zeit', () => {
    const source = stuffed(8 * 1024 * 1024);
    const start = performance.now();
    const read = readImage(source, codecs);
    expect(performance.now() - start).toBeLessThan(2_000);
    expect(read.ok && read.value.asset.bytes.length).toBe(source.length);
  }, 10_000);
});
