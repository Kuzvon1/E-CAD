// M15-Review: Die Makro-Vorschau gibt ein übergroßes Bild nicht an den Browser.
import { describe, expect, it } from 'vitest';
import { encodeBase64 } from '@ecad/core';
import { samplePng } from '@ecad/core/test-support';
import { imageDataUrls } from './previewImages';

describe('Bilder der Makro-Vorschau', () => {
  it('lässt ein Bild mit zu großem Kopf weg', () => {
    const good = samplePng(1, 40, 20);
    const bad = samplePng(2, 40, 20);
    const bytes = bad.bytes.slice();
    new DataView(bytes.buffer).setUint32(16, 60_000);
    const urls = imageDataUrls([
      { ref: good.ref, data: encodeBase64(good.bytes) },
      { ref: bad.ref, data: encodeBase64(bytes) },
    ]);
    expect([...urls.keys()]).toEqual([good.ref.hash]);
  });
});
