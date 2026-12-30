import { deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ImageLimits, type ImageDrawCommand } from '@ecad/core';
import { createPdfWriter, readImage, verifyImage } from '../src/index';
import { inflateZlib } from '../src/image/inflate';
import { item, latin1, pdfInput } from './helpers';
import {
  ascii,
  bytesOf,
  channelsOf,
  chunk,
  codecs,
  ihdr,
  jpeg,
  png,
  pngRows,
  pngSignature,
  segment,
  tiff,
  type PngSpec,
} from './imageGen';
import { readPdf } from './pdfReader';

function read(bytes: Uint8Array) {
  const r = readImage(bytes, codecs);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}

function reason(bytes: Uint8Array): unknown {
  const r = readImage(bytes, codecs);
  return r.ok ? 'ok' : r.error.params?.['reason'];
}

/** Bildobjekte eines PDF mit genau diesem Bild: Farbwerte und Deckung, je Kanal ein Wert. */
function throughPdf(bytes: Uint8Array): { color: number[]; alpha: number[] | null; dict: string } {
  const { asset } = read(bytes);
  const command: ImageDrawCommand = {
    op: 'image',
    x: 0,
    y: 0,
    width: 1000,
    height: 1000,
    quarterTurns: 0,
    mirrored: false,
    image: asset.ref,
  };
  const writer = createPdfWriter({ ...pdfInput([]), images: () => asset.bytes });
  if (!writer.ok) throw new Error('writer');
  const page = { pageId: 'p', sheetWidth: 1000, sheetHeight: 1000, items: [item([command])] };
  expect(writer.value.addPage(page).ok).toBe(true);
  const result = writer.value.finish([]);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  const pdf = readPdf(result.value);
  const images = [...pdf.objects.values()].filter((o) => o.dict.includes('/Subtype /Image'));
  const main = images.find((o) => !o.dict.includes('/ColorSpace /DeviceGray')) ?? images[0];
  const image = images.find((o) => o.dict.includes('/SMask')) ?? main;
  if (!image?.stream) throw new Error('kein Bild');
  const smask = /\/SMask (\d+) 0 R/.exec(image.dict)?.[1];

  const samples = (dict: string, stream: Uint8Array): number[] => {
    const number = (key: string): number => Number(new RegExp(`/${key} (\\d+)`).exec(dict)?.[1]);
    const width = number('Width');
    const height = number('Height');
    const bits = number('BitsPerComponent');
    const channels = dict.includes('/DeviceRGB ') && !dict.includes('/Indexed') ? 3 : 1;
    const rowBytes = Math.ceil((width * channels * bits) / 8);
    let data = dict.includes('/FlateDecode') ? new Uint8Array(inflateSync(stream)) : stream;
    if (dict.includes('/Predictor 15')) {
      const bpp = Math.max(1, (channels * bits) >> 3);
      const plain = new Uint8Array(rowBytes * height);
      for (let y = 0; y < height; y++) {
        const filter = data[y * (rowBytes + 1)] ?? 0;
        for (let i = 0; i < rowBytes; i++) {
          const at = y * rowBytes + i;
          const a = i >= bpp ? (plain[at - bpp] ?? 0) : 0;
          const b = y > 0 ? (plain[at - rowBytes] ?? 0) : 0;
          const c = i >= bpp && y > 0 ? (plain[at - rowBytes - bpp] ?? 0) : 0;
          const p = a + b - c;
          const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
          const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          const add = [0, a, b, (a + b) >> 1, paeth][filter] ?? 0;
          plain[at] = (data[y * (rowBytes + 1) + 1 + i] ?? 0) + add;
        }
      }
      data = plain;
    }
    expect(data.length).toBe(rowBytes * height);
    const out: number[] = [];
    for (let y = 0; y < height; y++) {
      for (let n = 0; n < width * channels; n++) {
        const at = y * rowBytes + ((n * bits) >> 3);
        if (bits === 16) out.push(((data[at] ?? 0) << 8) | (data[at + 1] ?? 0));
        else out.push(((data[at] ?? 0) >> (8 - bits - ((n * bits) & 7))) & ((1 << bits) - 1));
      }
    }
    return out;
  };

  const mask = smask ? pdf.objects.get(Number(smask)) : undefined;
  return {
    color: samples(image.dict, image.stream),
    alpha: mask?.stream ? samples(mask.dict, mask.stream) : null,
    dict: image.dict,
  };
}

