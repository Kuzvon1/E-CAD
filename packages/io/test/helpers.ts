import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { expect } from 'vitest';
import type { DisplayItem, DrawCommand, PageDisplayList, PdfDocumentInput } from '@ecad/core';

const here = dirname(fileURLToPath(import.meta.url));
export const goldenDir = join(here, 'golden');
const update = process.env['ECAD_UPDATE_GOLDEN'] === '1';

/** Gebündelte Schrift der App (nur gelesen, nicht kopiert). */
export const fontPath = join(
  here,
  '../../../apps/desktop/src/renderer/assets/fonts/NotoSans-Regular.ttf',
);

let fontCache: Uint8Array | null = null;
export function notoSans(): Uint8Array {
  fontCache ??= new Uint8Array(readFileSync(fontPath));
  return fontCache;
}

/** Bytegleicher Vergleich mit einer Golden-Datei; Aktualisierung nur mit ECAD_UPDATE_GOLDEN=1. */
export function expectGoldenBytes(name: string, actual: Uint8Array): void {
  const file = join(goldenDir, name);
  if (update) {
    mkdirSync(goldenDir, { recursive: true });
    writeFileSync(file, actual);
    return;
  }
  expect(existsSync(file), `Golden-Datei fehlt: ${name} (ECAD_UPDATE_GOLDEN=1)`).toBe(true);
  const expected = new Uint8Array(readFileSync(file));
  expect(actual.length, `Länge ${name}`).toBe(expected.length);
  expect(Buffer.from(actual).equals(Buffer.from(expected)), `Bytes ${name}`).toBe(true);
}

export const latin1 = (b: Uint8Array): string => Buffer.from(b).toString('latin1');

export const stroke = { color: '#000000', width: 35, lineType: 'solid' as const };

export function item(
  commands: DrawCommand[],
  source: DisplayItem['source'] = { type: 'report' },
): DisplayItem {
  return {
    source,
    layerId: null,
    bounds: { minX: 0, minY: 0, maxX: 42000, maxY: 29700 },
    commands,
  };
}

const text = (
  x: number,
  y: number,
  t: string,
  extra: Partial<Extract<DrawCommand, { op: 'text' }>> = {},
): DrawCommand => ({
  op: 'text',
  x,
  y,
  text: t,
  height: 350,
  rotation: 0,
  hAlign: 'left',
  vAlign: 'baseline',
  font: 'standard',
  color: '#000000',
  scaleX: 1,
  ...extra,
});

/** Synthetische A3-quer-Seite mit allen Befehlsarten, Linienarten und Textausrichtungen. */
export function allCommandsPage(): PageDisplayList {
  return {
    pageId: 'report:terminalPlan:0',
    sheetWidth: 42000,
    sheetHeight: 29700,
    items: [
      item(
        [
          {
            op: 'rect',
            x: 1000,
            y: 500,
            width: 40500,
            height: 28700,
            stroke: { ...stroke, width: 50 },
            fill: null,
          },
        ],
        { type: 'frame' },
      ),
      item([
        { op: 'line', x1: 2000, y1: 2000, x2: 12000, y2: 2000, stroke },
        {
          op: 'line',
          x1: 2000,
          y1: 2500,
          x2: 12000,
          y2: 2500,
          stroke: { ...stroke, lineType: 'dashed' },
        },
        {
          op: 'line',
          x1: 2000,
          y1: 3000,
          x2: 12000,
          y2: 3000,
          stroke: { ...stroke, lineType: 'dotted' },
        },
        {
          op: 'line',
          x1: 2000,
          y1: 3500,
          x2: 12000,
          y2: 3500,
          stroke: { color: '#cc0000', width: 25, lineType: 'dashDot' },
        },
        {
          op: 'line',
          x1: 2000,
          y1: 4000,
          x2: 12000,
          y2: 4000,
          stroke: { color: '#0000ff', width: 25, lineType: 'dashDotDot' },
        },
        {
          op: 'polyline',
          points: [14000, 2000, 16000, 4000, 18000, 2000],
          closed: false,
          stroke,
          fill: null,
        },
        {
          op: 'polyline',
          points: [19000, 2000, 21000, 4000, 23000, 2000],
          closed: true,
          stroke,
          fill: '#ffff00',
        },
        { op: 'rect', x: 24000, y: 2000, width: 3000, height: 2000, stroke: null, fill: '#808080' },
        { op: 'circle', cx: 30000, cy: 3000, r: 1000, stroke, fill: null },
        { op: 'circle', cx: 33000, cy: 3000, r: 1000, stroke: null, fill: '#00ff00' },
        { op: 'arc', cx: 36000, cy: 3000, r: 1000, startAngle: 0, sweepAngle: 90_000, stroke },
        {
          op: 'arc',
          cx: 39000,
          cy: 3000,
          r: 1000,
          startAngle: 45_000,
          sweepAngle: -270_000,
          stroke,
        },
      ]),
      item([
        text(2000, 8000, 'Klemmenleiste -X1 links'),
        text(21000, 9000, 'Mitte: Größe ±5 % – 2,5 mm² µF Ω 20 °C', { hAlign: 'center' }),
        text(40000, 10000, 'Rechts ÄÖÜ äöü ß', { hAlign: 'right', color: '#333333' }),
        text(5000, 20000, 'Gedreht 90°', { rotation: 90_000 }),
        text(10000, 20000, 'Gedreht -45°', { rotation: -45_000, hAlign: 'center' }),
        text(15000, 20000, 'Gestaucht scaleX 0,5', { scaleX: 0.5 }),
        text(15000, 21000, '=A1+S1-K1 "Zitat"', { height: 250 }),
      ]),
    ],
  };
}

