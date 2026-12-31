// M15-Review W4: Fehlende Bilder erscheinen im Druck als Rahmen mit Kreuz.
import { describe, expect, it } from 'vitest';
import type { ImageDrawCommand, PageDisplayList, PrintJob } from '@ecad/core';
import { buildPrintDocument } from '../src/index';

const hash = 'cd'.repeat(32);
const image: ImageDrawCommand = {
  op: 'image',
  x: 1000,
  y: 2000,
  width: 600,
  height: 300,
  quarterTurns: 0,
  mirrored: false,
  image: { hash, format: 'png', pixelWidth: 40, pixelHeight: 20 },
};
const page: PageDisplayList = {
  pageId: 'p',
  sheetWidth: 42_000,
  sheetHeight: 29_700,
  items: [
    {
      source: { type: 'report' },
      layerId: null,
      bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
      commands: [image],
    },
  ],
};
const job: PrintJob = {
  paper: 'A3',
  orientation: 'landscape',
  sheets: [{ index: 0, factor: 1, offsetX: 0, offsetY: 0 }],
};

describe('Bilder im Druckdokument', () => {
  it('verweist nur auf vorhandene Bilder', () => {
    const html = buildPrintDocument(job, [page], [hash]);
    expect(html).toContain(`href="image/${hash}"`);
  });

  it('zeichnet für ein fehlendes Bild den Rahmen mit Kreuz', () => {
    const html = buildPrintDocument(job, [page], []);
    expect(html).not.toContain('<image ');
    expect(html).toContain('<rect x="1000" y="2000" width="600" height="300"');
    expect(html.match(/<line /g)).toHaveLength(2);
  });
});
