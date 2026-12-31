/** Große Bilder für `m15-perf`: im Fenster erzeugte JPEG-Dateien, über die Ablage der Datei in ein Projekt gelegt. */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { ImageAsset, Logger } from '@ecad/core/contracts';
import { createProjectStore } from '@ecad/db';

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

/** `count` verschiedene JPEG mit Rauschen und Flächen. */
export async function noisyImages(
  page: Page,
  count: number,
  width: number,
  height: number,
): Promise<ImageAsset[]> {
  const out: ImageAsset[] = [];
  for (let i = 0; i < count; i += 1) {
    const base64 = await page.evaluate(
      async ([w = 0, h = 0, seed = 0]) => {
        const canvas = new OffscreenCanvas(w, h);
        const ctx = canvas.getContext('2d');
        if (ctx === null) throw new Error('canvas');
        const tile = new ImageData(256, 256);
        let x = seed * 7919 + 1;
        for (let p = 0; p < tile.data.length; p += 1) {
          x ^= x << 13;
          x ^= x >>> 17;
          x ^= x << 5;
          tile.data[p] = p % 4 === 3 ? 255 : 160 + (x & 63);
        }
        for (let ty = 0; ty < h; ty += 256)
          for (let tx = 0; tx < w; tx += 256) ctx.putImageData(tile, tx, ty);
        ctx.fillStyle = '#1d4ed8';
        ctx.font = `bold ${String(h / 4)}px sans-serif`;
        ctx.fillText(`Bild ${String(seed + 1)}`, w / 10, h / 2);
        const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let text = '';
        for (let p = 0; p < bytes.length; p += 0x8000)
          text += String.fromCharCode(...bytes.subarray(p, p + 0x8000));
        return btoa(text);
      },
      [width, height, i],
    );
    const bytes = new Uint8Array(Buffer.from(base64, 'base64'));
    out.push({
      ref: {
        hash: createHash('sha256').update(bytes).digest('hex'),
        format: 'jpeg',
        pixelWidth: width,
        pixelHeight: height,
      },
      bytes,
    });
  }
  return out;
}

export interface Placement {
  readonly asset: number;
  readonly pageIndex: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Kopie von `source` als `target` mit Bildern; `placements` je Seite in Seitenreihenfolge. */
export async function addImages(
  source: string,
  target: string,
  assets: readonly ImageAsset[],
  placements: (pageIndex: number) => readonly Placement[],
): Promise<void> {
  const { createDocumentEditor, createDocumentState, getOrderedPages, placeImage } =
    await import('@ecad/core');
  const workDir = mkdtempSync(join(tmpdir(), 'ecad-img-work-'));
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const copy = join(workDir, 'quelle.ecad');
  copyFileSync(source, copy);
  const opened = await store.open(copy);
  if (!opened.ok) throw new Error(opened.error.code);
  const { session } = opened.value;
  const loaded = await session.loadDocument();
  if (!loaded.ok) throw new Error(loaded.error.code);
  const state = createDocumentState(loaded.value);
  if (!state.ok) throw new Error(state.error.code);
  let serial = 0;
  const editor = createDocumentEditor(state.value, {
    generateId: () => `cd000000-0000-4000-8000-${String((serial += 1)).padStart(12, '0')}`,
    now: () => 0,
  });
  const stored = await session.putImages(assets);
  if (!stored.ok) throw new Error(JSON.stringify(stored.error));
  for (const [index, page] of getOrderedPages(state.value).entries()) {
    for (const p of placements(index)) {
      const asset = assets[p.asset];
      if (asset === undefined) continue;
      const changes = editor.execute(
        placeImage({
          pageId: page.id,
          origin: { x: p.x, y: p.y },
          width: p.width,
          height: p.height,
          quarterTurns: 0,
          mirrored: false,
          image: asset.ref,
        }),
      );
      if (!changes.ok) throw new Error(changes.error.code);
      const applied = await session.applyChanges({
        sessionId: session.sessionId,
        baseRevision: session.getRevision(),
        changeSet: changes.value,
      });
      if (!applied.ok) throw new Error(applied.error.code);
    }
  }
  const saved = await session.saveAs(target);
  if (!saved.ok) throw new Error(saved.error.code);
  await session.close();
}

/** Projekt mit `pages` leeren A3-Seiten (Rahmen und Schriftfeld). */
export async function writeEmptyPagesProject(root: string, pages: number): Promise<string> {
  const { createDocumentEditor, createDocumentState, createPage } = await import('@ecad/core');
  const workDir = mkdtempSync(join(tmpdir(), 'ecad-empty-work-'));
  const store = createProjectStore({ workDir, appVersion: '0.0.0', logger: silent });
  const created = await store.createNew({ name: 'Leer' });
  if (!created.ok) throw new Error(created.error.code);
  const session = created.value;
  const loaded = await session.loadDocument();
  if (!loaded.ok) throw new Error(loaded.error.code);
  const state = createDocumentState(loaded.value);
  if (!state.ok) throw new Error(state.error.code);
  let serial = 0;
  const editor = createDocumentEditor(state.value, {
    generateId: () => `ef000000-0000-4000-8000-${String((serial += 1)).padStart(12, '0')}`,
    now: () => 0,
  });
  while (editor.getState().pages.size < pages) {
    const changes = editor.execute(createPage({ title: 'Leer' }));
    if (!changes.ok) throw new Error(changes.error.code);
    const applied = await session.applyChanges({
      sessionId: session.sessionId,
      baseRevision: session.getRevision(),
      changeSet: changes.value,
    });
    if (!applied.ok) throw new Error(applied.error.code);
  }
  const file = join(root, `leer-${String(pages)}.ecad`);
  const saved = await session.saveAs(file);
  if (!saved.ok) throw new Error(saved.error.code);
  await session.close();
  return file;
}
