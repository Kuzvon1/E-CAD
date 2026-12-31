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