const sizes = { width: 11, height: 9 };

/** Vorlage, die die Aufbereitung des PDF-Schreibers unabhängig nachrechnet. */
function expected(spec: PngSpec, bits: number): { color: number[]; alpha: number[] | null } {
  const { colorType, depth } = spec;
  const colors = colorType === 2 || colorType === 6 ? 3 : 1;
  const unchanged =
    !spec.interlaced && depth <= 8 && !spec.transparency && colorType !== 4 && colorType !== 6;
  const scale = !unchanged && colorType === 0 && depth < 8 ? 255 / ((1 << depth) - 1) : 1;
  const color: number[] = [];
  const alpha: number[] = [];
  const max = bits === 16 ? 65_535 : 255;
  for (let y = 0; y < spec.height; y++) {
    for (let x = 0; x < spec.width; x++) {
      const raw = Array.from({ length: channelsOf[colorType] ?? 1 }, (_, c) =>
        spec.sample(x, y, c),
      );
      for (let c = 0; c < colors; c++) color.push((raw[c] ?? 0) * scale);
      const t = spec.transparency;
      if (colorType === 4 || colorType === 6) alpha.push(raw[colors] ?? 0);
      else if (t && colorType === 3) alpha.push(t[raw[0] ?? 0] ?? 255);
      else if (t) {
        const hit = raw.every((v, c) => v === (((t[c * 2] ?? 0) << 8) | (t[c * 2 + 1] ?? 0)));
        alpha.push(hit ? 0 : max);
      }
    }
  }
  return { color, alpha: alpha.some((v) => v !== max) ? alpha : null };
}

function specs(): { name: string; spec: PngSpec }[] {
  const result: { name: string; spec: PngSpec }[] = [];
  const depths: Record<number, number[]> = {
    0: [1, 2, 4, 8, 16],
    2: [8, 16],
    3: [1, 2, 4, 8],
    4: [8, 16],
    6: [8, 16],
  };
  for (const [type, list] of Object.entries(depths)) {
    const colorType = Number(type);
    for (const depth of list) {
      const max = (1 << depth) - 1;
      const entries = colorType === 3 ? Math.min(1 << depth, 5) : 0;
      const sample = (x: number, y: number, c: number): number =>
        colorType === 3
          ? (x + y * 3) % entries
          : (x * (depth === 16 ? 5003 : 3) + y * (depth === 16 ? 911 : 5) + c * 7) & max;
      const palette = entries
        ? Array.from({ length: entries * 3 }, (_, i) => (i * 37) & 255)
        : undefined;
      for (const interlaced of [false, true]) {
        const base: PngSpec = {
          ...sizes,
          depth,
          colorType,
          interlaced,
          sample,
          ...(palette ? { palette } : {}),
        };
        const name = `type ${colorType}, ${depth} bit${interlaced ? ', Adam7' : ''}`;
        result.push({ name, spec: base });
        const key = (c: number): number[] => [sample(2, 1, c) >> 8, sample(2, 1, c) & 255];
        if (colorType === 0) {
          result.push({ name: `${name}, tRNS`, spec: { ...base, transparency: key(0) } });
        } else if (colorType === 2) {
          const transparency = [...key(0), ...key(1), ...key(2)];
          result.push({ name: `${name}, tRNS`, spec: { ...base, transparency } });
        } else if (colorType === 3 && entries >= 2) {
          result.push({ name: `${name}, tRNS`, spec: { ...base, transparency: [0, 128] } });
        }
      }
    }
  }
  return result;
}

