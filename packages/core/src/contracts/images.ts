import type { ClipboardPayload } from './editing';
import type { Command } from './commands';
import type { EntityId, PageObjectBase } from './document';
import type { EcadResult } from './errors';
import type { Coord, Point } from './geometry';

/**
 * Bilder in Schriftfeldvorlagen und auf Seiten (M15). Ablage und Leser: docs/adr/0094-bilder.md, Persistenz: 0095.
 *
 * Das Dokument kennt nur Verweise (`ImageRef`), nie Bilddaten. Die Daten liegen einmal je Inhalt in der Projektdatei
 * (Tabelle `image_blob`), Schlüssel ist die SHA-256-Prüfsumme der bereinigten Datei. Daten ändern sich nie; ein anderes
 * Bild ist ein anderer Schlüssel. Deshalb brauchen Undo und Redo keine Sonderbehandlung.
 */
export const ImageFormats = ['png', 'jpeg'] as const;
export type ImageFormat = (typeof ImageFormats)[number];

export const ImageLimits = {
  /** Gewählte Datei, vor dem Lesen geprüft. */
  maxSourceBytes: 20 * 1024 * 1024,
  /** Bereinigte Datei, wie sie gespeichert wird. */
  maxStoredBytes: 10 * 1024 * 1024,
  maxEdgePixels: 10_000,
  maxPixels: 25_000_000,
  /** PNG: Länge der entpackten Zeilen, aus dem Kopf berechnet und als Obergrenze beim Entpacken gesetzt. */
  maxDecodedBytes: 100 * 1024 * 1024,
  /** JPEG: Durchgänge (progressiv); mehr dienen nur dazu, Leser anzuhalten. */
  maxJpegScans: 64,
  /** Summe und Zahl in einer Projektdatei, auch gerade unbenutzte. */
  maxTotalBytes: 100 * 1024 * 1024,
  maxImages: 500,
  /** Summe der Bilder in einer Makro- oder Vorlagendatei (vor Base64). */
  maxEmbeddedBytes: 8 * 1024 * 1024,
  hashPattern: '^[0-9a-f]{64}$',
  /** Kleinste Kantenlänge auf dem Blatt. */
  minEdge: 100,
} as const;

/** Verweis auf ein Bild. Maße in Bildpunkten stehen hier, damit Layout und Prüfung ohne die Daten auskommen. */
export interface ImageRef {
  readonly hash: string;
  readonly format: ImageFormat;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
}

/** Bild mit Daten, nur auf dem Weg zwischen Ablage, Worker, Zwischenspeicher und Ausgabe. */
export interface ImageAsset {
  readonly ref: ImageRef;
  readonly bytes: Uint8Array;
}

/** Bild in JSON-Dateien (Makro, Schriftfeldvorlage). */
export interface EmbeddedImage {
  readonly ref: ImageRef;
  /** Base64 ohne Zeilenumbruch. */
  readonly data: string;
}

/**
 * Lage: erst waagerecht spiegeln, dann im Uhrzeigersinn drehen, dann in das Rechteck `origin`/`width`/`height` einpassen
 * (Rechteck NACH der Drehung, wie es auf dem Blatt liegt). Bei 90° und 270° entspricht `width` der Bildhöhe.
 */
export interface ImagePlacement {
  readonly origin: Point;
  readonly width: Coord;
  readonly height: Coord;
  readonly quarterTurns: 0 | 1 | 2 | 3;
  readonly mirrored: boolean;
}

/** Seitenobjekt. Integration: `PageObject` und `PageObjectKinds`, gespeichert in `page_object.data`. */
export interface ImageObject extends PageObjectBase, ImagePlacement {
  readonly kind: 'image';
  readonly image: ImageRef;
}

/** Bild im Schriftfeld. Integration: `TemplateGraphic`. */
export interface TemplateImageGraphic extends ImagePlacement {
  readonly kind: 'image';
  readonly image: ImageRef;
}

/** Zeichenbefehl. Integration: `DrawCommand`. Koordinaten ganzzahlig wie bei den übrigen Befehlen. */
export interface ImageDrawCommand {
  readonly op: 'image';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly quarterTurns: 0 | 1 | 2 | 3;
  readonly mirrored: boolean;
  readonly image: ImageRef;
}

/** Bilddaten für Ausgaben (PDF, SVG, Druck). `null`: fehlt, dann zeichnet die Ausgabe einen Rahmen mit Kreuz. */
export type ImageBytesProvider = (hash: string) => Uint8Array | null;

// ---------------------------------------------------------------------------
// Leser (io, läuft nur im Worker)
// ---------------------------------------------------------------------------

/** `params.reason` bei `VALIDATION_FAILED`; Texte `images.reason.<Grund>`. */
export const ImageErrorReasons = [
  'imageNotSupported',
  'imageTooLarge',
  'imageTooManyPixels',
  'imageCorrupt',
  'imageCmyk',
  'imageLimitReached',
  'imageMissing',
] as const;
export type ImageErrorReason = (typeof ImageErrorReasons)[number];

/** Anfangslage aus der EXIF-Drehung; die Angabe selbst wird mit den Metadaten entfernt. */
export type ImageOrientation = Pick<ImagePlacement, 'quarterTurns' | 'mirrored'>;

