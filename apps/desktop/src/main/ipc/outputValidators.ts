/**
 * Prüfer der Kanäle zu Bildern, Drucken, Bibliotheken und Makro-Zwischenstand (M15, contracts/outputModel.ts). Strikt
 * wie alle Kanäle: unbekannte Felder werden abgelehnt, Mengen geprüft, bevor über sie gelaufen wird. Fehlermeldungen
 * nennen nie Inhalte.
 */
import {
  ExportJobLimits,
  ImageFormats,
  ImageLimits,
  PageFormats,
  PrintDuplexModes,
  PrintLimits,
  SymbolLimits,
  type ImageAsset,
  type MacroDraft,
  type OutputIpcInvokeMap,
  type OutputIpcRequestValidators,
  type PageFormatId,
  type PrintJob,
  type PrintTarget,
  type SymbolLibraryFile,
} from '@ecad/core/contracts';
import { validateDisplayPages } from '@ecad/io';
import {
  array,
  DisplayPageKeys,
  empty,
  fail,
  guard,
  imageHashes,
  integer,
  object,
  oneOf,
  strict,
  string,
  suggestedName,
} from './exchangeValidators';
import { macroEnvelope, macroIdValue } from './extensionValidators';
import { ok } from '@ecad/core';

type Request<C extends keyof OutputIpcInvokeMap> = OutputIpcInvokeMap[C]['request'];

const PaperFormats = Object.keys(PageFormats) as PageFormatId[];
/** Weiter als das größte Blatt liegt keine Ecke. */
const MaxOffset = 200_000;
const libraryIdRe = new RegExp(SymbolLimits.libraryIdPattern);
const checksumRe = /^[0-9a-f]{64}$/;

const boolean = (value: unknown, path: string): boolean =>
  typeof value === 'boolean' ? value : fail(`${path}: expected boolean`);

const token = (value: unknown): string => string(value, 'token', 100);

const checksum = (value: unknown, path: string): string => {
  const text = string(value, path, 64);
  return checksumRe.test(text) ? text : fail(`${path}: invalid checksum`);
};

const libraryId = (value: unknown): string => {
  const id = string(value, 'libraryId', SymbolLimits.libraryIdMaxLength);
  return libraryIdRe.test(id) ? id : fail('libraryId: invalid');
};

function imageAsset(value: unknown): ImageAsset {
  const o = strict(value, 'image', ['ref', 'bytes']);
  const r = strict(o['ref'], 'image.ref', ['hash', 'format', 'pixelWidth', 'pixelHeight']);
  const pixels = (key: 'pixelWidth' | 'pixelHeight') =>
    integer(r[key], `image.ref.${key}`, 1, ImageLimits.maxEdgePixels);
  const bytes = o['bytes'];
  if (!(bytes instanceof Uint8Array)) return fail('image.bytes: expected bytes');
  if (bytes.byteLength < 1 || bytes.byteLength > ImageLimits.maxStoredBytes) {
    fail('image.bytes: invalid length');
  }
  return {
    ref: {
      hash: checksum(r['hash'], 'image.ref.hash'),
      format: oneOf(r['format'], ImageFormats, 'image.ref.format'),
      pixelWidth: pixels('pixelWidth'),
      pixelHeight: pixels('pixelHeight'),
    },
    bytes,
  };
}

const adoptImages = guard<Request<'image:adopt'>>((payload) => {
  const o = strict(payload, 'request', ['images']);
  let total = 0;
  const images = array(o['images'], 'images', ImageLimits.maxImages).map((entry) => {
    const asset = imageAsset(entry);
    total += asset.bytes.byteLength;
    if (total > ImageLimits.maxTotalBytes) fail('images: too large');
    return asset;
  });
  return { images };
});

function printJobs(value: unknown): PrintJob[] {
  let total = 0;
  return array(value, 'jobs', PrintLimits.maxSheets, 1).map((job) => {
    const o = strict(job, 'job', ['paper', 'orientation', 'sheets']);
    const sheets = array(o['sheets'], 'job.sheets', PrintLimits.maxSheetsPerJob, 1).map((sheet) => {
      const s = strict(sheet, 'sheet', ['index', 'factor', 'offsetX', 'offsetY']);
      const factor = s['factor'];
      if (typeof factor !== 'number' || !(factor > 0 && factor <= 1)) fail('sheet.factor: invalid');
      return {
        index: integer(s['index'], 'sheet.index', 0, PrintLimits.maxSheets - 1),
        factor: factor as number,
        offsetX: integer(s['offsetX'], 'sheet.offsetX', -MaxOffset, MaxOffset),
        offsetY: integer(s['offsetY'], 'sheet.offsetY', -MaxOffset, MaxOffset),
      };
    });
    total += sheets.length;
    if (total > PrintLimits.maxSheets) fail('jobs: too many sheets');
    return {
      paper: oneOf(o['paper'], PaperFormats, 'job.paper'),
      orientation: oneOf(o['orientation'], ['portrait', 'landscape'], 'job.orientation'),
      sheets,
    };
  });
}