describe('PNG (T2-1)', () => {
  it.each(specs())('$name: Bildpunkte gleich der Vorlage', ({ spec }) => {
    const source = png(spec);
    const { asset, orientation } = read(source);
    expect(asset.ref).toEqual({
      hash: codecs.sha256(asset.bytes),
      format: 'png',
      pixelWidth: 11,
      pixelHeight: 9,
    });
    expect(orientation).toEqual({ quarterTurns: 0, mirrored: false });
    const got = throughPdf(source);
    const bits = spec.depth === 16 ? 16 : 8;
    const want = expected(spec, bits);
    expect(got.color).toEqual(want.color);
    expect(got.alpha).toEqual(want.alpha);
  });

  it('1 × 1 verschachtelt: leere Durchgänge entfallen', () => {
    const source = png({
      width: 1,
      height: 1,
      depth: 8,
      colorType: 6,
      interlaced: true,
      sample: (_x, _y, c) => 10 + c,
    });
    expect(throughPdf(source)).toMatchObject({ color: [10, 11, 12], alpha: [13] });
  });

  it('voll deckender Alphakanal ergibt keine Maske', () => {
    const source = png({ ...sizes, depth: 8, colorType: 6, sample: () => 255 });
    expect(throughPdf(source).dict).not.toContain('/SMask');
  });
});

const block = (bx: number, by: number, c: number): number =>
  (40 + bx * 30 + by * 50 + c * 20) & 255;
const identity = { quarterTurns: 0, mirrored: false };

describe('JPEG (T2-2)', () => {
  // EXIF 1 bis 8: wohin die Ecke links oben und die Ecke rechts oben des gespeicherten Bildes gehören.
  const corners = ['tl tr', 'tr tl', 'br bl', 'bl br', 'tl bl', 'tr br', 'br tr', 'bl tl'];

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('EXIF-Drehung %i', (value) => {
    const source = jpeg({
      width: 24,
      height: 16,
      channels: 3,
      block,
      extra: [segment(0xe1, [...ascii('Exif\0\0'), ...tiff(value, value % 2 === 0)])],
    });
    const { asset, orientation } = read(source);
    expect(asset.ref).toMatchObject({ format: 'jpeg', pixelWidth: 24, pixelHeight: 16 });
    const place = (s: number, t: number): string => {
      let [x, y] = [orientation.mirrored ? 1 - s : s, t];
      for (let i = 0; i < orientation.quarterTurns; i++) [x, y] = [1 - y, x];
      return `${y < 0.5 ? 't' : 'b'}${x < 0.5 ? 'l' : 'r'}`;
    };
    expect(`${place(0, 0)} ${place(1, 0)}`).toBe(corners[value - 1]);
  });

  it.each([
    ['Baseline, Farbe', { channels: 3 as const, progressive: false }],
    ['progressiv, Farbe', { channels: 3 as const, progressive: true }],
    ['Baseline, Graustufen', { channels: 1 as const, progressive: false }],
    ['progressiv, Graustufen', { channels: 1 as const, progressive: true }],
  ])('%s: angenommen und unverändert ins PDF', (_name, kind) => {
    const source = jpeg({ width: 20, height: 12, block, ...kind });
    const { asset, orientation } = read(source);
    expect(orientation).toEqual(identity);
    // Ohne Metadaten ist schon die Quelle bereinigt.
    expect(Buffer.from(asset.bytes).equals(Buffer.from(source))).toBe(true);
    const writer = createPdfWriter({ ...pdfInput([]), images: () => asset.bytes });
    if (!writer.ok) throw new Error('writer');
    const command: ImageDrawCommand = {
      op: 'image',
      x: 100,
      y: 200,
      width: 2000,
      height: 1200,
      ...identity,
      quarterTurns: 0,
      image: asset.ref,
    };
    writer.value.addPage({
      pageId: 'p',
      sheetWidth: 5000,
      sheetHeight: 5000,
      items: [item([command])],
    });
    const result = writer.value.finish([]);
    if (!result.ok) throw new Error('pdf');
    const images = [...readPdf(result.value).objects.values()].filter((o) =>
      o.dict.includes('/Subtype /Image'),
    );
    expect(images).toHaveLength(1);
    expect(images[0]?.dict).toContain('/Filter /DCTDecode');
    expect(images[0]?.dict).toContain(kind.channels === 1 ? '/DeviceGray' : '/DeviceRGB');
    expect(Buffer.from(images[0]?.stream ?? []).equals(Buffer.from(asset.bytes))).toBe(true);
  });

  it('Farbumsetzung bleibt eindeutig: RGB bekommt eine eigene Adobe-Marke', () => {
    const adobe = (transform: number): Uint8Array =>
      segment(0xee, [...ascii('Adobe'), 0, 100, 0, 0, 0, 0, transform]);
    const jfif = segment(0xe0, [...ascii('JFIF\0'), 1, 2, 0, 0, 1, 0, 1, 0, 0]);
    const marks = (spec: { ids?: number[]; extra?: Uint8Array[] }): number[] => {
      const source = jpeg({ width: 8, height: 8, channels: 3, block, ...spec });
      const out = latin1(read(source).asset.bytes);
      return [...out.matchAll(/Adobe\0d\0\0\0\0([\s\S])/g)].map((m) => (m[1] ?? '').charCodeAt(0));
    };
    expect(marks({ extra: [adobe(0)] })).toEqual([0]);
    expect(marks({ ids: [82, 71, 66] })).toEqual([0]);
    expect(marks({ ids: [82, 71, 66], extra: [jfif] })).toEqual([1]);
    expect(marks({ extra: [adobe(1)] })).toEqual([]);
    expect(marks({ extra: [jfif] })).toEqual([]);
  });
});

