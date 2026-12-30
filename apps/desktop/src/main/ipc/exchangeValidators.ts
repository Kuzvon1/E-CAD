import { ecadError, err, ok } from '@ecad/core';
import {
  ExportJobLimits,
  ExportTargets,
  ImageLimits,
  LabelEntryKinds,
  PdfBookmarkLimits,
  ReportExportLimits,
  SupportedLanguages,
  XlsxWriteLimits,
  type DxfWriteOptions,
  type EcadResult,
  type ExchangeIpcRequest,
  type ExchangeIpcRequestValidators,
  type LabelEntry,
  type PdfBookmark,
  type XlsxColumn,
  type XlsxSheet,
} from '@ecad/core/contracts';
import { validateDisplayPages } from '@ecad/io';

/**
 * Kanalgruppe `export:*`, `report:export-xlsx`, `dxf:*`, `labels:*`, `project-json:*` (M9). Strikt wie alle
 * Kanäle: unbekannte Felder werden abgelehnt, Mengen geprüft, bevor über sie gelaufen wird. Fehlermeldungen
 * nennen nie Inhalte.
 */

/** Ersatzname, wenn der Vorschlag des Renderers nicht dem Muster entspricht. */
export const ExportFallbackName = 'export';

const Limits = {
  tokenMaxLength: 100,
  maxLayerNames: 10_000,
  maxNameLength: 500,
  maxDxfScale: 1_000,
  maxIdLength: 200,
  maxLabelEntries: XlsxWriteLimits.maxRows * LabelEntryKinds.length,
} as const;

class Rejected extends Error {}

export const fail = (detail: string): never => {
  throw new Rejected(detail);
};

type Obj = Record<string, unknown>;

export function object(value: unknown, path: string): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(`${path}: expected object`);
  }
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) fail(`${path}: expected object`);
  return value as Obj;
}

/** Objekt mit genau den erlaubten Feldern (fehlende prüft der jeweilige Feldprüfer). */
export function strict(value: unknown, path: string, allowed: readonly string[]): Obj {
  const result = object(value, path);
  const extra = Object.keys(result).find((key) => !allowed.includes(key));
  if (extra !== undefined) fail(`${path}: unknown field ${extra.slice(0, 40)}`);
  return result;
}

export function array(value: unknown, path: string, max: number, min = 0): readonly unknown[] {
  if (!Array.isArray(value)) return fail(`${path}: expected array`);
  if (value.length < min || value.length > max) fail(`${path}: invalid length`);
  return value;
}

export function string(value: unknown, path: string, max: number): string {
  if (typeof value !== 'string' || value.length > max) return fail(`${path}: invalid string`);
  return value;
}

export function integer(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    return fail(`${path}: invalid integer`);
  }
  return value;
}

export function oneOf<T extends string>(value: unknown, values: readonly T[], path: string): T {
  return values.find((candidate) => candidate === value) ?? fail(`${path}: invalid value`);
}

export function guard<T>(fn: (payload: unknown) => EcadResult<T> | T) {
  return (payload: unknown): EcadResult<T> => {
    try {
      const result = fn(payload);
      return isResult<T>(result) ? result : ok(result);
    } catch (cause) {
      if (cause instanceof Rejected) {
        return err(ecadError('VALIDATION_FAILED', undefined, cause.message));
      }
      throw cause;
    }
  };
}

const isResult = <T>(value: unknown): value is EcadResult<T> =>
  typeof value === 'object' && value !== null && 'ok' in value;

export const empty = guard<undefined>((payload) => {
  if (payload !== undefined) strict(payload, 'request', []);
  return ok(undefined);
});

const imageHashRe = new RegExp(ImageLimits.hashPattern);

/** Prüfsummen von Bildern, ohne Doppel. */
export function imageHashes(value: unknown, path: string): readonly string[] {
  const list = array(value, path, ImageLimits.maxImages).map((entry) => {
    const hash = string(entry, path, 64);
    return imageHashRe.test(hash) ? hash : fail(`${path}: invalid hash`);
  });
  if (new Set(list).size !== list.length) fail(`${path}: duplicate`);
  return list;
}

const fileNameRe = new RegExp(ExportJobLimits.fileNamePattern, 'u');

export const suggestedName = (value: unknown): string => {
  const name = string(value, 'suggestedName', 10_000);
  return fileNameRe.test(name) ? name : ExportFallbackName;
};

const token = (value: unknown): string => string(value, 'token', Limits.tokenMaxLength);

function dxfOptions(value: unknown): DxfWriteOptions {
  const o = strict(value, 'dxf', ['layerNames', 'frameLayerName', 'scale']);
  const names = object(o['layerNames'], 'dxf.layerNames');
  const keys = Object.keys(names);
  if (keys.length > Limits.maxLayerNames) fail('dxf.layerNames: too many');
  const layerNames: Record<string, string> = {};
  for (const key of keys) {
    if (key === '__proto__' || key.length > Limits.maxIdLength) fail('dxf.layerNames: invalid key');
    layerNames[key] = string(names[key], 'dxf.layerNames', Limits.maxNameLength);
  }
  return {
    layerNames,
    frameLayerName: string(o['frameLayerName'], 'dxf.frameLayerName', Limits.maxNameLength),
    scale: integer(o['scale'], 'dxf.scale', 1, Limits.maxDxfScale),
  };
}

