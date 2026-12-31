import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { ecadError, err, ok, validateDxfDrawing, validateMacroFile } from '@ecad/core';
import type {
  DeflateFunction,
  EcadResult,
  ImageAsset,
  ImageBytesProvider,
  ImageCodecs,
  IoWorkerRequest,
  IoWorkerTask,
  IoWorkerTaskMap,
  PageDisplayList,
  PdfWriterSession,
  ValidateMacroFile,
} from '@ecad/core/contracts';
import {
  createPdfWriter,
  encodeUtf8,
  parseCsvFile,
  readDxf,
  readImage,
  readLabelWorkbook,
  readPlcAmlAny,
  readPlcCsv,
  readProjectJson,
  readTranslationFile,
  readXlsxFile,
  verifyImage,
  writeDxf,
  writeLabelWorkbook,
  writeProjectJson,
  writeTranslationCsv,
  writeTranslationXlsx,
  writeXlsx,
} from '@ecad/io';
import { buildPrintDocument, displayListToSvg } from '@ecad/render/svg';
import { readMacro, summarizeMacro } from '../macros/readMacro';
import { readSymbolLibraryBytes } from '../libraries/readLibrary';
import { packState, unpackState } from './stateArchive';
import { boundedInflateRaw, reportDeflate, zipDeflateRaw } from './zlib';

/**
 * Die Aufgaben des Ein-/Ausgabe-Workers (ioWorker.ts, ADR 0055): reine Rechnung auf Bytes und Daten, ohne
 * Dateizugriff. Getrennt vom Thread-Einstieg, damit die Tests sie direkt aufrufen können.
 */
export type IoTaskResult = EcadResult<IoWorkerTaskMap[IoWorkerTask]['output']>;
export type IoTaskHandler = (request: IoWorkerRequest) => IoTaskResult;

export interface IoTaskOptions {
  /** PDF-Kompression; `null` = ungepackt (Tests). */
  readonly deflate?: DeflateFunction | null;
  /** Prüfung fremder Makrodateien; Tests können sie ersetzen. */
  readonly validateMacro?: ValidateMacroFile;
}

const internal = (detail: string): EcadResult<never> =>
  err(ecadError('INTERNAL', undefined, detail));

/** Mit zlib-Kopf und Obergrenze: PNG-Zeilen (ADR 0094). */
export const imageCodecs: ImageCodecs = {
  inflate: (data, maxOutputLength) => new Uint8Array(inflateSync(data, { maxOutputLength })),
  sha256: (data) => createHash('sha256').update(data).digest('hex'),
};

/** Bilder nach Prüfsumme; `null` = keine Daten (die Ausgabe zeichnet den Rahmen mit Kreuz). */
function imageProvider(images: readonly ImageAsset[] | undefined): ImageBytesProvider | undefined {
  if (images === undefined) return undefined;
  const byHash = new Map(images.map((asset) => [asset.ref.hash, asset.bytes]));
  return (hash) => byHash.get(hash) ?? null;
}

/** Je Seite eine Datei; die erste fehlerhafte Seite bricht ab. */
function perPage(
  pages: readonly PageDisplayList[],
  write: (page: PageDisplayList) => EcadResult<Uint8Array>,
): EcadResult<Uint8Array[]> {
  const files: Uint8Array[] = [];
  for (const page of pages) {
    const written = write(page);
    if (!written.ok) return written;
    files.push(written.value);
  }
  return ok(files);
}