export function pdfInput(
  pages: PageDisplayList[],
  extra: Partial<PdfDocumentInput> = {},
): PdfDocumentInput {
  return {
    pages,
    metadata: {
      title: 'Klemmenplan Förderband',
      author: 'Prüfer',
      subject: 'M5 Golden',
      creator: 'ECAD Studio',
      creationDate: null,
    },
    font: { bytes: notoSans() },
    subsetFont: true,
    deflate: null,
    bookmarks: [{ title: 'Klemmenleiste -X1', pageIndex: 0 }],
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// Kleiner PDF-Strukturleser für Tests (xref, Objekte, Ströme)
// ---------------------------------------------------------------------------

export interface ParsedPdf {
  readonly header: string;
  readonly objects: Map<number, { dict: string; stream: Uint8Array | null; offset: number }>;
  readonly trailer: string;
  readonly startxref: number;
}

/** Liest xref und alle Objekte, prüft dabei jede Byte-Position der Querverweistabelle. */
export function parsePdf(bytes: Uint8Array): ParsedPdf {
  const s = latin1(bytes);
  expect(s.startsWith('%PDF-1.7\n')).toBe(true);
  expect(s.endsWith('%%EOF\n')).toBe(true);
  const m = /startxref\n(\d+)\n%%EOF\n$/.exec(s);
  expect(m).not.toBeNull();
  const startxref = Number(m?.[1]);
  expect(s.slice(startxref, startxref + 5)).toBe('xref\n');
  const head = /^xref\n0 (\d+)\n/.exec(s.slice(startxref));
  expect(head).not.toBeNull();
  const size = Number(head?.[1]);
  const tableStart = startxref + (head?.[0].length ?? 0);
  const objects: ParsedPdf['objects'] = new Map();
  expect(s.slice(tableStart, tableStart + 20)).toBe('0000000000 65535 f\r\n');
  for (let i = 1; i < size; i++) {
    const entry = s.slice(tableStart + i * 20, tableStart + i * 20 + 20);
    expect(entry).toMatch(/^\d{10} 00000 n\r\n$/);
    const offset = Number(entry.slice(0, 10));
    const objHead = `${i} 0 obj\n`;
    expect(s.slice(offset, offset + objHead.length), `Objekt ${i} an ${offset}`).toBe(objHead);
    const bodyStart = offset + objHead.length;
    const end = s.indexOf('\nendobj\n', bodyStart);
    const streamAt = s.indexOf('\nstream\n', bodyStart);
    if (streamAt >= 0 && streamAt < end) {
      const dict = s.slice(bodyStart, streamAt);
      const len = Number(/\/Length (\d+)/.exec(dict)?.[1]);
      const dataStart = streamAt + 8;
      expect(s.slice(dataStart + len, dataStart + len + 18), `Stromende ${i}`).toBe(
        '\nendstream\nendobj\n',
      );
      objects.set(i, { dict, stream: bytes.slice(dataStart, dataStart + len), offset });
    } else {
      objects.set(i, { dict: s.slice(bodyStart, end), stream: null, offset });
    }
  }
  const trailerAt = tableStart + size * 20;
  const trailer = s.slice(trailerAt, s.indexOf('startxref', trailerAt));
  expect(trailer.startsWith('trailer\n')).toBe(true);
  expect(trailer).toContain(`/Size ${size}`);
  return { header: s.slice(0, 9), objects, trailer, startxref };
}

/** Strom eines Objekts, bei /FlateDecode entpackt. */
export function streamOf(pdf: ParsedPdf, id: number): Uint8Array {
  const o = pdf.objects.get(id);
  if (!o?.stream) throw new Error(`Objekt ${id} hat keinen Strom`);
  return o.dict.includes('/FlateDecode') ? new Uint8Array(inflateSync(o.stream)) : o.stream;
}

/**
 * Bester von höchstens drei Läufen in Millisekunden: Parallele Testdateien streuen Einzelmessungen stark.
 * Weitere Läufe entfallen, sobald einer unter `limit` liegt.
 */
export function bestOf(limit: number, run: () => void): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 3 && best >= limit; i++) {
    const t0 = performance.now();
    run();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}
