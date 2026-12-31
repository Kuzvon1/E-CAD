import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  DocumentSnapshot,
  DrawCommand,
  ImageDrawCommand,
  PageDisplayList,
  PrintJob,
} from '@ecad/core';
import { buildGoldenDocument, samplePng } from '@ecad/core/test-support';
import {
  PrintContentSecurityPolicy,
  buildPageDisplayList,
  buildPrintDocument,
  displayListToSvg,
} from '../src/index';
import { pageIdBy, sceneContext, stateOf } from './helpers';

/** M15 T3 (ADR 0092): Druckdokument. */

const dir = join(dirname(fileURLToPath(import.meta.url)), 'golden');
const update = process.env['ECAD_UPDATE_GOLDEN'] === '1';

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
const stroke = { color: '#000000', width: 25, lineType: 'solid' } as const;

const page = (
  commands: DrawCommand[],
  sheetWidth = 42_000,
  sheetHeight = 29_700,
): PageDisplayList => ({
  pageId: 'p',
  sheetWidth,
  sheetHeight,
  items: [{ source: { type: 'report' }, layerId: null, bounds: full, commands }],
});
const full = { minX: 0, minY: 0, maxX: 1, maxY: 1 };

const sheet = (index: number, factor = 1, offsetX = 0, offsetY = 0) => ({
  index,
  factor,
  offsetX,
  offsetY,
});
const a3: PrintJob = { paper: 'A3', orientation: 'landscape', sheets: [sheet(0)] };

/** Jede Adresse im Dokument: Attribute und CSS. */
const addresses = (html: string): string[] => [
  ...[...html.matchAll(/(?:href|src|action|data)="([^"]*)"/g)].map((m) => m[1] ?? ''),
  ...[...html.matchAll(/url\(([^)]*)\)/g)].map((m) => (m[1] ?? '').replace(/['"]/g, '')),
];

describe('Druckdokument', () => {
  it('Golden print-a3-a4fit: Papier, Blätter, Maße', () => {
    const job: PrintJob = {
      paper: 'A4',
      orientation: 'landscape',
      sheets: [sheet(0, 0.6666666666666666, 850, 601), sheet(1, 1, 0, 0)],
    };
    const html = buildPrintDocument(job, [
      page([
        { op: 'line', x1: 1000, y1: 1000, x2: 11_000, y2: 1000, stroke },
        image,
        {
          op: 'text',
          x: 500,
          y: 900,
          text: '100  mm',
          height: 250,
          rotation: 0,
          hAlign: 'left',
          vAlign: 'baseline',
          font: 'standard',
          color: '#000000',
          scaleX: 1,
        },
      ]),
      page([], 29_700, 21_000),
    ]);
    const file = join(dir, 'print-a3-a4fit.html');
    if (update) writeFileSync(file, html, 'utf8');
    expect(existsSync(file)).toBe(true);
    expect(html).toBe(readFileSync(file, 'utf8'));
    expect(html).toContain('@page { size: 297mm 210mm; margin: 0; }');
    // 420 mm × 2/3 = 280 mm; Versatz 8,5 mm und 6,01 mm.
    expect(html).toContain(
      'width="280mm" height="198mm" viewBox="0 0 42000 29700" style="left:8.5mm;top:6.01mm"',
    );
    expect(html).toContain('width="297mm" height="210mm" viewBox="0 0 29700 21000"');
    expect(html.match(/<section>/g)).toHaveLength(2);
  });

  it('wirkliche Größe: A3 hoch und A1 quer', () => {
    for (const [paper, orientation, w, h] of [
      ['A3', 'portrait', 29_700, 42_000],
      ['A1', 'landscape', 84_100, 59_400],
    ] as const) {
      const html = buildPrintDocument({ paper, orientation, sheets: [sheet(0)] }, [page([], w, h)]);
      expect(html).toContain(`size: ${String(w / 100)}mm ${String(h / 100)}mm;`);
      expect(html).toContain(`width="${String(w / 100)}mm" height="${String(h / 100)}mm"`);
    }
  });

  it('kein Skript, keine fremde Adresse, Sperren im Dokument', () => {
    const html = buildPrintDocument(a3, [page([image])]);
    expect(html.toLowerCase()).not.toMatch(/<script|<iframe|<object|<link|<a |javascript:| on\w+=/);
    expect(html).toContain(`content="${PrintContentSecurityPolicy}"`);
    expect(addresses(html).sort()).toEqual(['font.ttf', `image/${hash}`]);
  });

  it('Texte sind maskiert: `</svg><script>` im Seitentitel', () => {
    const attack = '</svg><script>alert(1)</script><img src="https://example.invalid/x">';
    const golden = buildGoldenDocument();
    const snapshot: DocumentSnapshot = {
      ...golden,
      pages: golden.pages.map((p) => ({ ...p, title: `${attack}\u0000\ud800` })),
    };
    const state = stateOf(snapshot);
    const list = buildPageDisplayList(pageIdBy(snapshot, 'A3'), sceneContext(state, 'print'));
    expect(JSON.stringify(list)).toContain('</svg><script>');
    const job: PrintJob = { paper: 'A3', orientation: 'landscape', sheets: [sheet(0)] };
    const html = buildPrintDocument(job, [list]);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;/svg&gt;&lt;script&gt;');
    expect(html.match(/<\/svg>/g)).toHaveLength(1);
    expect(html).not.toContain('\u0000');
    expect(html).not.toContain('\ud800');
    expect(addresses(html)).toEqual(['font.ttf']);
  });

  it('fremde Angaben aus den Befehlen ergeben keine Adresse', () => {
    const html = buildPrintDocument(a3, [
      page([
        { ...image, image: { ...image.image, hash: '"/><script src=//x.invalid>' } },
        { op: 'rect', x: 0, y: 0, width: 9, height: 9, stroke: null, fill: 'url(//x.invalid)' },
      ]),
    ]);
    expect(html).not.toContain('invalid');
    expect(html).not.toContain('<image');
  });

  it('Bild in acht Lagen: dasselbe Element wie im SVG-Export, nur die Adresse anders', () => {
    const poses = ([0, 1, 2, 3] as const).flatMap((quarterTurns) =>
      [false, true].map((mirrored) => ({ ...image, quarterTurns, mirrored })),
    );
    const list = page(poses);
    const elements = (text: string): string[] =>
      (text.match(/<image [^>]*>/g) ?? []).map((e) => e.replace(/href="[^"]*"/, 'href=""'));
    const printed = elements(buildPrintDocument(a3, [list]));
    expect(printed).toHaveLength(8);
    expect(printed).toEqual(
      elements(displayListToSvg(list, { images: () => samplePng(1, 40, 20).bytes })),
    );
  });

  it('Blätter und Seiten müssen zusammenpassen', () => {
    expect(() => buildPrintDocument(a3, [])).toThrow(RangeError);
    expect(() => buildPrintDocument({ ...a3, sheets: [] }, [])).toThrow(RangeError);
  });
});
