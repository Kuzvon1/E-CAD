/**
 * M15, Gesamtabnahme C5: Zehn Seiten mit demselben Logo gegen eine Seite. Projektdatei und Projekt-PDF wachsen um
 * weniger als 10 % der Bildgröße; in der Datei steht eine Bildzeile, im PDF ein Bildobjekt. Abgelehnte Dateien prüft
 * `io/test/image.test.ts`. Alle Dateien im Temp-Ordner des Laufs.
 */
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import {
  computeCrossReferences,
  createDocumentEditor,
  createDocumentState,
  createPage,
  getOrderedPages,
  placeImage,
  sha256Hex,
} from '@ecad/core';
import type { Command, ImageAsset } from '@ecad/core/contracts';
import { createSequentialIdGenerator } from '@ecad/core/test-support';
import { createProjectStore } from '@ecad/db';
import { buildPageDisplayListWith } from '@ecad/render';
import { metrics } from '../../../packages/core/test/textPlacementFixture';
import { createExportJobs } from '../src/main/exchange/exportJob';
import { createInlineIoClient } from './fakes/inlineIoClient';
import { logger, value } from './m15MainHelpers';

const root = mkdtempSync(join(tmpdir(), 'ecad-m15c5-'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const fontDir = new URL('../src/renderer/assets/fonts/', import.meta.url);
const loadFont = () =>
  Promise.resolve(new Uint8Array(readFileSync(new URL('NotoSans-Regular.ttf', fontDir))));

/** Rauschbild in Graustufen: lässt sich nicht kleiner packen, die Datei ist so groß wie ihr Inhalt. */
function noisePng(side: number): ImageAsset {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    return c >>> 0;
  });
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    let c = 0xffffffff;
    for (const b of body) c = (table[(c ^ b) & 255] ?? 0) ^ (c >>> 8);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE((c ^ 0xffffffff) >>> 0, body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header[8] = 8;
  const rows = Buffer.alloc(side * (side + 1));
  let x = 2463534242;
  for (let y = 0; y < side; y++) {
    for (let i = 1; i <= side; i++) {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      rows[y * (side + 1) + i] = x & 255;
    }
  }
  const bytes = new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(rows)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
  return {
    ref: { hash: sha256Hex(bytes), format: 'png', pixelWidth: side, pixelHeight: side },
    bytes,
  };
}

const logo = noisePng(700);

/** Projekt mit zehn Seiten; das Logo liegt auf den ersten `pagesWithLogo`. Ergebnis: Größen und Zählungen. */
async function build(pagesWithLogo: number) {
  const dir = mkdtempSync(join(root, 'p-'));
  const store = createProjectStore({ workDir: join(dir, 'work'), appVersion: '0', logger });
  const session = value(await store.createNew({ name: 'Logo' }));
  const snapshot = value(await session.loadDocument());
  const editor = createDocumentEditor(value(createDocumentState(snapshot)), {
    generateId: createSequentialIdGenerator('c5'),
    now: () => 0,
  });
  const run = async (command: Command): Promise<void> => {
    const changeSet = value(editor.execute(command));
    value(
      await session.applyChanges({
        sessionId: session.sessionId,
        baseRevision: session.getRevision(),
        changeSet,
      }),
    );
  };
  while (editor.getState().pages.size < 10) await run(createPage({ title: 'Seite' }));
  if (pagesWithLogo > 0) value(await session.putImages([logo]));
  for (const page of getOrderedPages(editor.getState()).slice(0, pagesWithLogo)) {
    await run(
      placeImage({
        pageId: page.id,
        origin: { x: 2_000, y: 2_000 },
        width: 4_000,
        height: 4_000,
        quarterTurns: 0,
        mirrored: false,
        image: logo.ref,
      }),
    );
  }
  const file = join(dir, 'projekt.ecad');
  value(await session.saveAs(file));
  await session.close();

  const state = editor.getState();
  const crossReferences = computeCrossReferences(state);
  const lists = getOrderedPages(state).map((page) =>
    buildPageDisplayListWith(
      page.id,
      {
        state,
        language: 'de',
        purpose: 'print',
        translate: (key) => key,
        projectInfo: {
          projectId: 'p',
          name: 'Logo',
          description: '',
          createdAt: '2026-01-01T00:00:00.000Z',
          modifiedAt: '2026-01-01T00:00:00.000Z',
          createdWithAppVersion: '0.0.0',
        },
        crossReferences,
      },
      { metrics },
    ),
  );
  const written: Uint8Array[] = [];
  const jobs = createExportJobs({
    dialogs: {
      pickExportFilePath: () => Promise.resolve(join(dir, 'projekt.pdf')),
      pickExportFolder: () => Promise.resolve(dir),
      confirmOverwriteFiles: () => Promise.resolve(true),
    },
    io: createInlineIoClient(),
    loadFont,
    images: () => Promise.resolve({ ok: true, value: pagesWithLogo > 0 ? [logo] : [] }),
    fs: {
      exists: () => Promise.resolve(false),
      writeBytes: (_path, content) => {
        written.push(content);
        return Promise.resolve();
      },
    },
    logger,
    now: () => null,
  });
  const { token } = value(
    await jobs.begin({
      target: 'pdf',
      pageCount: lists.length,
      title: 'Logo',
      suggestedName: 'logo',
      fileNames: [],
      dxf: null,
      imageHashes: pagesWithLogo > 0 ? [logo.ref.hash] : [],
      pageIds: lists.map((l) => l.pageId),
    }),
  );
  value(await jobs.append({ token, type: 'pages', pages: lists }));
  value(await jobs.finish({ token, bookmarks: [] }));
  const pdf = Buffer.from(written[0] ?? new Uint8Array());

  const db = new DatabaseSync(file, { readOnly: true });
  const rows = Number(db.prepare('SELECT count(*) AS n FROM image_blob').get()?.['n']);
  db.close();
  return {
    project: statSync(file).size,
    pdf: pdf.length,
    rows,
    objects: pdf.toString('latin1').match(/\/Subtype \/Image/g)?.length ?? 0,
    placed: lists.filter((l) => l.items.some((i) => i.commands.some((c) => c.op === 'image')))
      .length,
  };
}

describe('C5: ein Logo auf zehn Seiten', () => {
  it('Projekt und PDF wachsen um weniger als 10 % der Bildgröße; eine Zeile, ein Objekt', async () => {
    const one = await build(1);
    const ten = await build(10);
    const size = logo.bytes.length;
    expect(size).toBeGreaterThan(400_000);
    expect([one.placed, ten.placed]).toEqual([1, 10]);
    expect([one.rows, ten.rows]).toEqual([1, 1]);
    expect([one.objects, ten.objects]).toEqual([1, 1]);
    // Das Bild ist wirklich in beiden Dateien.
    expect(one.project).toBeGreaterThan(size);
    expect(one.pdf).toBeGreaterThan(size * 0.9);
    // eslint-disable-next-line no-console -- Messwerte für die Übergabe
    console.log(
      `C5: Bild ${String(size)} B, Projekt +${String(ten.project - one.project)} B, PDF +${String(ten.pdf - one.pdf)} B`,
    );
    expect(ten.project - one.project).toBeLessThan(size * 0.1);
    expect(ten.pdf - one.pdf).toBeLessThan(size * 0.1);
  });
});
