/** Bilder und Sprünge im PDF (M15 T2, ADR 0093 und 0094). */
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { DrawCommand, ImageDrawCommand, PageDisplayList, PageLink } from '@ecad/core';
import { imagePlaceholderCommands } from '@ecad/core';
import {
  createPdfWriter,
  countDxfOmittedImages,
  validateDisplayPages,
  writeDxf,
  writePdf,
} from '../src/index';
import { imageMatrix } from '../src/pdf/images';
import { allCommandsPage, item, latin1, pdfInput, stroke } from './helpers';
import { codecs, png } from './imageGen';
import { readPdf, type ReadPdf } from './pdfReader';
import { readImage } from '../src/index';

const deflate = (d: Uint8Array): Uint8Array => new Uint8Array(deflateSync(d, { level: 6 }));
const k = 72 / 2540;

function logo(colorType: number) {
  const r = readImage(
    png({
      width: 40,
      height: 20,
      depth: 8,
      colorType,
      sample: (x, y, c) => (x * 6 + y * 3 + c) & 255,
    }),
    codecs,
  );
  if (!r.ok) throw new Error('logo');
  return r.value.asset;
}
const opaque = logo(2);
const transparent = logo(6);

const imageCommand = (
  image = opaque.ref,
  extra: Partial<ImageDrawCommand> = {},
): ImageDrawCommand => ({
  op: 'image',
  x: 1000,
  y: 2000,
  width: 4000,
  height: 2000,
  quarterTurns: 0,
  mirrored: false,
  image,
  ...extra,
});

function page(
  pageId: string,
  commands: DrawCommand[],
  links?: PageLink[],
  size: readonly [number, number] = [42000, 29700],
): PageDisplayList {
  return {
    pageId,
    sheetWidth: size[0],
    sheetHeight: size[1],
    items: [item(commands)],
    ...(links ? { links } : {}),
  };
}

const line: DrawCommand = { op: 'line', x1: 0, y1: 0, x2: 10_000, y2: 0, stroke };

const link = (pageId: string, point: { x: number; y: number } | null): PageLink => ({
  box: { minX: 100, minY: 200, maxX: 900, maxY: 500 },
  target: { pageId, point },
});

interface Options {
  readonly ids?: readonly string[] | undefined;
  readonly packed?: boolean;
  readonly assets?: readonly { ref: { hash: string }; bytes: Uint8Array }[];
}

