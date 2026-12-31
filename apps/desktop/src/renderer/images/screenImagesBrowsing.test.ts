/** Befund T12: Nach dem Blättern über viele Seiten wird auch ein einzeln sichtbares Bild klein entschlüsselt. */
import { expect, it } from 'vitest';
import type { ImageAsset, ImageRef } from '@ecad/core/contracts';
import type { DecodedImage } from '@ecad/render';
import { createScreenImages } from './screenImages';

const ref = (n: number): ImageRef => ({
  hash: n.toString(16).padStart(64, '0'),
  format: 'jpeg',
  pixelWidth: 3000,
  pixelHeight: 2000,
});

it('50 Seiten mit je einem Bild: das zuletzt gezeigte bleibt so scharf wie das erste', async () => {
  const widths: number[] = [];
  const refs = Array.from({ length: 50 }, (_, i) => ref(i));
  const cache = createScreenImages(
    (hashes) =>
      Promise.resolve(
        hashes.map((h): ImageAsset => ({
          ref: refs[parseInt(h, 16)] ?? ref(0),
          bytes: new Uint8Array(1),
        })),
      ),
    (_asset, size) => {
      widths.push(size.width);
      return Promise.resolve({ ...size, close: () => undefined } as unknown as DecodedImage);
    },
  );
  for (const r of refs) {
    // Zwei Bilder je Seite zeichnen, damit die vorige Seite verdrängt werden darf.
    for (let frame = 0; frame < 3; frame++) {
      cache.beginFrame?.();
      cache.get(r);
    }
    await cache.preload([r]);
  }
  expect(widths.at(-1)).toBe(widths[0]);
});

it('drei Ansichten mit zusammen 21 großen Bildern: kommt zur Ruhe, statt endlos neu zu laden', async () => {
  let decoded = 0;
  const refs = Array.from({ length: 21 }, (_, i) => ref(i));
  const cache = createScreenImages(
    (hashes) =>
      Promise.resolve(
        hashes.map((h): ImageAsset => ({
          ref: refs[parseInt(h, 16)] ?? ref(0),
          bytes: new Uint8Array(1),
        })),
      ),
    (_asset, size) => {
      decoded++;
      return Promise.resolve({ ...size, close: () => undefined } as unknown as DecodedImage);
    },
  );
  const views = [refs.slice(0, 7), refs.slice(7, 14), refs.slice(14)];
  let dirty = true;
  cache.subscribe(() => {
    dirty = true;
  });
  let rounds = 0;
  while (dirty && rounds < 30) {
    dirty = false;
    rounds++;
    for (const view of views) {
      cache.beginFrame?.();
      for (const r of view) cache.get(r);
    }
    await cache.preload([]);
  }
  expect(rounds).toBeLessThan(10);
  expect(decoded).toBeLessThanOrEqual(refs.length * 3);
  expect(cache.byteSize).toBeLessThanOrEqual(128 * 1024 * 1024);
});