export function createIoTaskHandler(options: IoTaskOptions = {}): IoTaskHandler {
  const deflate = options.deflate === undefined ? reportDeflate : options.deflate;
  const validateMacro = options.validateMacro ?? validateMacroFile;
  /** Höchstens ein PDF-Auftrag (Contract `pdfBegin`). */
  let pdf: PdfWriterSession | null = null;

  const run = (request: IoWorkerRequest): IoTaskResult => {
    switch (request.task) {
      case 'pdfBegin': {
        const session = createPdfWriter({
          metadata: request.input.metadata,
          font: { bytes: request.input.font },
          subsetFont: true,
          deflate,
          pageIds: request.input.pageIds,
          images: imageProvider(request.input.images),
        });
        pdf = session.ok ? session.value : null;
        return session.ok ? ok(null) : session;
      }
      case 'pdfAppend': {
        if (pdf === null) return internal('no pdf session');
        for (const page of request.input.pages) {
          const added = pdf.addPage(page);
          if (!added.ok) {
            pdf = null;
            return added;
          }
        }
        return ok(null);
      }
      case 'pdfFinish': {
        if (pdf === null) return internal('no pdf session');
        const session = pdf;
        pdf = null;
        return session.finish(request.input.bookmarks);
      }
      case 'pdfAbort':
        pdf = null;
        return ok(null);
      case 'writeDxf':
        return perPage(request.input.pages, (page) => writeDxf(page, request.input.options));
      case 'writeSvg': {
        const images = imageProvider(request.input.images);
        return perPage(request.input.pages, (page) =>
          ok(encodeUtf8(displayListToSvg(page, { images }))),
        );
      }
      case 'writeXlsx':
        return writeXlsx(request.input.sheets, zipDeflateRaw);
      case 'writeLabels':
        return writeLabelWorkbook(request.input.model, request.input.language, zipDeflateRaw);
      case 'readImage':
        return readImage(request.input.bytes, imageCodecs);
      case 'verifyImages': {
        for (const asset of request.input.images) {
          const checked = verifyImage(asset, imageCodecs);
          if (!checked.ok) return checked;
        }
        return ok(null);
      }
      case 'findBrokenImages':
        return ok(
          request.input.images
            .filter((asset) => !readImage(asset.bytes, imageCodecs).ok)
            .map((asset) => asset.ref.hash),
        );
      case 'buildPrintDocument':
        return ok(
          buildPrintDocument(request.input.job, request.input.pages, request.input.availableImages),
        );
      case 'readSymbolLibrary':
        return readSymbolLibraryBytes(request.input);
      case 'writeProjectJson':
        return writeProjectJson(request.input);
      case 'readDxf': {
        const drawing = readDxf(request.input.bytes);
        // Ein Lesefehler darf nie ein ungültiges Modell liefern (Contract `ValidateDxfDrawing`).
        return drawing.ok ? validateDxfDrawing(drawing.value) : drawing;
      }
      case 'readLabels':
        return ok(readLabelWorkbook(request.input.bytes, boundedInflateRaw));
      case 'readPlc':
        return ok(
          request.input.format === 'aml'
            ? readPlcAmlAny(request.input.bytes)
            : readPlcCsv(request.input.bytes),
        );
      case 'readTable':
        return request.input.format === 'csv'
          ? parseCsvFile(request.input.bytes, {
              sheetName: request.input.sheetName,
              separator: 'auto',
            })
          : readXlsxFile(request.input.bytes, boundedInflateRaw);
      case 'readProjectJson':
        return readProjectJson(request.input.files);
      case 'readMacro':
        return readMacro(request.input, validateMacro);
      case 'summarizeMacro':
        return summarizeMacro(request.input.bytes, validateMacro);
      case 'packState':
        return packState(request.input);
      case 'unpackState':
        return unpackState(request.input);
      case 'writeTranslations': {
        const { table, format, language, dialect } = request.input;
        return format === 'csv'
          ? writeTranslationCsv(table, language, dialect)
          : writeTranslationXlsx(table, language, zipDeflateRaw);
      }
      case 'readTranslations':
        return ok(readTranslationFile(request.input.bytes, boundedInflateRaw));
    }
  };

  return (request) => {
    try {
      return run(request);
    } catch (cause) {
      return internal(`task ${request.task} threw: ${String(cause).slice(0, 200)}`);
    }
  };
}

/** Ergebnis-Bytes, die übertragen statt kopiert werden (`transferList`). */
export function transferableResult(result: IoTaskResult): {
  readonly result: IoTaskResult;
  readonly transfer: ArrayBuffer[];
} {
  const transfer: ArrayBuffer[] = [];
  // Ausschnitte (Puffer-Pool von Node) vorher kopieren: übertragen wird immer der ganze Puffer.
  const own = (bytes: Uint8Array): Uint8Array => {
    const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
    const copy = whole ? bytes : new Uint8Array(bytes);
    const buffer = copy.buffer as ArrayBuffer;
    if (!transfer.includes(buffer)) transfer.push(buffer);
    return copy;
  };
  if (!result.ok) return { result, transfer };
  const value: unknown = result.value;
  if (value instanceof Uint8Array) return { result: ok(own(value)), transfer };
  if (Array.isArray(value)) {
    const items = value.map((item: unknown) => {
      if (item instanceof Uint8Array) return own(item);
      const file = item as { readonly path: string; readonly bytes: Uint8Array };
      return { path: file.path, bytes: own(file.bytes) };
    });
    return { result: ok(items) as unknown as IoTaskResult, transfer };
  }
  if (typeof value === 'object' && value !== null && 'packed' in value) {
    const state = value as { readonly checksum: string; readonly packed: Uint8Array };
    return { result: ok({ ...state, packed: own(state.packed) }) as IoTaskResult, transfer };
  }
  return { result, transfer };
}