describe('bereinigt (T2-3)', () => {
  const secret = 'Musterstadt 52.52N Erika Mustermann';
  const sources: [string, Uint8Array][] = [
    [
      'jpeg',
      bytesOf(
        jpeg({
          width: 16,
          height: 16,
          channels: 3,
          block,
          extra: [
            segment(0xe1, [...ascii('Exif\0\0'), ...tiff(6, true, secret)]),
            segment(0xe1, ascii(`http://ns.adobe.com/xap/1.0/\0${secret}`)),
            segment(0xe2, ascii(`ICC_PROFILE\0${secret}`)),
            segment(0xed, ascii(secret)),
            segment(0xfe, ascii(secret)),
          ],
        }),
        ascii(secret),
      ),
    ],
    [
      'png',
      bytesOf(
        png({
          ...sizes,
          depth: 8,
          colorType: 2,
          sample: (x, y, c) => x + y + c,
          extra: [
            chunk('tEXt', ascii(`Comment\0${secret}`)),
            chunk('eXIf', tiff(3, false, secret)),
            chunk('iCCP', ascii(`${secret}\0\0x`)),
            chunk('tIME', [7, 234, 1, 1, 0, 0, 0]),
            chunk('acTL', [0, 0, 0, 2, 0, 0, 0, 0]),
          ],
        }),
        ascii(secret),
      ),
    ],
  ];

  it.each(sources)(
    '%s: keine Metadaten, zweiter Durchlauf liefert dieselben Bytes',
    (kind, source) => {
      const first = read(source);
      expect(first.orientation).toEqual(
        kind === 'jpeg'
          ? { quarterTurns: 1, mirrored: false }
          : { quarterTurns: 2, mirrored: false },
      );
      const text = latin1(first.asset.bytes);
      for (const word of ['Musterstadt', 'Mustermann', 'Comment', 'Exif', 'ICC', 'eXIf', 'tEXt']) {
        expect(text).not.toContain(word);
      }
      const second = read(first.asset.bytes);
      expect(Buffer.from(second.asset.bytes).equals(Buffer.from(first.asset.bytes))).toBe(true);
      expect(second.asset.ref).toEqual(first.asset.ref);
      expect(verifyImage(first.asset, codecs).ok).toBe(true);
      // Nicht bereinigt, falsche Prüfsumme und falsche Maße.
      expect(verifyImage({ ref: first.asset.ref, bytes: source }, codecs).ok).toBe(false);
      for (const ref of [
        { ...first.asset.ref, hash: '0'.repeat(64) },
        { ...first.asset.ref, pixelWidth: 1 },
      ]) {
        expect(verifyImage({ ref, bytes: first.asset.bytes }, codecs).ok).toBe(false);
      }
    },
  );
});

