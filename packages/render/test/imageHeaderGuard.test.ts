// M15-Review: Ein Bildkopf mit viel größeren Maßen als der Verweis wird nie entschlüsselt.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { samplePng } from '@ecad/core/test-support';
import { decodeImage, embeddedImageHref } from '../src/index';

const honest = samplePng(1, 40, 20);

/** Dieselbe Datei, deren Kopf 60 000 × 60 000 Punkte nennt. */
const huge = (() => {
  const bytes = honest.bytes.slice();
  const view = new DataView(bytes.buffer);
  view.setUint32(16, 60_000);
  view.setUint32(20, 60_000);
  return { ref: honest.ref, bytes };
})();

/** JPEG, das nur aus Anfang und Rahmenkopf besteht: 20 000 × 30 000. */
const hugeJpeg = {
  ref: { ...honest.ref, format: 'jpeg' as const },
  bytes: Uint8Array.of(0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0x75, 0x30, 0x4e, 0x20, 1, 1, 0x11, 0),
};

afterEach(() => vi.unstubAllGlobals());

describe('Bildkopf vor dem Entschlüsseln', () => {
  it.each([
    ['PNG', huge],
    ['JPEG', hugeJpeg],
  ])('%s: der Bildspeicher ruft den Entschlüssler nicht auf', async (_name, asset) => {
    const create = vi.fn(() => Promise.resolve({ width: 40, height: 20, close: vi.fn() }));
    vi.stubGlobal('createImageBitmap', create);
    await expect(decodeImage(asset, { width: 40, height: 20 })).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
  });

  it('SVG-Vorschauen zeigen dafür den Rahmen mit Kreuz', () => {
    expect(embeddedImageHref(() => huge.bytes)(huge.ref)).toBeNull();
    expect(embeddedImageHref(() => honest.bytes)(honest.ref)).toMatch(/^data:image\/png/);
  });
});