function write(pages: PageDisplayList[], options: Options = {}): Uint8Array {
  const assets = options.assets ?? [opaque, transparent];
  const writer = createPdfWriter({
    ...pdfInput([], { deflate: options.packed ? deflate : null }),
    pageIds: 'ids' in options ? options.ids : pages.map((p) => p.pageId),
    images: (hash) => assets.find((a) => a.ref.hash === hash)?.bytes ?? null,
  });
  if (!writer.ok) throw new Error('writer');
  for (const p of pages) {
    const added = writer.value.addPage(p);
    if (!added.ok) throw new Error(JSON.stringify(added.error));
  }
  const result = writer.value.finish([{ title: 'Start', pageIndex: 0 }]);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

function pageDicts(pdf: ReadPdf): string[] {
  const kids = [...pdf.objects.values()].find((o) => o.dict.includes('/Type /Pages'))?.dict ?? '';
  const list = /\/Kids \[(.*?)\]/.exec(kids)?.[1] ?? '';
  return [...list.matchAll(/(\d+) 0 R/g)].map((m) => pdf.objects.get(Number(m[1]))?.dict ?? '');
}

/** Verweise einer Seite als `[Rechteck, Ziel]`. */
function annots(pdf: ReadPdf, dict: string): { rect: number[]; page: number; view: string }[] {
  const array = /\/Annots (\d+) 0 R/.exec(dict)?.[1];
  if (array === undefined) return [];
  const pageRefs = [...pdf.objects].filter(([, o]) => o.dict.includes('/Type /Page /Parent'));
  const ids = pageRefs.map(([id]) => id);
  const refs = pdf.objects.get(Number(array))?.dict.matchAll(/(\d+) 0 R/g) ?? [];
  return [...refs].map((ref) => {
    const a = pdf.objects.get(Number(ref[1]))?.dict ?? '';
    expect(a).toContain('/Subtype/Link/Border[0 0 0]');
    const rect = (/\/Rect\[(.*?)\]/.exec(a)?.[1] ?? '').split(' ').map(Number);
    const dest = /\/Dest\[(\d+) 0 R(.*?)\]>>/.exec(a);
    expect(ids).toContain(Number(dest?.[1]));
    return { rect, page: ids.indexOf(Number(dest?.[1])), view: dest?.[2] ?? '' };
  });
}

describe('Bilder im PDF (T2-6, T2-7)', () => {
  it('ohne Bilder und Sprünge bytegleich, mit und ohne pageIds, Bildquelle und Kompression', () => {
    for (const packed of [false, true]) {
      const pages = [allCommandsPage(), { ...allCommandsPage(), pageId: 'b' }];
      const old = writePdf(
        pdfInput(pages, {
          deflate: packed ? deflate : null,
          bookmarks: [{ title: 'Start', pageIndex: 0 }],
        }),
      );
      if (!old.ok) throw new Error('writePdf');
      expect(same(write(pages, { packed }), old.value)).toBe(true);
      expect(same(write(pages, { packed, ids: undefined }), old.value)).toBe(true);
      // Leere Liste und Verweise ohne Ziel ändern nichts.
      const dead = pages.map((p) => ({ ...p, links: [link('fehlt', null)] }));
      expect(same(write(dead, { packed }), old.value)).toBe(true);
      expect(
        same(
          write(
            pages.map((p) => ({ ...p, links: [] })),
            { packed },
          ),
          old.value,
        ),
      ).toBe(true);
    }
  });

  it('zehn Seiten, ein Logo: ein Bildobjekt', () => {
    const pages = Array.from({ length: 10 }, (_, i) =>
      page(`p${i}`, [imageCommand(), imageCommand()]),
    );
    const bytes = write(pages);
    const pdf = readPdf(bytes);
    const images = [...pdf.objects].filter(([, o]) => o.dict.includes('/Subtype /Image'));
    expect(images).toHaveLength(1);
    const id = images[0]?.[0];
    for (const dict of pageDicts(pdf)) expect(dict).toContain(`/XObject << /Im1 ${id} 0 R >>`);
    const one = write([pages[0] ?? page('p0', [])]);
    expect(bytes.length - one.length).toBeLessThan(9 * 900);
    expect(same(write(pages), bytes)).toBe(true);
  });

  it('Transparenz als Maske, Bilder nur bei den Seiten, die sie benutzen', () => {
    const pdf = readPdf(
      write(
        [
          page('a', [imageCommand(transparent.ref)]),
          page('b', [imageCommand()]),
          page('c', [line]),
        ],
        {
          packed: true,
        },
      ),
    );
    const [a, b, c] = pageDicts(pdf);
    const first = Number(/\/Im1 (\d+) 0 R/.exec(a ?? '')?.[1]);
    const dict = pdf.objects.get(first)?.dict ?? '';
    const mask = pdf.objects.get(Number(/\/SMask (\d+) 0 R/.exec(dict)?.[1]))?.dict ?? '';
    expect(mask).toContain('/Width 40 /Height 20 /ColorSpace /DeviceGray /BitsPerComponent 8');
    expect(b).toContain('/Im2 ');
    expect(b).not.toContain('/Im1 ');
    expect(c).not.toContain('/XObject');
  });

  it('ohne Daten: Rahmen mit Kreuz wie bisher', () => {
    const command = imageCommand();
    const without = write([page('p', [command])], { assets: [] });
    const frame = write([page('p', [...imagePlaceholderCommands(command)])], { assets: [] });
    expect(same(without, frame)).toBe(true);
  });

  it('kaputte Daten: Rahmen mit Kreuz, der Export läuft durch', () => {
    const command = imageCommand();
    const broken = write([page('p', [command])], {
      assets: [{ ref: command.image, bytes: new Uint8Array(20) }],
    });
    const frame = write([page('p', [...imagePlaceholderCommands(command)])], { assets: [] });
    expect(same(broken, frame)).toBe(true);
  });

  it('Lage in acht Stellungen: erst spiegeln, dann drehen, dann einpassen', () => {
    // Ecke links oben des Bildes (Einheitsquadrat: u = 0, v = 1) auf dem Blatt.
    const corner = (quarterTurns: 0 | 1 | 2 | 3, mirrored: boolean): number[] => {
      const [a, b, c, d, e, f] = imageMatrix(imageCommand(opaque.ref, { quarterTurns, mirrored }));
      return [a * 0 + c * 1 + e, b * 0 + d * 1 + f];
    };
    const [tl, tr, br, bl] = [
      [1000, 2000],
      [5000, 2000],
      [5000, 4000],
      [1000, 4000],
    ];
    expect(([0, 1, 2, 3] as const).map((q) => corner(q, false))).toEqual([tl, tr, br, bl]);
    expect(([0, 1, 2, 3] as const).map((q) => corner(q, true))).toEqual([tr, br, bl, tl]);
  });
});

describe('Sprünge (T2-8)', () => {
  const ids = ['a', 'b', 'c'];
  const pages = (): PageDisplayList[] => [
    page('a', [line], [link('b', { x: 10_000, y: 8_000 }), link('fehlt', null), link('c', null)]),
    page('b', [line, imageCommand()], [link('a', { x: 0, y: 0 })], [21_000, 29_700]),
    page('c', [line], [link('fehlt', { x: 1, y: 1 })]),
  ];

  it.each([false, true])('Ziele aus der Datei gelesen (gepackt: %s)', (packed) => {
    const bytes = write(pages(), { ids, packed });
    const pdf = readPdf(bytes);
    expect(pdf.compressed).toBe(2 + 1 + 1 + 1);
    expect(pdf.trailer).toContain('/Root 1 0 R /Info 3 0 R');
    const [a, b, c] = pageDicts(pdf);
    const fromA = annots(pdf, a ?? '');
    expect(fromA.map((l) => l.page)).toEqual([1, 2]);
    const rect = [100 * k, (29_700 - 500) * k, 900 * k, (29_700 - 200) * k];
    fromA[0]?.rect.forEach((v, i) => {
      expect(v).toBeCloseTo(rect[i] ?? 0, 2);
    });
    // Ziel: 40 mm vom linken und 30 mm vom oberen Rand, Höhe der Zielseite, Vergrößerung 1,5.
    const [, left, top, zoom] = /\/XYZ (\S+) (\S+) (\S+)/.exec(fromA[0]?.view ?? '') ?? [];
    expect(Number(left)).toBeCloseTo((10_000 - 4_000) * k, 2);
    expect(Number(top)).toBeCloseTo((29_700 - 8_000 + 3_000) * k, 2);
    expect(zoom).toBe('1.5');
    expect(fromA[1]?.view).toBe('/Fit');
    expect(annots(pdf, b ?? '')).toHaveLength(1);
    expect(c).not.toContain('/Annots');
    expect(latin1(bytes)).not.toContain('/URI');
    expect(same(write(pages(), { ids, packed }), bytes)).toBe(true);
  });

  it('ohne pageIds keine Sprünge', () => {
    expect(latin1(write(pages(), { ids: undefined }))).not.toContain('/Annots');
  });

  it('Seiten außerhalb der angekündigten Folge werden abgelehnt', () => {
    const writer = createPdfWriter({ ...pdfInput([]), pageIds: ['a', 'b'] });
    if (!writer.ok) throw new Error('writer');
    const reason = (r: { ok: boolean; error?: { params?: Record<string, unknown> } }): unknown =>
      r.ok ? 'ok' : r.error?.params?.['reason'];
    expect(reason(writer.value.addPage(page('b', [])))).toBe('pageOrder');
    expect(reason(writer.value.addPage(page('a', [])))).toBe('ok');
    expect(reason(writer.value.finish([]))).toBe('pageOrder');
  });

  it('die IPC-Prüfung behält Sprünge und lehnt andere Ziele ab', () => {
    const checked = validateDisplayPages(pages());
    expect(checked.ok && checked.value[0]?.links).toEqual(pages()[0]?.links);
    const reason = (links: unknown): unknown => {
      const r = validateDisplayPages([{ ...page('a', []), links }]);
      return r.ok ? 'ok' : r.error.params?.['reason'];
    };
    expect(
      reason([
        { box: { minX: 1, minY: 1, maxX: 0, maxY: 2 }, target: { pageId: 'a', point: null } },
      ]),
    ).toBe('outOfRange');
    expect(
      reason([{ box: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, target: { url: 'x', point: null } }]),
    ).toBe('notString');
    expect(reason(Array.from({ length: 5_001 }, () => link('a', null)))).toBe('tooManyLinks');
  });

  it('8 500 Seiten mit 40 Verweisen: Zuwachs ≤ 15 MB, zweimal gleich (T2-9)', () => {
    const count = 8_500;
    const names = Array.from({ length: count }, (_, i) => `report:terminalPlan:${i}`);
    const sheet = (i: number, links: boolean): PageDisplayList =>
      page(
        names[i] ?? '',
        [line],
        links
          ? Array.from({ length: 40 }, (_, n) => ({
              box: { minX: 30_000, minY: 3_000 + n * 600, maxX: 34_000, maxY: 3_500 + n * 600 },
              target: {
                pageId: names[(i * 41 + n * 211) % count] ?? '',
                point: {
                  x: 1_000 + ((i * 97 + n * 977) % 40_000),
                  y: 1_000 + ((i * 13 + n * 691) % 27_000),
                },
              },
            }))
          : undefined,
      );
    const run = (links: boolean): { bytes: Uint8Array; ms: number } => {
      const started = performance.now();
      const writer = createPdfWriter({ ...pdfInput([], { deflate }), pageIds: names });
      if (!writer.ok) throw new Error('writer');
      for (let i = 0; i < count; i++) writer.value.addPage(sheet(i, links));
      const result = writer.value.finish([]);
      if (!result.ok) throw new Error(JSON.stringify(result.error));
      return { bytes: result.value, ms: performance.now() - started };
    };
    const plain = run(false);
    const linked = run(true);
    const growth = linked.bytes.length - plain.bytes.length;
    process.stdout.write(
      `PDF 8 500 Seiten, 340 000 Verweise: ${linked.bytes.length} Bytes, Zuwachs ${growth} Bytes, ${linked.ms.toFixed(0)} ms (ohne Sprünge ${plain.ms.toFixed(0)} ms)\n`,
    );
    expect(growth).toBeLessThanOrEqual(15 * 1024 * 1024);
    expect(same(run(true).bytes, linked.bytes)).toBe(true);
    const text = latin1(linked.bytes);
    expect(text.match(/\/Type \/ObjStm/g)).toHaveLength(count);
  }, 120_000);
});

describe('DXF nennt ausgelassene Bilder', () => {
  it('zählt je Vorkommen, auch im Schriftfeld, und schreibt keines', () => {
    const framed: PageDisplayList = {
      ...page('a', [imageCommand(), line]),
      items: [
        item([imageCommand(), line]),
        item([imageCommand()], { type: 'frame' }),
        item([imageCommand()], { type: 'sheet' }),
      ],
    };
    expect(countDxfOmittedImages([framed, page('b', [imageCommand()])])).toBe(3);
    expect(countDxfOmittedImages([page('c', [line])])).toBe(0);
    const options = { layerNames: {}, frameLayerName: 'Rahmen', scale: 1 };
    const withImage = writeDxf(page('a', [line, imageCommand()]), options);
    const without = writeDxf(page('a', [line]), options);
    expect(withImage.ok && without.ok && same(withImage.value, without.value)).toBe(true);
  });
});