function printTarget(value: unknown): PrintTarget {
  const type = oneOf(object(value, 'target')['type'], ['printer', 'file'], 'target.type');
  if (type === 'file') {
    const o = strict(value, 'target', ['type', 'suggestedName']);
    return { type, suggestedName: suggestedName(o['suggestedName']) };
  }
  const o = strict(value, 'target', ['type', 'printerName', 'copies', 'color', 'duplex']);
  const printerName = string(o['printerName'], 'target.printerName', 500);
  if (printerName === '') fail('target.printerName: empty');
  return {
    type,
    printerName,
    copies: integer(o['copies'], 'target.copies', 1, PrintLimits.maxCopies),
    color: boolean(o['color'], 'target.color'),
    duplex: oneOf(o['duplex'], PrintDuplexModes, 'target.duplex'),
  };
}

const beginPrint = guard<Request<'print:begin'>>((payload) => {
  const o = strict(payload, 'request', ['jobs', 'target', 'imageHashes']);
  return {
    jobs: printJobs(o['jobs']),
    target: printTarget(o['target']),
    imageHashes: imageHashes(o['imageHashes'], 'imageHashes'),
  };
});

const appendPrint = guard<Request<'print:append'>>((payload) => {
  const o = strict(payload, 'request', ['token', 'pages']);
  const id = token(o['token']);
  array(o['pages'], 'pages', ExportJobLimits.maxPagesPerAppend, 1).forEach((page, i) => {
    strict(page, `pages[${String(i)}]`, DisplayPageKeys);
  });
  const pages = validateDisplayPages(o['pages']);
  return pages.ok ? ok({ token: id, pages: pages.value }) : pages;
});

const byToken = guard<{ readonly token: string }>((payload) => ({
  token: token(strict(payload, 'request', ['token'])['token']),
}));

const byLibraryId = guard<{ readonly libraryId: string }>((payload) => ({
  libraryId: libraryId(strict(payload, 'request', ['libraryId'])['libraryId']),
}));

/** Hülle und Größe; den Inhalt prüft der Worker an genau den Bytes, die gespeichert werden. */
const storeLibrary = guard<Request<'user-library:store'>>((payload) => {
  const o = strict(payload, 'request', ['file', 'expectedChecksum']);
  const file = object(o['file'], 'file');
  libraryId(file['libraryId']);
  let size: number;
  try {
    size = Buffer.byteLength(JSON.stringify(file), 'utf8');
  } catch {
    return fail('file: not serializable');
  }
  if (size > SymbolLimits.libraryFileMaxBytes) fail('file: too large');
  const expected = o['expectedChecksum'];
  return {
    file: file as unknown as SymbolLibraryFile,
    expectedChecksum: expected === null ? null : checksum(expected, 'expectedChecksum'),
  };
});

const byMacroId = guard<{ readonly macroId: string }>((payload) => ({
  macroId: macroIdValue(strict(payload, 'request', ['macroId'])['macroId']),
}));

const saveDraft = guard<{ readonly draft: MacroDraft }>((payload) => {
  const draft = strict(strict(payload, 'request', ['draft'])['draft'], 'draft', [
    'macro',
    'baseChecksum',
    'savedAt',
  ]);
  const savedAt = string(draft['savedAt'], 'draft.savedAt', 40);
  if (Number.isNaN(Date.parse(savedAt))) fail('draft.savedAt: invalid');
  return {
    draft: {
      macro: macroEnvelope(draft['macro']),
      baseChecksum: checksum(draft['baseChecksum'], 'draft.baseChecksum'),
      savedAt,
    },
  };
});

export const outputRequestValidators: OutputIpcRequestValidators = {
  'image:import': empty,
  'image:get': guard<Request<'image:get'>>((payload) => ({
    hashes: imageHashes(strict(payload, 'request', ['hashes'])['hashes'], 'hashes'),
  })),
  'image:adopt': adoptImages,
  'print:printers': empty,
  'print:begin': beginPrint,
  'print:append': appendPrint,
  'print:finish': byToken,
  'print:cancel': byToken,
  'user-library:list': empty,
  'user-library:get': byLibraryId,
  'user-library:pick': empty,
  'user-library:store': storeLibrary,
  'user-library:remove': byLibraryId,
  'macro-draft:get': byMacroId,
  'macro-draft:save': saveDraft,
  'macro-draft:discard': byMacroId,
};
