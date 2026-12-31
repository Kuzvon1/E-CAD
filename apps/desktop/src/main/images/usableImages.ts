/**
 * Bilder, die sich lesen lassen. Ein kaputtes (Prüfsumme stimmt, Aufbau nicht) fällt weg: Die Ausgabe zeichnet dafür
 * den Rahmen mit Kreuz, statt zu scheitern oder eine Lücke zu lassen.
 */
import { ok } from '@ecad/core';
import type { EcadResult, ImageAsset, IoWorkerClient } from '@ecad/core/contracts';

export async function usableImages(
  io: IoWorkerClient,
  assets: readonly ImageAsset[],
): Promise<EcadResult<readonly ImageAsset[]>> {
  if (assets.length === 0) return ok(assets);
  const broken = await io.run('findBrokenImages', { images: assets });
  if (!broken.ok) return broken;
  const bad = new Set(broken.value);
  return ok(assets.filter((asset) => !bad.has(asset.ref.hash)));
}
