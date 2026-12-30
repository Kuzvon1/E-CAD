/** M15 T8, Abnahme 7: höchstens 128 MB entschlüsselte Bilder, auch bei 50 großen. */
import { samplePng } from '@ecad/core/test-support';
import type { ImageAsset, ImageRef } from '@ecad/core/contracts';
import { ImageCacheDefaults, type DecodedImage } from '@ecad/render';
import { describe, expect, it } from 'vitest';
import { budgetedSize, createScreenImages } from './screenImages';

const bytes = samplePng(1).bytes;
const ref = (i: number): ImageRef => ({
  hash: i.toString(16).padStart(64, '0'),
  format: 'png',
  pixelWidth: 4000,
  pixelHeight: 3000,
});
const load = (hashes: readonly string[]): Promise<readonly ImageAsset[]> =>
  Promise.resolve(hashes.map((hash) => ({ ref: ref(Number.parseInt(hash, 16)), bytes })));
const decode = (_asset: ImageAsset, size: { width: number; height: number }) =>
  Promise.resolve({ ...size, close: () => undefined } as unknown as DecodedImage);

const refs = Array.from({ length: 50 }, (_, i) => ref(i + 1));

describe('Bildspeicher am Bildschirm', () => {
  it('lässt wenige Bilder in voller Bildschirmgröße', () => {
    expect(budgetedSize({ width: 2048, height: 1536 }, 4)).toEqual({ width: 2048, height: 1536 });
  });

  it('bleibt mit 50 großen Bildern auf einmal unter der Grenze', async () => {
    const images = createScreenImages(load, decode);
    images.beginFrame?.();
    await images.preload(refs);
    expect(images.byteSize).toBeLessThanOrEqual(ImageCacheDefaults.maxBytes);
    expect(refs.every((r) => images.get(r).status === 'ready')).toBe(true);
  });

  it('bleibt auch beim Einsetzen nacheinander unter der Grenze', async () => {
    const images = createScreenImages(load, decode);
    for (const [i] of refs.entries()) {
      images.beginFrame?.();
      // Alle bisherigen sind sichtbar.
      for (const r of refs.slice(0, i + 1)) images.get(r);
      await images.preload(refs.slice(0, i + 1));
      expect(images.byteSize).toBeLessThanOrEqual(ImageCacheDefaults.maxBytes);
    }
    // Zuletzt wieder alle geladen und zusammen innerhalb der Grenze.
    images.beginFrame?.();
    await images.preload(refs);
    expect(refs.every((r) => images.get(r).status === 'ready')).toBe(true);
    expect(images.byteSize).toBeLessThanOrEqual(ImageCacheDefaults.maxBytes);
  });
});
