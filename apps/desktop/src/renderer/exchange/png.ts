import { ExportJobLimits, type PageDisplayList } from '@ecad/core/contracts';
import {
  createImageCache,
  paintItems,
  StandardFontFamily,
  type Context2DLike,
  type ImageCache,
} from '@ecad/render';
import { loadImageAssets } from '../images/screenImages';
import { pageImageRefs } from './exportImages';
import type { SheetSize } from './exportSheets';

/** Pixelmaße eines Blatts (1/100 mm) bei `dpi`. */
export function pngSize(size: SheetSize, dpi: number): SheetSize {
  return {
    width: Math.max(1, Math.round((size.width * dpi) / 2540)),
    height: Math.max(1, Math.round((size.height * dpi) / 2540)),
  };
}

export function pngTooLarge(size: SheetSize, dpi: number): boolean {
  const pixels = pngSize(size, dpi);
  return pixels.width * pixels.height > ExportJobLimits.maxPngPixels;
}

/** Teilmenge von `HTMLCanvasElement`, Tests übergeben eine Attrappe. */
export interface PngCanvas {
  width: number;
  height: number;
  getContext(type: '2d'): Context2DLike | null;
  toBlob(callback: (blob: Blob | null) => void, type: string): void;
}

function defaultCanvas(): PngCanvas {
  return document.createElement('canvas');
}

/** M15: Bilder in voller Auflösung, erst geladen, dann gezeichnet. */
async function fullImages(page: PageDisplayList): Promise<ImageCache | undefined> {
  const refs = pageImageRefs([page]);
  if (refs.length === 0) return undefined;
  const cache = createImageCache({ load: loadImageAssets, maxEdge: Infinity, maxBytes: Infinity });
  await cache.preload(refs);
  return cache;
}

/** Druckausgabe auf weißem Blatt als PNG (Canvas-Backend ohne LOD, ADR 0051). */
export async function renderPng(
  page: PageDisplayList,
  dpi: number,
  createCanvas: () => PngCanvas = defaultCanvas,
): Promise<Uint8Array> {
  // Ohne geladene Schrift zeichnete der Canvas eine Ersatzschrift.
  if (typeof document !== 'undefined' && 'fonts' in document) {
    await document.fonts.load(`16px ${StandardFontFamily}`);
  }
  const images = await fullImages(page);
  const size = pngSize({ width: page.sheetWidth, height: page.sheetHeight }, dpi);
  const canvas = createCanvas();
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new Error('canvas not available');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size.width, size.height);
  paintItems(ctx, page.items, dpi / 2540, undefined, images);
  images?.dispose();
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result === null) reject(new Error('png encoding failed'));
      else resolve(result);
    }, 'image/png');
  });
  // Speicher der Zeichenfläche sofort freigeben.
  canvas.width = 0;
  canvas.height = 0;
  return new Uint8Array(await blob.arrayBuffer());
}