export interface ReadImageOutcome {
  readonly asset: ImageAsset;
  readonly orientation: ImageOrientation;
}

/** Injiziert, io hat keine Node-APIs. `inflate` wirft bei mehr als `maxOutputLength` Bytes. */
export interface ImageCodecs {
  readonly inflate: (data: Uint8Array, maxOutputLength: number) => Uint8Array;
  readonly sha256: (data: Uint8Array) => string;
}

/**
 * io `readImage`: Format am Inhalt erkennen, Aufbau streng prüfen, bereinigte Datei neu zusammensetzen.
 * - PNG: Prüfsummen, Reihenfolge, Maße; ganz entpacken und Zeilenfilter prüfen. Behalten: IHDR, PLTE, tRNS, IDAT, IEND.
 * - JPEG: Baseline, erweitert und progressiv mit 8 Bit und einem oder drei Kanälen. Entfernt: alle APPn und COM.
 *   Behalten: nur eine selbst geschriebene Adobe-Marke, wenn die Farbumsetzung sonst mehrdeutig wäre.
 * Daten hinter dem Dateiende entfallen. `readImage` auf dem Ergebnis liefert dieselben Bytes (Test).
 */
export type ReadImage = (bytes: Uint8Array, codecs: ImageCodecs) => EcadResult<ReadImageOutcome>;

export interface ImageWorkerTaskMap {
  readImage: { input: { readonly bytes: Uint8Array }; output: ReadImageOutcome };
  /** Bilder aus Zwischenablage, Makro oder Vorlage: Inhalt muss schon bereinigt sein und zum Schlüssel passen. */
  verifyImages: { input: { readonly images: readonly ImageAsset[] }; output: null };
  /** Vor einer Ausgabe: Prüfsummen der Bilder, die sich nicht lesen lassen. */
  findBrokenImages: {
    input: { readonly images: readonly ImageAsset[] };
    output: readonly string[];
  };
}

// ---------------------------------------------------------------------------
// Ablage (db)
// ---------------------------------------------------------------------------

/**
 * Integration: `ProjectDocumentSession` erweitert `ImageStore`.
 * - `putImages` ist unabhängig von ChangeSets und Revision, wiederholbar, setzt nicht dirty.
 * - `applyChanges` lehnt einen neuen Verweis ohne Daten ab (`imageMissing`). Beim Laden fehlt ein Bild nur mit Warnung.
 * - Unbenutzte Daten entfernt nur das Öffnen: nicht im Dokument und in keinem abgelegten Revisionsstand
 *   (`revision_state_image`).
 */
export interface ImageStore {
  putImages(images: readonly ImageAsset[]): Promise<EcadResult<null>>;
  /** Fehlt es: `VALIDATION_FAILED` mit `imageMissing`. */
  getImages(hashes: readonly string[]): Promise<EcadResult<readonly ImageAsset[]>>;
}

/** core: alle Verweise, ohne Doppel, nach `hash` sortiert (Seitenobjekte und Vorlagen). */
export type CollectImageRefs = (source: {
  readonly pageObjects: Iterable<{ readonly kind: string }>;
  readonly titleBlockTemplates: Iterable<{ readonly definition: unknown }>;
}) => readonly ImageRef[];

// ---------------------------------------------------------------------------
// Befehle (core)
// ---------------------------------------------------------------------------

export interface PlaceImageInput extends ImagePlacement {
  readonly pageId: EntityId;
  /** Standard: mitgelieferter Layer `graphics`. */
  readonly layerId?: EntityId | undefined;
  readonly image: ImageRef;
}

export interface ImageCommandFactories {
  placeImage(input: PlaceImageInput): Command;
  updateImage(objectId: EntityId, patch: Partial<ImagePlacement & { image: ImageRef }>): Command;
}

/** Zwischenablage im Renderer: Nutzlast und ihre Bilder, damit das Einfügen in ein anderes Projekt geht. */
export interface ClipboardEntry {
  readonly payload: ClipboardPayload;
  readonly images: readonly ImageAsset[];
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

export const ImageIpcInvokeChannels = {
  importImage: 'image:import',
  getImages: 'image:get',
  adoptImages: 'image:adopt',
} as const;
export type ImageIpcInvokeChannel =
  (typeof ImageIpcInvokeChannels)[keyof typeof ImageIpcInvokeChannels];

export interface ImageIpcInvokeMap {
  /** Dialog, Größe per `stat`, Worker `readImage`, Ablage. Nur mit offenem Projekt. */
  'image:import': {
    request: undefined;
    response: ReadImageOutcome & { readonly fileName: string };
  };
  'image:get': {
    request: { readonly hashes: readonly string[] };
    response: readonly ImageAsset[];
  };
  /** Vor dem Befehl aufrufen, der auf die Bilder verweist. Vorhandene Schlüssel werden übersprungen. */
  'image:adopt': { request: { readonly images: readonly ImageAsset[] }; response: null };
}

export type EcadImageApi = {
  readonly [K in keyof typeof ImageIpcInvokeChannels]: (
    request: ImageIpcInvokeMap[(typeof ImageIpcInvokeChannels)[K]]['request'],
  ) => Promise<EcadResult<ImageIpcInvokeMap[(typeof ImageIpcInvokeChannels)[K]]['response']>>;
};