describe('abgelehnt (T2-4)', () => {
  const gray = (width: number, height: number, data: Uint8Array): Uint8Array =>
    bytesOf(pngSignature, ihdr(width, height, 8, 0), chunk('IDAT', data), chunk('IEND', []));
  const small: PngSpec = { ...sizes, depth: 8, colorType: 0, sample: (x) => x };
  const good = png(small);
  const goodJpeg = jpeg({ width: 16, height: 16, channels: 3, block });

  it.each([
    ['CMYK', jpeg({ width: 8, height: 8, channels: 4, block }), 'imageCmyk'],
    [
      '12 Bit',
      jpeg({ width: 8, height: 8, channels: 1, block, precision: 12 }),
      'imageNotSupported',
    ],
    [
      'arithmetisch',
      jpeg({ width: 8, height: 8, channels: 1, block, sof: 0xc9 }),
      'imageNotSupported',
    ],
    [
      'verlustfrei',
      jpeg({ width: 8, height: 8, channels: 1, block, sof: 0xc3 }),
      'imageNotSupported',
    ],
    [
      'SVG als .png',
      Uint8Array.from(ascii('<svg xmlns="http://www.w3.org/2000/svg"/>')),
      'imageNotSupported',
    ],
    ['leer', new Uint8Array(0), 'imageNotSupported'],
    ['PNG abgeschnitten', good.subarray(0, good.length - 20), 'imageCorrupt'],
    ['PNG ohne Ende', good.subarray(0, good.length - 12), 'imageCorrupt'],
    ['JPEG abgeschnitten', goodJpeg.subarray(0, goodJpeg.length - 5), 'imageCorrupt'],
    ['JPEG nur Anfang', goodJpeg.subarray(0, 3), 'imageCorrupt'],
    ['zu wenig Bilddaten', gray(4, 4, deflateSync(new Uint8Array(19))), 'imageCorrupt'],
    ['zu viele Bilddaten', gray(4, 4, deflateSync(new Uint8Array(21))), 'imageCorrupt'],
    [
      'Daten hinter dem Strom',
      gray(4, 4, bytesOf(deflateSync(new Uint8Array(20)), [1, 2, 3])),
      'imageCorrupt',
    ],
    ['Filterart 5', gray(4, 1, deflateSync(Uint8Array.of(5, 0, 0, 0, 0))), 'imageCorrupt'],
    ['Breite 0', gray(0, 4, deflateSync(new Uint8Array(4))), 'imageCorrupt'],
    ['Breite 10 001', gray(10_001, 1, deflateSync(new Uint8Array(10_002))), 'imageTooManyPixels'],
    ['26 Megapixel', gray(6_500, 4_000, deflateSync(new Uint8Array(1))), 'imageTooManyPixels'],
    [
      'JPEG 10 001 breit',
      jpeg({ width: 10_001, height: 1, channels: 1, block }),
      'imageTooManyPixels',
    ],
    [
      '65 Durchgänge',
      jpeg({ width: 8, height: 8, channels: 1, progressive: true, block, extraScans: 63 }),
      'imageNotSupported',
    ],
  ])('%s', (_name, bytes, want) => {
    expect(reason(bytes)).toBe(want);
  });

  it('64 Durchgänge gehen', () => {
    const source = jpeg({
      width: 8,
      height: 8,
      channels: 1,
      progressive: true,
      block,
      extraScans: 62,
    });
    expect(reason(source)).toBe('ok');
  });

  it('falsche Prüfsumme', () => {
    const bad = good.slice();
    bad[bad.length - 15] = (bad[bad.length - 15] ?? 0) ^ 1;
    expect(reason(bad)).toBe('imageCorrupt');
  });

  it('Quelle über der Grenze, entpackte Daten über der Grenze', () => {
    expect(reason(new Uint8Array(ImageLimits.maxSourceBytes + 1))).toBe('imageTooLarge');
    // 5 000 × 5 000 RGBA mit 16 Bit: 200 MB entpackt, abgelehnt vor dem Entpacken.
    const huge = bytesOf(
      pngSignature,
      ihdr(5_000, 5_000, 16, 6),
      chunk('IDAT', [0]),
      chunk('IEND', []),
    );
    expect(reason(huge)).toBe('imageTooLarge');
  });

  it('Bombe: 1 MB → 1 GB wird nicht entpackt, Speicher bleibt unter 200 MB', () => {
    // Deflate-Blöcke von je 64 MB Nullen aneinandergehängt ergeben 1 GB, ohne ihn zu erzeugen.
    const part = deflateSync(new Uint8Array(64 * 1024 * 1024), { finishFlush: 2 });
    const data = bytesOf(
      part.subarray(0, 2),
      ...Array.from({ length: 16 }, () => part.subarray(2)),
    );
    expect(data.length).toBeGreaterThan(1_000_000);
    const bomb = gray(100, 100, data);
    const before = process.memoryUsage().arrayBuffers;
    let largest = 0;
    const r = readImage(bomb, {
      ...codecs,
      inflate: (d, max) => {
        largest = max;
        return codecs.inflate(d, max);
      },
    });
    expect(r.ok ? 'ok' : r.error.params?.['reason']).toBe('imageCorrupt');
    expect(largest).toBe(100 * 101);
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(200 * 1024 * 1024);
  });

  it('Bild mit 12 Megapixeln im Budget (T2-10)', () => {
    const [width, height] = [4_000, 3_000];
    const rows = new Uint8Array(height * (width * 3 + 1));
    for (let i = 0; i < rows.length; i++)
      rows[i] =
        i % (width * 3 + 1) === 0 ? 0 : (i >> 6) + (i % 11 === 0 ? (i * 2_654_435_761) >>> 29 : 0);
    const source = bytesOf(
      pngSignature,
      ihdr(width, height, 8, 2),
      chunk('IDAT', deflateSync(rows, { level: 1 })),
      chunk('IEND', []),
    );
    const started = performance.now();
    expect(reason(source)).toBe('ok');
    const ms = performance.now() - started;
    process.stdout.write(`readImage PNG 12 MP, ${source.length} Bytes: ${ms.toFixed(0)} ms` + '\n');
    expect(ms).toBeLessThan(1_000);
    const photo = jpeg({
      width,
      height,
      channels: 3,
      block: (x, y, c) => (x * 7 + y * 3 + c) & 255,
    });
    const next = performance.now();
    expect(reason(photo)).toBe('ok');
    process.stdout.write(
      `readImage JPEG 12 MP, ${photo.length} Bytes: ${(performance.now() - next).toFixed(0)} ms` +
        '\n',
    );
  });
});

