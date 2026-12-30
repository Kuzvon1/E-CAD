/**
 * Bilder am Bildschirm (ADR 0094): ein Zwischenspeicher je Fenster für Zeichenfläche und Vorschauen. Die Daten
 * kommen über `image:get` aus dem offenen Projekt. Schlüssel ist der Inhalt, deshalb schadet ein Projektwechsel
 * nur bei „fehlt“; `ImageHost` leert dann.
 *
 * Grenze 128 MB auch dann, wenn viele große Bilder gleichzeitig sichtbar sind (die dürfte der Speicher aus render
 * nicht verdrängen): Ab neun verschiedenen Bildern wird jedes entsprechend kleiner entschlüsselt.
 */
import type { EcadRendererApiM15, ImageAsset } from '@ecad/core/contracts';
import {
  createImageCache,
  decodeImage,
  ImageCacheDefaults,
  type DecodeImage,
  type ImageCache,
  type ImageSize,
} from '@ecad/render';

/** Wirft, wenn es keine Daten gibt; der Zwischenspeicher fragt dann einzeln nach. */
export async function loadImageAssets(hashes: readonly string[]): Promise<readonly ImageAsset[]> {
  const api = (globalThis as { ecad?: Partial<Pick<EcadRendererApiM15, 'images'>> }).ecad?.images;
  if (api === undefined) throw new Error('no image api');
  const result = await api.getImages({ hashes });
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

/** So viele Bilder dürfen in voller Bildschirmgröße (2048 Punkte) nebeneinander liegen. */
const FullSizeImages = ImageCacheDefaults.maxBytes / (ImageCacheDefaults.maxEdge ** 2 * 4);

/** Größe beim Entschlüsseln, wenn `count` verschiedene Bilder sich die Grenze teilen. */
export function budgetedSize(size: ImageSize, count: number): ImageSize {
  const pixels = ImageCacheDefaults.maxBytes / 4 / Math.max(FullSizeImages, count);
  const factor = Math.min(1, Math.sqrt(pixels / (size.width * size.height)));
  return {
    width: Math.max(1, Math.floor(size.width * factor)),
    height: Math.max(1, Math.floor(size.height * factor)),
  };
}

export function createScreenImages(
  load: (hashes: readonly string[]) => Promise<readonly ImageAsset[]> = loadImageAssets,
  decode: DecodeImage = decodeImage,
): ImageCache {
  const seen = new Set<string>();
  const cache = createImageCache({
    // Gezählt wird vor dem Entschlüsseln, damit schon das erste Bild einer Ladung passt.
    load: (hashes) => {
      for (const hash of hashes) seen.add(hash);
      return load(hashes);
    },
    decode: (asset, size) => decode(asset, budgetedSize(size, seen.size)),
  });
  // Zu Beginn größer entschlüsselte Bilder: einmal neu, dann passt alles in die Grenze.
  cache.subscribe(() => {
    if (cache.byteSize > ImageCacheDefaults.maxBytes && seen.size > FullSizeImages) cache.clear();
  });
  return {
    ...cache,
    get byteSize() {
      return cache.byteSize;
    },
    clear() {
      seen.clear();
      cache.clear();
    },
  };
}

let shared: ImageCache | null = null;

export function screenImages(): ImageCache {
  shared ??= createScreenImages();
  // E2E: belegter Speicher (Abnahme: höchstens 128 MB).
  (globalThis as { __ECAD_IMAGE_BYTES__?: () => number }).__ECAD_IMAGE_BYTES__ = () =>
    shared?.byteSize ?? 0;
  return shared;
}
