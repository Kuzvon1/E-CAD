/**
 * Bilder für die Canvas-Ausgabe (M15, ADR 0094): Der Zeichner fragt je Befehl eine Bildquelle. Der
 * Zwischenspeicher lädt Fehlendes nach, entschlüsselt mit `createImageBitmap` (kein Netz, CSP unverändert) und
 * meldet sich dann, damit neu gezeichnet wird.
 */
import { imageHeaderFits, type ImageAsset, type ImageRef } from '@ecad/core';

export type CanvasImageState =
  | { readonly status: 'ready'; readonly image: CanvasImageSource }
  | { readonly status: 'loading' }
  | { readonly status: 'missing' };

export interface CanvasImages {
  /** Stößt bei Bedarf das Laden an; wirft nie. */
  get(ref: ImageRef): CanvasImageState;
  /** Meldet neu eingetroffene Bilder (gebündelt). Ergebnis: abmelden. */
  subscribe(listener: () => void): () => void;
  /** Beginn eines vollen Bilds: was danach angefragt wird, gilt als sichtbar und wird nicht verdrängt. */
  beginFrame?(): void;
}

/** Entschlüsseltes Bild; `ImageBitmap` erfüllt die Form. */
export type DecodedImage = CanvasImageSource & {
  readonly width: number;
  readonly height: number;
  close(): void;
};

export interface ImageSize {
  readonly width: number;
  readonly height: number;
}

export type DecodeImage = (asset: ImageAsset, size: ImageSize) => Promise<DecodedImage>;

export const ImageCacheDefaults = {
  /** Längste Kante am Bildschirm in Bildpunkten. */
  maxEdge: 2048,
  /** Entschlüsselte Bilder (4 Bytes je Bildpunkt). */
  maxBytes: 128 * 1024 * 1024,
} as const;

/** Größe nach dem Verkleinern auf `maxEdge` (nie vergrößert). */
export function scaledImageSize(ref: ImageRef, maxEdge: number): ImageSize {
  const factor = Math.min(1, maxEdge / Math.max(ref.pixelWidth, ref.pixelHeight));
  return {
    width: Math.max(1, Math.round(ref.pixelWidth * factor)),
    height: Math.max(1, Math.round(ref.pixelHeight * factor)),
  };
}

/**
 * Entschlüsseln im Browser. Ohne `size` in voller Auflösung; dann müssen die Maße zum Verweis passen, sonst
 * wirft die Funktion (Prüfung vor dem Platzieren, `imageCorrupt`).
 */
export async function decodeImage(asset: ImageAsset, size?: ImageSize): Promise<DecodedImage> {
  const { pixelWidth, pixelHeight, format } = asset.ref;
  // Der Browser entschlüsselt erst in der Größe des Kopfs und verkleinert dann.
  if (!imageHeaderFits(asset)) throw new Error('decodeImage: Bildkopf passt nicht zum Verweis');
  const blob = new Blob([asset.bytes as Uint8Array<ArrayBuffer>], { type: `image/${format}` });
  const resize = size !== undefined && (size.width !== pixelWidth || size.height !== pixelHeight);
  const bitmap = await globalThis.createImageBitmap(
    blob,
    resize ? { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'high' } : {},
  );
  const wanted = size ?? { width: pixelWidth, height: pixelHeight };
  if (bitmap.width !== wanted.width || bitmap.height !== wanted.height) {
    bitmap.close();
    throw new Error('decodeImage: Maße weichen vom Verweis ab');
  }
  return bitmap;
}

export interface ImageCacheOptions {
  /** Bilddaten holen; darf fehlschlagen oder Einträge auslassen (dann „fehlt“). */
  readonly load: (hashes: readonly string[]) => Promise<readonly ImageAsset[]>;
  readonly decode?: DecodeImage | undefined;
  /** `Infinity` für den Bildexport in voller Auflösung. */
  readonly maxEdge?: number | undefined;
  readonly maxBytes?: number | undefined;
}

export interface ImageCache extends CanvasImages {
  /** Lädt die Bilder und wartet, bis sie bereit sind oder als fehlend gelten. */
  preload(refs: readonly ImageRef[]): Promise<void>;
  /** Alles verwerfen (anderes Projekt); fehlende werden danach neu versucht. */
  clear(): void;
  dispose(): void;
  /** Belegter Speicher der entschlüsselten Bilder in Bytes. */
  readonly byteSize: number;
}

