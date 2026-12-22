/**
 * M8 T10: proof that the cabinet layout plan is true to size in the PDF (ADR 0047).
 *
 * Input is the render golden display list of the sample cabinet (page `=A1+S1/4`). The written bytes
 * are read back with an own reader (object table, content stream interpreter, ToUnicode); nothing of
 * the writer's code is used for reading. All measures are compared in millimetres on the sheet.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { PageDisplayList, PdfDocumentInput } from '@ecad/core';
import { writePdf } from '../src/index';
import { latin1, parsePdf, pdfInput, streamOf, type ParsedPdf } from './helpers';

const here = dirname(fileURLToPath(import.meta.url));
const page = JSON.parse(
  readFileSync(join(here, '../../render/test/golden/page-cabinet-4.displaylist.json'), 'utf8'),
) as PageDisplayList;

const toleranceMm = 0.01;
const mmPerPoint = 25.4 / 72;

function write(extra: Partial<PdfDocumentInput> = {}): Uint8Array {
  const r = writePdf(pdfInput([page], { bookmarks: [], ...extra }));
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

const deflate = (d: Uint8Array): Uint8Array => new Uint8Array(deflateSync(d, { level: 6 }));

// ---------------------------------------------------------------------------
// Reading the PDF back
// ---------------------------------------------------------------------------

type Matrix = readonly [number, number, number, number, number, number];

/** `m` applied first, then `n` (PDF row vector convention). */
function concat(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface PdfText {
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

interface Plan {
  readonly sheet: { readonly width: number; readonly height: number };
  readonly rects: readonly Box[];
  /** Straight segments (`m … l`). */
  readonly segments: readonly Box[];
  readonly texts: readonly PdfText[];
}

function refIn(dict: string, key: string): number {
  const m = new RegExp(`/${key} \\[?(\\d+) 0 R`).exec(dict);
  if (!m) throw new Error(`/${key} missing in ${dict}`);
  return Number(m[1]);
}

const dictOf = (pdf: ParsedPdf, id: number): string => pdf.objects.get(id)?.dict ?? '';

function readToUnicode(cmap: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const block of cmap.matchAll(/beginbfchar\n([\s\S]*?)\nendbfchar/g)) {
    for (const m of (block[1] ?? '').matchAll(/<([0-9A-F]{4})> <([0-9A-F]+)>/g)) {
      const units = (m[2] ?? '').match(/.{4}/g) ?? [];
      map.set(m[1] ?? '', String.fromCharCode(...units.map((u) => parseInt(u, 16))));
    }
  }
  return map;
}

/** Reads the single page. All results are in mm on the sheet, origin top left, y downwards. */
function readPlan(bytes: Uint8Array): Plan {
  const pdf = parsePdf(bytes);
  const pages = dictOf(pdf, refIn(dictOf(pdf, 1), 'Pages'));
  expect(pages).toContain('/Count 1');
  const pageDict = dictOf(pdf, refIn(pages, 'Kids'));
  const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(pageDict);
  if (!box) throw new Error('MediaBox missing');
  const heightPt = Number(box[2]);
  const font = dictOf(pdf, refIn(pageDict, 'F1'));
  const unicode = readToUnicode(latin1(streamOf(pdf, refIn(font, 'ToUnicode'))));
  const content = latin1(streamOf(pdf, refIn(pageDict, 'Contents')));

  const rects: Box[] = [];
  const segments: Box[] = [];
  const texts: PdfText[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  const saved: Matrix[] = [];
  let textMatrix: Matrix = ctm;
  let current: { x: number; y: number } | null = null;
  let operands: string[] = [];

  const point = (x: number, y: number): { x: number; y: number } => ({
    x: (ctm[0] * x + ctm[2] * y + ctm[4]) * mmPerPoint,
    y: (heightPt - (ctm[1] * x + ctm[3] * y + ctm[5])) * mmPerPoint,
  });
  const num = (i: number): number => Number(operands[i]);

  for (const token of content.split(/\s+/).filter((t) => t.length > 0)) {
    // Operands: numbers, names, hex strings, dash arrays. Everything else is an operator.
    if (/^[-\d./<[]|\]$/.test(token)) {
      operands.push(token);
      continue;
    }
    if (token === 'q') saved.push(ctm);
    else if (token === 'Q') ctm = saved.pop() ?? ctm;
    else if (token === 'cm') ctm = concat([num(0), num(1), num(2), num(3), num(4), num(5)], ctm);
    else if (token === 're') {
      const a = point(num(0), num(1));
      const b = point(num(0) + num(2), num(1) + num(3));
      rects.push({
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        width: Math.abs(b.x - a.x),
        height: Math.abs(b.y - a.y),
      });
    } else if (token === 'm') current = point(num(0), num(1));
    else if (token === 'l') {
      const to = point(num(0), num(1));
      if (current) {
        segments.push({
          x: current.x,
          y: current.y,
          width: to.x - current.x,
          height: to.y - current.y,
        });
      }
      current = to;
    } else if (token === 'Tm') textMatrix = [num(0), num(1), num(2), num(3), num(4), num(5)];
    else if (token === 'Tj') {
      const glyphs = (operands[0] ?? '').slice(1, -1).match(/.{4}/g) ?? [];
      const text = glyphs.map((g) => unicode.get(g) ?? '\uFFFD').join('');
      texts.push({ text, ...point(textMatrix[4], textMatrix[5]) });
    }
    operands = [];
  }

  return {
    sheet: { width: Number(box[1]) * mmPerPoint, height: heightPt * mmPerPoint },
    rects,
    segments,
    texts,
  };
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= toleranceMm;

/** The one rectangle with its top left corner at (x, y). */
function rectAt(plan: Plan, x: number, y: number, width: number, height: number): Box {
  const found = plan.rects.filter(
    (r) => near(r.x, x) && near(r.y, y) && near(r.width, width) && near(r.height, height),
  );
  expect(found, `rectangle ${width} × ${height} at (${x}, ${y})`).toHaveLength(1);
  const [first] = found;
  if (!first) throw new Error(`rectangle missing at (${x}, ${y})`);
  return first;
}

// ---------------------------------------------------------------------------
// Proof
// ---------------------------------------------------------------------------

describe('cabinet layout plan as PDF', () => {
  const plan = readPlan(write());
  const all = plan.texts.map((t) => t.text);

  it('has an A3 landscape MediaBox of 420 × 297 mm', () => {
    expect(Math.abs(plan.sheet.width - 420)).toBeLessThanOrEqual(toleranceMm);
    expect(Math.abs(plan.sheet.height - 297)).toBeLessThanOrEqual(toleranceMm);
  });

  it('draws the mounting plate as 100 × 140 mm and the door as 112 × 152 mm (1:5)', () => {
    rectAt(plan, 60, 45, 100, 140);
    rectAt(plan, 230, 45, 112, 152);
  });

  it('draws the overall dimension lines with the true sheet length', () => {
    const horizontal = plan.segments.filter((s) => near(s.height, 0));
    const vertical = plan.segments.filter((s) => near(s.width, 0));
    for (const [x, length] of [
      [60, 100],
      [230, 112],
    ] as const) {
      expect(
        horizontal.some((s) => near(s.x, x) && near(s.width, length) && !near(s.y, 45)),
        `width line ${length} mm`,
      ).toBe(true);
    }
    for (const length of [140, 152]) {
      expect(
        vertical.some((s) => near(s.y, 45) && near(Math.abs(s.height), length)),
        `height line ${length} mm`,
      ).toBe(true);
    }
  });

  it('keeps every text readable through ToUnicode', () => {
    const expected = page.items.flatMap((i) =>
      i.commands.flatMap((c) => (c.op === 'text' ? [c.text] : [])),
    );
    expect(all).toEqual(expected);
    expect(all.join('')).not.toContain('\uFFFD');
  });

  it('has the dimension numbers of each view', () => {
    // Views are told apart by their position: plate left of x = 200 mm, door right of it.
    const numbers = (from: number, to: number): string[] =>
      plan.texts
        .filter((t) => t.x > from && t.x < to && t.y < 230 && t.y > 20 && /^\d+$/.test(t.text))
        .map((t) => t.text)
        .sort();
    const sorted = (values: number[]): string[] => values.map(String).sort();
    expect(numbers(30, 200)).toEqual(sorted([500, 700, 60, 420, 20, 120, 200, 200, 180]));
    expect(numbers(200, 400)).toEqual(sorted([560, 760, 115, 60, 385, 115, 645]));
  });

  it('has designations, scale and the multiplication sign', () => {
    for (const designation of ['-A1', '-A2', '-A3', '-A4', '-F1', '-F2', '-Q1', '-K1', '-K2'])
      expect(all).toContain(designation);
    for (const designation of ['-X1', '-X2', '-X3', '-P1', '-P2'])
      expect(all).toContain(designation);
    expect(all).toContain('KK1  40×60');
    expect(all).toContain('Schaltschrank S1 – Montageplatte  1:5');
    expect(all).toContain('Schaltschrank S1 – Tür  1:5');
  });

  it('is byte-identical when written twice, and true to size with compression', () => {
    expect(Buffer.from(write()).equals(Buffer.from(write()))).toBe(true);
    const packed = write({ deflate });
    expect(Buffer.from(packed).equals(Buffer.from(write({ deflate })))).toBe(true);
    expect(readPlan(packed)).toEqual(plan);
  });
});