const exportBegin = guard<ExchangeIpcRequest<'export:begin'>>((payload) => {
  const o = strict(payload, 'request', [
    'target',
    'pageCount',
    'title',
    'suggestedName',
    'fileNames',
    'dxf',
    'imageHashes',
    'pageIds',
  ]);
  const target = oneOf(o['target'], ExportTargets, 'target');
  const pageCount = integer(o['pageCount'], 'pageCount', 1, ExportJobLimits.maxPages);
  const expected = target === 'pdf' ? 0 : pageCount;
  const fileNames = array(o['fileNames'], 'fileNames', expected, expected).map((name) => {
    const text = string(name, 'fileNames', 100);
    if (!fileNameRe.test(text)) fail('fileNames: invalid name');
    return text;
  });
  if (target !== 'dxf' && o['dxf'] !== null) fail('dxf: must be null');
  if (target !== 'pdf' && o['pageIds'] !== undefined) fail('pageIds: only for pdf');
  const hashes =
    o['imageHashes'] === undefined ? undefined : imageHashes(o['imageHashes'], 'imageHashes');
  const pageIds =
    o['pageIds'] === undefined
      ? undefined
      : array(o['pageIds'], 'pageIds', pageCount, pageCount).map((id) =>
          string(id, 'pageIds', Limits.maxIdLength),
        );
  return {
    target,
    pageCount,
    title: string(o['title'], 'title', ReportExportLimits.titleMaxLength),
    suggestedName: suggestedName(o['suggestedName']),
    fileNames,
    dxf: target === 'dxf' ? dxfOptions(o['dxf']) : null,
    ...(hashes === undefined ? {} : { imageHashes: hashes }),
    ...(pageIds === undefined ? {} : { pageIds }),
  };
});

/** Felder einer Seite (`PageDisplayList`); Inhalt und Grenzen prüft `validateDisplayPages`. */
export const DisplayPageKeys = ['pageId', 'sheetWidth', 'sheetHeight', 'items', 'links'] as const;

const exportAppend = guard<ExchangeIpcRequest<'export:append'>>((payload) => {
  const type = oneOf(object(payload, 'request')['type'], ['pages', 'png'], 'type');
  const max = ExportJobLimits.maxPagesPerAppend;
  if (type === 'png') {
    const o = strict(payload, 'request', ['token', 'type', 'images']);
    let total = 0;
    const images = array(o['images'], 'images', max, 1).map((image) => {
      if (!(image instanceof Uint8Array)) return fail('images: expected bytes');
      total += image.byteLength;
      if (total > ExportJobLimits.maxPngBytes) fail('images: too large');
      return image;
    });
    return { token: token(o['token']), type, images };
  }
  const o = strict(payload, 'request', ['token', 'type', 'pages']);
  const id = token(o['token']);
  array(o['pages'], 'pages', max, 1).forEach((page, i) => {
    strict(page, `pages[${String(i)}]`, DisplayPageKeys);
  });
  const pages = validateDisplayPages(o['pages']);
  return pages.ok ? ok({ token: id, type, pages: pages.value }) : pages;
});

function bookmarkTree(value: unknown): readonly PdfBookmark[] {
  let total = 0;
  const level = (raw: unknown, depth: number): PdfBookmark[] => {
    if (depth > PdfBookmarkLimits.maxDepth) fail('bookmarks: too deep');
    const list = array(raw, 'bookmarks', PdfBookmarkLimits.maxTotal);
    total += list.length;
    if (total > PdfBookmarkLimits.maxTotal) fail('bookmarks: too many');
    return list.map((entry) => {
      const o = strict(entry, 'bookmarks', ['title', 'pageIndex', 'children']);
      const result = {
        title: string(o['title'], 'bookmarks.title', Limits.maxNameLength),
        pageIndex: integer(o['pageIndex'], 'bookmarks.pageIndex', 0, ExportJobLimits.maxPages - 1),
      };
      return o['children'] === undefined
        ? result
        : { ...result, children: level(o['children'], depth + 1) };
    });
  };
  return level(value, 1);
}

const exportFinish = guard<ExchangeIpcRequest<'export:finish'>>((payload) => {
  const o = strict(payload, 'request', ['token', 'bookmarks']);
  return { token: token(o['token']), bookmarks: bookmarkTree(o['bookmarks']) };
});

const exportCancel = guard<ExchangeIpcRequest<'export:cancel'>>((payload) => {
  const o = strict(payload, 'request', ['token']);
  return { token: token(o['token']) };
});

/**
 * Zelle ohne Kopie prüfen: Ein großer Bericht hat Hunderttausende davon, und Main soll dabei nicht stehen.
 * Strukturell geklonte Objekte haben nur eigene Felder.
 */