interface Entry {
  state: CanvasImageState;
  bitmap: DecodedImage | null;
  bytes: number;
  /** Letzter Zugriff: laufende Nummer und Bild (`beginFrame`). */
  used: number;
  frame: number;
}

export function createImageCache(options: ImageCacheOptions): ImageCache {
  const decode = options.decode ?? decodeImage;
  const maxEdge = options.maxEdge ?? ImageCacheDefaults.maxEdge;
  const maxBytes = options.maxBytes ?? ImageCacheDefaults.maxBytes;
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  let pending: ImageRef[] = [];
  let running: Promise<void> = Promise.resolve();
  let queued = false;
  let total = 0;
  let clock = 0;
  let frame = 0;

  const touch = (entry: Entry): void => {
    entry.used = ++clock;
    entry.frame = frame;
  };

  const close = (entry: Entry): void => {
    total -= entry.bytes;
    entry.bytes = 0;
    entry.bitmap?.close();
    entry.bitmap = null;
  };

  /** Am längsten unbenutzte zuerst; was im laufenden oder vorigen Bild gebraucht wurde, bleibt. */
  const evict = (): void => {
    if (total <= maxBytes) return;
    const old = [...entries]
      .filter(([, e]) => e.bitmap !== null && e.frame < frame - 1)
      .sort(([, a], [, b]) => a.used - b.used);
    for (const [hash, entry] of old) {
      if (total <= maxBytes) return;
      close(entry);
      entries.delete(hash);
    }
  };

  const loadAssets = async (hashes: readonly string[]): Promise<readonly ImageAsset[]> => {
    try {
      return await options.load(hashes);
    } catch {
      // Ein fehlendes Bild lässt die ganze Anfrage scheitern: dann einzeln.
      if (hashes.length < 2) return [];
      const parts = await Promise.all(hashes.map((h) => loadAssets([h])));
      return parts.flat();
    }
  };

  const loadBatch = async (): Promise<void> => {
    queued = false;
    const batch = pending;
    pending = [];
    if (batch.length === 0) return;
    const wanted = batch.map((ref) => [ref, entries.get(ref.hash)] as const);
    const assets = await loadAssets(batch.map((r) => r.hash));
    const byHash = new Map(assets.map((a) => [a.ref.hash, a] as const));
    for (const [ref, entry] of wanted) {
      // `clear` hat den Eintrag inzwischen verworfen.
      if (entry === undefined || entries.get(ref.hash) !== entry) continue;
      const asset = byHash.get(ref.hash);
      let bitmap: DecodedImage | null = null;
      if (asset !== undefined) {
        try {
          bitmap = await decode(asset, scaledImageSize(asset.ref, maxEdge));
        } catch {
          bitmap = null;
        }
      }
      if (entries.get(ref.hash) !== entry) {
        bitmap?.close();
        continue;
      }
      entry.bitmap = bitmap;
      entry.bytes = bitmap === null ? 0 : bitmap.width * bitmap.height * 4;
      entry.state = bitmap === null ? { status: 'missing' } : { status: 'ready', image: bitmap };
      total += entry.bytes;
    }
    evict();
    for (const listener of listeners) listener();
  };

  const request = (ref: ImageRef): Entry => {
    const known = entries.get(ref.hash);
    if (known !== undefined) return known;
    const entry: Entry = {
      state: { status: 'loading' },
      bitmap: null,
      bytes: 0,
      used: 0,
      frame,
    };
    entries.set(ref.hash, entry);
    pending.push(ref);
    if (!queued) {
      // Alle Anfragen eines Zeichenvorgangs in einer Ladung.
      queued = true;
      running = running.then(loadBatch).catch(() => undefined);
    }
    return entry;
  };

  const clear = (): void => {
    for (const entry of entries.values()) close(entry);
    entries.clear();
    pending = [];
  };

  return {
    get(ref): CanvasImageState {
      const entry = request(ref);
      touch(entry);
      return entry.state;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    beginFrame(): void {
      frame++;
    },
    async preload(refs): Promise<void> {
      for (const ref of refs) touch(request(ref));
      await running;
    },
    clear,
    dispose(): void {
      clear();
      listeners.clear();
    },
    get byteSize() {
      return total;
    },
  };
}
