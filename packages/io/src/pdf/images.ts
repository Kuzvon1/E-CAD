/** Bilder im PDF (M15, ADR 0094): je Inhalt ein Bildobjekt, Transparenz als `/SMask`. */
import type { DeflateFunction, ImageDrawCommand } from '@ecad/core';
import { sniffImageFormat } from '@ecad/core';
import { corrupt } from '../image/common';
import { inflateZlib } from '../image/inflate';
import { parseJpeg } from '../image/jpeg';
import { inflatePng, parsePng, pngSamples } from '../image/png';

export interface PdfImageStream {
  /** Einträge des Strom-Wörterbuchs ohne `/Length` und `/SMask`. */
  readonly entries: string;
  readonly bytes: Uint8Array;
}

export interface PdfImage extends PdfImageStream {
  readonly mask: PdfImageStream | null;
}

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join('');

function dict(width: number, height: number, space: string, bits: number, filter = ''): string {
  return `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${space} /BitsPerComponent ${bits}${filter}`;
}

/** Bildstrom aus den bereinigten Daten; wirft `ImageFailure`, wenn sie unlesbar sind. */
export function preparePdfImage(bytes: Uint8Array, deflate: DeflateFunction | null): PdfImage {
  const format = sniffImageFormat(bytes);
  if (format === 'jpeg') {
    const jpeg = parseJpeg(bytes);
    const space = jpeg.components === 1 ? '/DeviceGray' : '/DeviceRGB';
    return {
      entries: dict(jpeg.width, jpeg.height, space, 8, ' /Filter /DCTDecode'),
      bytes: jpeg.bytes,
      mask: null,
    };
  }
  if (format !== 'png') return corrupt('neither png nor jpeg');
  const png = parsePng(bytes);
  const { width, height, depth, colorType } = png;
  const colors = colorType === 2 || colorType === 6 ? 3 : 1;
  let space = colors === 3 ? '/DeviceRGB' : '/DeviceGray';
  if (colorType === 3 && png.palette !== null) {
    space = `[/Indexed /DeviceRGB ${png.palette.length / 3 - 1} <${hex(png.palette)}>]`;
  }
  const unchanged =
    !png.interlaced && depth <= 8 && png.transparency === null && (colorType & 4) === 0;
  if (unchanged) {
    const filter = ` /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${colors} /BitsPerComponent ${depth} /Columns ${width} >>`;
    return { entries: dict(width, height, space, depth, filter), bytes: png.data, mask: null };
  }
  const samples = pngSamples(png, inflatePng(png, inflateZlib));
  const packed = deflate === null ? '' : ' /Filter /FlateDecode';
  const pack = (data: Uint8Array): Uint8Array => (deflate === null ? data : deflate(data));
  return {
    entries: dict(width, height, space, samples.bits, packed),
    bytes: pack(samples.color),
    mask:
      samples.alpha === null
        ? null
        : {
            entries: dict(width, height, '/DeviceGray', samples.bits, packed),
            bytes: pack(samples.alpha),
          },
  };
}

/**
 * Matrix vom Einheitsquadrat des Bildes (Ursprung unten links) auf das Rechteck der Seite (y unten):
 * erst waagerecht spiegeln, dann im Uhrzeigersinn drehen, dann einpassen. Alle Werte sind ganzzahlig.
 */
export function imageMatrix(c: ImageDrawCommand): [number, number, number, number, number, number] {
  const corner = (u: number, v: number): readonly [number, number] => {
    const s = c.mirrored ? 1 - u : u;
    const t = 1 - v;
    const turned = [
      [s, t],
      [1 - t, s],
      [1 - s, 1 - t],
      [t, 1 - s],
    ][c.quarterTurns] as [number, number];
    return [c.x + c.width * turned[0], c.y + c.height * turned[1]];
  };
  const [e, f] = corner(0, 0);
  const [ux, uy] = corner(1, 0);
  const [vx, vy] = corner(0, 1);
  return [ux - e, uy - f, vx - e, vy - f, e, f];
}
