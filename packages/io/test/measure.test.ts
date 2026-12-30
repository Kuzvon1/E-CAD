/** Messleser für Druckdateien (M15 T2, ADR 0092). */
import { deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { PageDisplayList } from '@ecad/core';
import { createPdfWriter, measurePrintFile } from '../src/index';
import { item, pdfInput, stroke } from './helpers';

const inflate = (data: Uint8Array, maxOutputLength: number): Uint8Array =>
  inflateSync(data, { maxOutputLength });
const deflate = (data: Uint8Array): Uint8Array => new Uint8Array(deflateSync(data));

function measure(bytes: Uint8Array) {
  const r = measurePrintFile(bytes, inflate);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

/** A4 hoch mit einer Strecke von 100 mm waagerecht und senkrecht und einem Rechteck 100 × 50 mm. */
const page: PageDisplayList = {
  pageId: 'a',
  sheetWidth: 21_000,
  sheetHeight: 29_700,
  items: [
    item([
      { op: 'line', x1: 2_000, y1: 3_000, x2: 12_000, y2: 3_000, stroke },
      { op: 'line', x1: 2_000, y1: 3_000, x2: 2_000, y2: 13_000, stroke },
      { op: 'rect', x: 4_000, y: 15_000, width: 10_000, height: 5_000, stroke, fill: null },
    ]),
  ],
};

describe('eigenes PDF', () => {
  it.each([
    ['ungepackt, klassisch', false, false],
    ['gepackt, mit Sprüngen und Objektströmen', true, true],
  ])('%s: Blattmaß und 100 mm', (_name, packed, links) => {
    const writer = createPdfWriter({
      ...pdfInput([], { deflate: packed ? deflate : null }),
      pageIds: ['a'],
    });
    if (!writer.ok) throw new Error('writer');
    writer.value.addPage(
      links
        ? {
            ...page,
            links: [
              { box: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, target: { pageId: 'a', point: null } },
            ],
          }
        : page,
    );
    const result = writer.value.finish([]);
    if (!result.ok) throw new Error('pdf');
    const [measured] = measure(result.value);
    expect(measured?.width).toBeCloseTo(21_000, 0);
    expect(measured?.height).toBeCloseTo(29_700, 0);
    const found = measured?.lines.map((l) =>
      [l.x1, l.y1, l.x2, l.y2].map((v) => Math.round(v / 10) * 10),
    );
    expect(found).toEqual([
      [2_000, 3_000, 12_000, 3_000],
      [2_000, 3_000, 2_000, 13_000],
      [4_000, 15_000, 14_000, 15_000],
      [14_000, 15_000, 14_000, 20_000],
      [14_000, 20_000, 4_000, 20_000],
      [4_000, 20_000, 4_000, 15_000],
    ]);
    const first = measured?.lines[0];
    expect(Math.abs((first?.x2 ?? 0) - (first?.x1 ?? 0) - 10_000)).toBeLessThan(1);
  });
});

/** Aufbau wie bei Chromium: geschachtelter Seitenbaum, Formen mit Matrix, Texte, Bild im Strom. */
function handmade(content: string, form = ''): Uint8Array {
  const stream = (dict: string, data: string): string =>
    `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 595.2756 841.8898] >>',
    '<< /Type /Pages /Parent 2 0 R /Kids [4 0 R] /Count 1 /Resources << /XObject << /X1 6 0 R >> >> >>',
    '<< /Type /Page /Parent 3 0 R /Contents [5 0 R] /Note (\\) 7 0 obj) >>',
    stream('', content),
    stream(
      '/Type /XObject /Subtype /Form /Matrix [1 0 0 1 10 0] /Resources << /XObject << /X1 6 0 R >> >>',
      form,
    ),
  ];
  const body = objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('');
  return Uint8Array.from(Buffer.from(`%PDF-1.4\n${body}%%EOF\n`, 'latin1'));
}

describe('fremder Aufbau', () => {
  it('cm, q/Q, Formen, Kurven, Texte und unsichtbare Pfade', () => {
    const [measured] = measure(
      handmade(
        'q .75 0 0 -.75 0 841.8898 cm 0 0 100 100 re W n BT (Text \\) m l S) Tj ET\n' +
          '10 20 m 110 20 l S Q 0 0 m 5 5 l n 1 1 m 2 2 3 3 4 4 c S /X1 Do BI /W 1 ID x y EI',
        '0 0 m 100 0 l h S',
      ),
    );
    const mm = (pt: number): number => (pt * 2540) / 72;
    const lines = measured?.lines ?? [];
    expect(lines).toHaveLength(3);
    expect(lines[0]?.x2).toBeCloseTo(mm(82.5), 3);
    expect(lines[0]?.y1).toBeCloseTo(mm(15), 3);
    expect(lines[1]).toMatchObject({ x1: mm(10), x2: mm(110) });
    expect(measured?.width).toBeCloseTo(21_000, 0);
  });

  it('Unlesbares wird abgelehnt, ohne Absturz und Dauerlauf', () => {
    const good = handmade('0 0 m 1 1 l S');
    for (let cut = 0; cut < good.length; cut += 7) {
      const r = measurePrintFile(good.subarray(0, cut), inflate);
      if (!r.ok) expect(r.error.params?.['reason']).toBe('printFileUnreadable');
    }
    // Eine Form, die sich selbst zeichnet.
    expect(measurePrintFile(handmade('/X1 Do', '/X1 Do /X1 Do'), inflate).ok).toBe(false);
    expect(measurePrintFile(new Uint8Array(100), inflate).ok).toBe(false);
  });
});