function checkXlsxCell(value: unknown): void {
  if (value === null) return;
  if (typeof value !== 'object') fail('cell: expected object');
  const cell = value as Obj;
  let keys = 0;
  for (const key in cell) {
    if (key !== 'kind' && key !== 'value') fail('cell: unknown field');
    keys++;
  }
  const { kind, value: text } = cell;
  if (keys !== 2 || (kind !== 'text' && kind !== 'number')) fail('cell.kind: invalid value');
  if (typeof text !== 'string' || text.length > XlsxWriteLimits.maxCellLength) {
    fail('cell.value: invalid string');
  }
}

function xlsxColumn(value: unknown): XlsxColumn {
  const o = strict(value, 'column', ['header', 'width', 'hidden', 'editable']);
  const flag = (key: 'hidden' | 'editable'): boolean | undefined => {
    const v = o[key];
    if (v !== undefined && typeof v !== 'boolean') fail(`column.${key}: invalid`);
    return v as boolean | undefined;
  };
  const width = o['width'];
  if (typeof width !== 'number' || !(width >= 1 && width <= 100)) fail('column.width: invalid');
  return {
    header: string(o['header'], 'column.header', XlsxWriteLimits.maxCellLength),
    width: width as number,
    hidden: flag('hidden'),
    editable: flag('editable'),
  };
}

/** Meldung mit Zahl statt „Eingabe ungültig“, wenn eine Tabelle für Excel zu groß ist. */
function xlsxTooLarge(value: unknown): EcadResult<never> | null {
  const rows = (value as { sheet?: { rows?: unknown } } | null)?.sheet?.rows;
  if (!Array.isArray(rows)) return null;
  const limit = XlsxWriteLimits.maxRows - 1;
  if (rows.length > limit) {
    const params = { reason: 'exportTooManyRows', count: rows.length, limit };
    return err(ecadError('VALIDATION_FAILED', params, 'too many rows'));
  }
  const cells = (rows as unknown[]).reduce<number>(
    (sum, row) => sum + (Array.isArray(row) ? row.length : 0),
    0,
  );
  if (cells <= XlsxWriteLimits.maxCells) return null;
  const params = { reason: 'exportTooManyCells', count: cells, limit: XlsxWriteLimits.maxCells };
  return err(ecadError('VALIDATION_FAILED', params, 'too many cells'));
}

function xlsxSheet(value: unknown): XlsxSheet {
  const o = strict(value, 'sheet', ['name', 'columns', 'rows']);
  const columns = array(o['columns'], 'sheet.columns', XlsxWriteLimits.maxColumns, 1);
  const rows = array(o['rows'], 'sheet.rows', XlsxWriteLimits.maxRows - 1);
  let cells = 0;
  for (const row of rows) {
    const values = array(row, 'sheet.row', columns.length);
    cells += values.length;
    if (cells > XlsxWriteLimits.maxCells) fail('sheet: too many cells');
    values.forEach(checkXlsxCell);
  }
  return {
    name: string(o['name'], 'sheet.name', 31),
    columns: columns.map(xlsxColumn),
    rows: rows as XlsxSheet['rows'],
  };
}

const exportXlsx = guard<ExchangeIpcRequest<'report:export-xlsx'>>((payload) => {
  const tooLarge = xlsxTooLarge(payload);
  if (tooLarge !== null) return tooLarge;
  const o = strict(payload, 'request', ['sheet', 'suggestedName']);
  return { sheet: xlsxSheet(o['sheet']), suggestedName: suggestedName(o['suggestedName']) };
});

function labelEntry(value: unknown): LabelEntry {
  const o = strict(value, 'entry', ['kind', 'id', 'designation', 'info', 'text']);
  const text = (key: string) => string(o[key], `entry.${key}`, XlsxWriteLimits.maxCellLength);
  return {
    kind: oneOf(o['kind'], LabelEntryKinds, 'entry.kind'),
    id: string(o['id'], 'entry.id', Limits.maxIdLength),
    designation: text('designation'),
    info: text('info'),
    text: text('text'),
  };
}

const exportLabels = guard<ExchangeIpcRequest<'labels:export'>>((payload) => {
  const o = strict(payload, 'request', ['model', 'language', 'suggestedName']);
  const model = strict(o['model'], 'model', ['entries']);
  return {
    model: {
      entries: array(model['entries'], 'model.entries', Limits.maxLabelEntries).map(labelEntry),
    },
    language: oneOf(o['language'], SupportedLanguages, 'language'),
    suggestedName: suggestedName(o['suggestedName']),
  };
});

export const exchangeRequestValidators: ExchangeIpcRequestValidators = {
  'export:begin': exportBegin,
  'export:append': exportAppend,
  'export:finish': exportFinish,
  'export:cancel': exportCancel,
  'report:export-xlsx': exportXlsx,
  'dxf:import': empty,
  'labels:export': exportLabels,
  'labels:import': empty,
  'project-json:export': empty,
  'project-json:import': empty,
};