describe('5 000 zufällig veränderte Dateien (T2-5)', () => {
  it('nie Absturz, nie Dauerlauf, Angenommenes bleibt stabil', () => {
    let state = 12_345;
    const random = (n: number): number => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
      return (state >>> 8) % n;
    };
    const rows = { ...sizes, depth: 4, colorType: 3, palette: [1, 2, 3, 4, 5, 6], sample: () => 1 };
    const sources = [
      png({ ...sizes, depth: 8, colorType: 6, interlaced: true, sample: (x, y, c) => x * y + c }),
      png({ ...rows, transparency: [7] }),
      jpeg({ width: 20, height: 12, channels: 3, block }),
      jpeg({
        width: 20,
        height: 12,
        channels: 1,
        progressive: true,
        block,
        extra: [segment(0xe1, [...ascii('Exif\0\0'), ...tiff(8)])],
      }),
    ];
    let accepted = 0;
    let slowest = 0;
    for (let i = 0; i < 5_000; i++) {
      const source = sources[i % sources.length] ?? new Uint8Array(0);
      let bytes: Uint8Array = source.slice();
      for (let k = random(6); k >= 0; k--) {
        const at = random(bytes.length);
        const kind = random(4);
        if (kind === 0) bytes[at] = random(256);
        else if (kind === 1) bytes[at] = (bytes[at] ?? 0) ^ (1 << random(8));
        else if (kind === 2 && at > 4) bytes = bytes.slice(0, at);
        else
          bytes.set(
            bytes.slice(at, at + random(40)),
            random(bytes.length - 40 > 0 ? bytes.length - 40 : 1),
          );
      }
      // Bei PNG zur Hälfte die Prüfsummen nachziehen, damit auch die tieferen Prüfungen erreicht werden.
      if (bytes[0] === 0x89 && random(2) === 0) bytes = fixChecksums(bytes);
      const started = performance.now();
      const r = readImage(bytes, codecs);
      slowest = Math.max(slowest, performance.now() - started);
      if (!r.ok) {
        expect(r.error.code).toBe('VALIDATION_FAILED');
        continue;
      }
      accepted++;
      expect(verifyImage(r.value.asset, codecs).ok).toBe(true);
    }
    expect(accepted).toBeGreaterThan(50);
    expect(slowest).toBeLessThan(1_000);
  });
});

