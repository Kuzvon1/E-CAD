import { ecadError, err, ok } from '@ecad/core';
import type {
  ClipboardPayload,
  EcadImageApi,
  EcadResult,
  ImageAsset,
  Unsubscribe,
} from '@ecad/core/contracts';

/** Bilddaten zur Nutzlast: beim Kopieren holen, vor dem Einfügen ablegen (M15, ADR 0094). */
export type ClipboardImageApi = Pick<EcadImageApi, 'getImages' | 'adoptImages'>;

const imageHashes = (payload: ClipboardPayload): string[] => [
  ...new Set(payload.objects.flatMap((o) => (o.kind === 'image' ? [o.image.hash] : []))),
];

/** Fehlende Daten bleiben weg; das Einfügen lehnt das Projekt dann ab. */
async function fetchImages(
  api: ClipboardImageApi,
  hashes: readonly string[],
): Promise<readonly ImageAsset[]> {
  const all = await api.getImages({ hashes });
  if (all.ok) return all.value;
  const found: ImageAsset[] = [];
  for (const hash of hashes) {
    const one = await api.getImages({ hashes: [hash] });
    if (one.ok) found.push(...one.value);
  }
  return found;
}

/**
 * Zwischenablage im Speicher des Renderers (ADR 0017). Überlebt Seiten- und Projektwechsel, weil sie
 * außerhalb des Dokumentmodells liegt und das Payload selbsttragend ist. Bilder holt sie sofort beim Kopieren:
 * Danach darf das Projekt geschlossen werden.
 */
export class ClipboardStore {
  #payload: ClipboardPayload | null = null;
  #images: Promise<readonly ImageAsset[]> | null = null;
  readonly #imageApi: ClipboardImageApi | undefined;
  readonly #listeners = new Set<() => void>();

  constructor(imageApi?: ClipboardImageApi) {
    this.#imageApi = imageApi;
  }

  get(): ClipboardPayload | null {
    return this.#payload;
  }

  set(payload: ClipboardPayload | null): void {
    this.#payload = payload;
    const hashes = payload === null ? [] : imageHashes(payload);
    this.#images =
      hashes.length === 0 || this.#imageApi === undefined
        ? null
        : fetchImages(this.#imageApi, hashes).catch(() => []);
    for (const listener of [...this.#listeners]) listener();
  }

  /**
   * Zur jetzigen Nutzlast: legt ihre Bilder im offenen Projekt ab, vor dem Befehl, der auf sie verweist.
   * `null`: Es gibt keine.
   */
  imageAdopter(): (() => Promise<EcadResult<null>>) | null {
    const images = this.#images;
    const api = this.#imageApi;
    if (images === null || api === undefined) return null;
    return async () => {
      const assets = await images;
      if (assets.length === 0) return ok(null);
      try {
        return await api.adoptImages({ images: assets });
      } catch {
        return err(ecadError('INTERNAL'));
      }
    };
  }

  /** Für `useSyncExternalStore`. */
  readonly subscribe = (listener: () => void): Unsubscribe => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): ClipboardPayload | null => this.#payload;
}
