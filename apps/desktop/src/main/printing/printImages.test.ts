// M15-Review W4: Der Druckauftrag sagt dem Druckdokument, welche Bilder es gibt.
import { describe, expect, it } from 'vitest';
import { ok } from '@ecad/core';
import type { ImageDrawCommand, PageDisplayList, PrintJob } from '@ecad/core/contracts';
import { brokenPng } from '../../../test/brokenImage';
import { samplePng } from '@ecad/core/test-support';
import { createInlineIoClient } from '../../../test/fakes/inlineIoClient';
import { createLogger, createMemorySink } from '../logging/logger';
import { createPrintJobs } from './printJobs';

const logger = createLogger({ sink: createMemorySink(), minLevel: 'error', scope: 'print' });

const present = samplePng(1, 40, 20);
const missing = samplePng(2, 40, 20);
const broken = brokenPng(3);

const command = (ref: ImageDrawCommand['image']): ImageDrawCommand => ({
  op: 'image',
  x: 0,
  y: 0,
  width: 600,
  height: 300,
  quarterTurns: 0,
  mirrored: false,
  image: ref,
});
const pageWith = (second: ImageDrawCommand['image']): PageDisplayList => ({
  pageId: 'p',
  sheetWidth: 29_700,
  sheetHeight: 21_000,
  items: [
    {
      source: { type: 'report' },
      layerId: null,
      bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
      commands: [command(present.ref), command(second)],
    },
  ],
});
const part: PrintJob = {
  paper: 'A4',
  orientation: 'landscape',
  sheets: [{ index: 0, factor: 1, offsetX: 0, offsetY: 0 }],
};

async function printToFile(held = [present]) {
  const second = held[1] ?? missing;
  let html = '';
  const jobs = createPrintJobs({
    backend: () => ({
      printers: () => Promise.resolve([]),
      print: () => Promise.resolve(ok(null)),
      toPdf: (_job, document) => {
        html = document;
        return Promise.resolve(ok(new Uint8Array(1)));
      },
    }),
    dialogs: { pickPrintFilePath: () => Promise.resolve('out.pdf') },
    fs: { exists: () => Promise.resolve(false), writeBytes: () => Promise.resolve() },
    io: createInlineIoClient(),
    images: () => Promise.resolve(ok(held)),
    logger,
  });
  const begun = await jobs.begin({
    jobs: [part],
    target: { type: 'file', suggestedName: 'x' },
    imageHashes: [present.ref.hash, second.ref.hash],
  });
  if (!begun.ok) throw new Error(begun.error.code);
  const { token } = begun.value;
  await jobs.append({ token, pages: [pageWith(second.ref)] });
  const finished = await jobs.finish(token);
  return { finished, html };
}

describe('Bilder im Druckauftrag', () => {
  it('zeichnet das fehlende Bild als Rahmen mit Kreuz', async () => {
    const { html } = await printToFile();
    expect(html).toContain(`image/${present.ref.hash}`);
    expect(html).not.toContain(`image/${missing.ref.hash}`);
    expect(html.match(/<line /g)).toHaveLength(2);
  });
});

describe('kaputtes Bild im Druckauftrag (M15-Review W5)', () => {
  it('zeichnet den Rahmen mit Kreuz und nennt die Zahl', async () => {
    const { finished, html } = await printToFile([present, broken]);
    expect(finished).toEqual({ ok: true, value: { printedSheets: 1, brokenImages: 1 } });
    expect(html).toContain(`image/${present.ref.hash}`);
    expect(html).not.toContain(`image/${broken.ref.hash}`);
  });
});