function fixChecksums(bytes: Uint8Array): Uint8Array {
  const out = bytes.slice();
  const view = new DataView(out.buffer);
  for (let at = 8; at + 12 <= out.length;) {
    const length = view.getUint32(at);
    if (length > out.length - at - 12) break;
    const type = String.fromCharCode(...out.subarray(at + 4, at + 8));
    out.set(chunk(type, out.subarray(at + 8, at + 8 + length)), at);
    at += 12 + length;
  }
  return out;
}

describe('inflateZlib', () => {
  const inputs = [
    new Uint8Array(0),
    Uint8Array.from(ascii('abc')),
    Uint8Array.from({ length: 200_000 }, (_, i) => (i * i) >> 7),
    Uint8Array.from({ length: 100_000 }, (_, i) =>
      i % 700 < 350 ? 7 : (i * 2_654_435_761) >>> 24,
    ),
    pngRows({
      width: 300,
      height: 200,
      depth: 8,
      colorType: 2,
      sample: (x, y, c) => (x + y * c) & 255,
    }),
  ];

  it('liefert für alle Stufen dasselbe wie zlib', () => {
    for (const input of inputs) {
      for (const level of [0, 1, 6, 9]) {
        const out = inflateZlib(deflateSync(input, { level }), input.length);
        expect(Buffer.from(out).equals(Buffer.from(input))).toBe(true);
      }
    }
  });

  it('wirft bei falscher Länge und kaputten Daten, ohne zu hängen', () => {
    const input = inputs[3] ?? new Uint8Array(0);
    const packed = deflateSync(input);
    expect(() => inflateZlib(packed, input.length - 1)).toThrow();
    expect(() => inflateZlib(packed, input.length + 1)).toThrow();
    expect(() => inflateZlib(packed.subarray(0, packed.length >> 1), input.length)).toThrow();
    for (let i = 0; i < 2_000; i++) {
      const bad = Uint8Array.from(packed);
      const at = 2 + ((i * 7_919) % (bad.length - 6));
      bad[at] = (bad[at] ?? 0) ^ (1 << (i % 8));
      try {
        inflateZlib(bad, input.length);
      } catch (e) {
        expect(e).toBeInstanceOf(Error);
      }
    }
  });
});
