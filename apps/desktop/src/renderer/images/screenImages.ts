/**
 * Bilder am Bildschirm (ADR 0094): ein Zwischenspeicher je Fenster für Zeichenfläche und Vorschauen. Die Daten
 * kommen über `image:get` aus dem offenen Projekt. Schlüssel ist der Inhalt, deshalb schadet ein Projektwechsel
 * nur bei „fehlt“; `ImageHost` leert dann.
 *
 * Grenze 128 MB auch dann, wenn viele große Bilder gleichzeitig sichtbar sind (die dürfte der Speicher aus render
 * nicht verdrängen): Ab neun gleichzeitig gebrauchten Bildern wird jedes entsprechend kleiner entschlüsselt.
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

/**
 * Alle Ansichten zählen gemeinsam. Das Fenster ist größer als ihre Zahl, sonst verdrängten sie sich gegenseitig die
 * Bilder und lüden ohne Ende neu.
 */
const RecentFrames = 8;

export function createScreenImages(
  load: (hashes: readonly string[]) => Promise<readonly ImageAsset[]> = loadImageAssets,
  decode: DecodeImage = decodeImage,
): ImageCache {
  // Nur was gerade gebraucht wird, teilt sich die Grenze; den Rest darf der Speicher aus render verdrängen.
  const lastFrame = new Map<string, number>();
  let frame = 0;
  const note = (hash: string): void => {
    lastFrame.set(hash, frame);
  };
  const neededCount = (): number => {
    let count = 0;
    for (const [hash, used] of lastFrame) {
      if (used > frame - RecentFrames) count++;
      else lastFrame.delete(hash);
    }
    return count;
  };
  const cache = createImageCache({
    load,
    decode: (asset, size) => decode(asset, budgetedSize(size, neededCount())),
  });
  // Zu Beginn größer entschlüsselte Bilder: einmal neu, dann passt alles in die Grenze.
  cache.subscribe(() => {
    if (cache.byteSize > ImageCacheDefaults.maxBytes && neededCount() > FullSizeImages) {
      cache.clear();
    }
  });
  return {
    ...cache,
    get(ref) {
      note(ref.hash);
      return cache.get(ref);
    },
    preload(refs) {
      for (const ref of refs) note(ref.hash);
      return cache.preload(refs);
    },
    beginFrame() {
      frame++;
      cache.beginFrame?.();
    },
    get byteSize() {
      return cache.byteSize;
    },
    clear() {
      lastFrame.clear();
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
