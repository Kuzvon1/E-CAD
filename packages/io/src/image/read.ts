/** io `readImage` (Contract `ReadImage`, ADR 0094). */
import type {
  EcadResult,
  ImageAsset,
  ImageCodecs,
  ImageFormat,
  ImageOrientation,
  ReadImage,
} from '@ecad/core';
import { ImageLimits, ecadError, err, ok, sniffImageFormat } from '@ecad/core';
import { ImageFailure, fail } from './common';
import { parseJpeg } from './jpeg';
import { buildPng, inflatePng, parsePng } from './png';

interface Cleaned {
  readonly format: ImageFormat;
  readonly width: number;
  readonly height: number;
  readonly bytes: Uint8Array;
  readonly orientation: ImageOrientation;
}

function clean(source: Uint8Array, codecs: ImageCodecs): Cleaned {
  if (source.length > ImageLimits.maxSourceBytes) fail('imageTooLarge', 'source file is too large');
  const format = sniffImageFormat(source);
  if (format === null) return fail('imageNotSupported', 'neither png nor jpeg');
  if (format === 'jpeg') return { format, ...parseJpeg(source) };
  const png = parsePng(source);
  // Nur zur Prüfung; die entpackten Daten werden sofort wieder frei.
  inflatePng(png, codecs.inflate);
  const { width, height, orientation } = png;
  return { format, width, height, orientation, bytes: buildPng(png) };
}

function failure<T>(e: unknown): EcadResult<T> {
  // Auch unerwartete Fehler an fremden Dateien enden hier als „beschädigt“, nie als Absturz.
  const reason = e instanceof ImageFailure ? e.reason : 'imageCorrupt';
  const detail = e instanceof Error ? e.message.slice(0, 200) : 'image cannot be read';
  return err(ecadError('VALIDATION_FAILED', { reason }, detail));
}

export const readImage: ReadImage = (source, codecs) => {
  try {
    const image = clean(source, codecs);
    if (image.bytes.length > ImageLimits.maxStoredBytes) {
      fail('imageTooLarge', 'cleaned file is too large');
    }
    return ok({
      asset: {
        ref: {
          hash: codecs.sha256(image.bytes),
          format: image.format,
          pixelWidth: image.width,
          pixelHeight: image.height,
        },
        bytes: image.bytes,
      },
      orientation: image.orientation,
    });
  } catch (e) {
    return failure(e);
  }
};

/**
 * Für `verifyImages`: Die Daten müssen schon bereinigt sein (`readImage` liefert dieselben Bytes) und zum
 * Verweis passen (Prüfsumme, Format, Maße).
 */
export function verifyImage(asset: ImageAsset, codecs: ImageCodecs): EcadResult<null> {
  const read = readImage(asset.bytes, codecs);
  if (!read.ok) return read;
  const { ref, bytes } = read.value.asset;
  const same =
    ref.hash === asset.ref.hash &&
    ref.format === asset.ref.format &&
    ref.pixelWidth === asset.ref.pixelWidth &&
    ref.pixelHeight === asset.ref.pixelHeight &&
    bytes.length === asset.bytes.length &&
    bytes.every((v, i) => v === asset.bytes[i]);
  return same
    ? ok(null)
    : failure(new ImageFailure('imageCorrupt', 'image does not match its reference'));
}
