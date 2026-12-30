import type {
  CsvDialect,
  CsvTable,
  DisplayItem,
  DisplayItemSource,
  DrawCommand,
  EcadError,
  EcadResult,
  PageDisplayList,
  PageLink,
  PdfBookmark,
  ValidateDisplayPages,
  ReportCsvExportRequest,
  ReportPdfExportRequest,
  ResolvedStroke,
  ValidateCsvExportRequest,
  ValidatePdfExportRequest,
} from '@ecad/core';
import {
  CsvDialects,
  CsvLimits,
  DisplayItemRoles,
  ExportJobLimits,
  FontKeys,
  ImageFormats,
  ImageLimits,
  LineTypes,
  PdfBookmarkLimits,
  PdfLimits,
  PdfLinkLimits,
  ReportExportLimits,
  TextHAligns,
  TextVAligns,
  ecadError,
  err,
  ok,
} from '@ecad/core';
import { checkCsvTable } from './csv';

/**
 * Strenge Prüfung von Export-Nutzlasten aus dem (nicht vertrauenswürdigen) Renderer (Contract
 * `reportIpc.ts`). Liefert eine bereinigte Kopie (nur bekannte Felder). Fehler → `VALIDATION_FAILED`
 * mit `params.reason`, `params.path` (z. B. `pages[0].items[3].commands[1].x1`) und englischem `detail`.
 */

/** Grenzen für Zahlenwerte, damit die PDF-Syntax endlich bleibt (±10 km in 1/100 mm). */
export const ExportValueLimits = {
  maxCoordinate: 1_000_000_000,
  /** Größte Blattkante in 1/100 mm (PDF erlaubt höchstens 200 Zoll = 5080 mm). */
  maxSheetSize: 508_000,
  maxTextLength: 10_000,
  maxIdLength: 200,
  maxBookmarks: PdfBookmarkLimits.maxTotal,
  maxBookmarkTitleLength: 500,
} as const;

class ValidationError extends Error {
  constructor(
    readonly reason: string,
    readonly path: string,
    message: string,
  ) {
    super(message);
  }
}

function fail(reason: string, path: string, message: string): never {
  throw new ValidationError(reason, path, `${path}: ${message}`);
}

function toError(e: unknown): EcadError {
  if (e instanceof ValidationError) {
    return ecadError('VALIDATION_FAILED', { reason: e.reason, path: e.path }, e.message);
  }
  throw e;
}

function obj(v: unknown, path: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v))
    fail('notObject', path, 'object expected');
  return v as Record<string, unknown>;
}

function arr(v: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(v)) fail('notArray', path, 'array expected');
  return v;
}

function str(v: unknown, path: string, maxLength: number): string {
  if (typeof v !== 'string') fail('notString', path, 'string expected');
  if (v.length > maxLength) fail('tooLong', path, `string longer than ${maxLength}`);
  return v;
}

function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') fail('notBoolean', path, 'boolean expected');
  return v;
}

function int(
  v: unknown,
  path: string,
  min: number = -ExportValueLimits.maxCoordinate,
  max: number = ExportValueLimits.maxCoordinate,
): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v))
    fail('notInteger', path, 'integer expected');
  if (v < min || v > max) fail('outOfRange', path, `value ${v} outside [${min}, ${max}]`);
  return v + 0;
}

function finite(v: unknown, path: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v))
    fail('notNumber', path, 'finite number expected');
  if (Math.abs(v) > ExportValueLimits.maxCoordinate) fail('outOfRange', path, 'value too large');
  return v + 0;
}

function oneOf<T extends string>(v: unknown, values: readonly T[], path: string): T {
  if (typeof v !== 'string' || !(values as readonly string[]).includes(v)) {
    fail('invalidValue', path, `one of ${values.join(', ')} expected`);
  }
  return v as T;
}

const ColorRe = /^#[0-9a-f]{6}$/;

function color(v: unknown, path: string): string {
  if (typeof v !== 'string' || !ColorRe.test(v))
    fail('invalidColor', path, 'color #rrggbb expected');
  return v;
}

function colorOrNull(v: unknown, path: string): string | null {
  return v === null ? null : color(v, path);
}

function stroke(v: unknown, path: string): ResolvedStroke {
  const o = obj(v, path);
  return {
    color: color(o['color'], `${path}.color`),
    width: int(o['width'], `${path}.width`, 0),
    lineType: oneOf(o['lineType'], LineTypes, `${path}.lineType`),
  };
}

function strokeOrNull(v: unknown, path: string): ResolvedStroke | null {
  return v === null ? null : stroke(v, path);
}

const ImageHash = new RegExp(ImageLimits.hashPattern);

function command(v: unknown, path: string): DrawCommand {
  const o = obj(v, path);
  const op = o['op'];
  const p = (k: string): string => `${path}.${k}`;
  switch (op) {
    case 'line':
      return {
        op,
        x1: int(o['x1'], p('x1')),
        y1: int(o['y1'], p('y1')),
        x2: int(o['x2'], p('x2')),
        y2: int(o['y2'], p('y2')),
        stroke: stroke(o['stroke'], p('stroke')),
      };
    case 'polyline': {
      const raw = arr(o['points'], p('points'));
      if (raw.length < 4 || raw.length % 2 !== 0) {
        fail(
          'invalidPoints',
          p('points'),
          'even number of coordinates (at least 2 points) expected',
        );
      }
      const points = raw.map((n, i) => int(n, `${p('points')}[${i}]`));
      return {
        op,
        points,
        closed: bool(o['closed'], p('closed')),
        stroke: strokeOrNull(o['stroke'], p('stroke')),
        fill: colorOrNull(o['fill'], p('fill')),
      };
    }
    case 'rect':
      return {
        op,
        x: int(o['x'], p('x')),
        y: int(o['y'], p('y')),
        width: int(o['width'], p('width')),
        height: int(o['height'], p('height')),
        stroke: strokeOrNull(o['stroke'], p('stroke')),
        fill: colorOrNull(o['fill'], p('fill')),
      };
    case 'image': {
      const ref = obj(o['image'], p('image'));
      const hash = str(ref['hash'], p('image.hash'), 64);
      if (!ImageHash.test(hash)) fail('invalidValue', p('image.hash'), 'sha-256 expected');
      const pixels = (k: string): number =>
        int(ref[k], p(`image.${k}`), 1, ImageLimits.maxEdgePixels);
      return {
        op,
        x: int(o['x'], p('x')),
        y: int(o['y'], p('y')),
        width: int(o['width'], p('width'), 1),
        height: int(o['height'], p('height'), 1),
        quarterTurns: int(o['quarterTurns'], p('quarterTurns'), 0, 3) as 0 | 1 | 2 | 3,
        mirrored: bool(o['mirrored'], p('mirrored')),
        image: {
          hash,
          format: oneOf(ref['format'], ImageFormats, p('image.format')),
          pixelWidth: pixels('pixelWidth'),
          pixelHeight: pixels('pixelHeight'),
        },
      };
    }
    case 'circle':
      return {
        op,
        cx: int(o['cx'], p('cx')),
        cy: int(o['cy'], p('cy')),
        r: int(o['r'], p('r'), 0),
        stroke: strokeOrNull(o['stroke'], p('stroke')),
        fill: colorOrNull(o['fill'], p('fill')),
      };
    case 'arc':
      return {
        op,
        cx: int(o['cx'], p('cx')),
        cy: int(o['cy'], p('cy')),
        r: int(o['r'], p('r'), 0),
        startAngle: int(o['startAngle'], p('startAngle')),
        sweepAngle: int(o['sweepAngle'], p('sweepAngle'), -360_000, 360_000),
        stroke: stroke(o['stroke'], p('stroke')),
      };
    case 'text': {
      const scaleX = finite(o['scaleX'], p('scaleX'));
      if (!(scaleX > 0 && scaleX <= 1)) fail('outOfRange', p('scaleX'), 'scaleX must be in (0, 1]');
      return {
        op,
        x: int(o['x'], p('x')),
        y: int(o['y'], p('y')),
        text: str(o['text'], p('text'), ExportValueLimits.maxTextLength),
        height: int(o['height'], p('height'), 1),
        rotation: int(o['rotation'], p('rotation')),
        hAlign: oneOf(o['hAlign'], TextHAligns, p('hAlign')),
        vAlign: oneOf(o['vAlign'], TextVAligns, p('vAlign')),
        font: oneOf(o['font'], FontKeys, p('font')),
        color: color(o['color'], p('color')),
        scaleX,
      };
    }
    default:
      return fail(
        'unknownOp',
        p('op'),
        `unknown draw operation ${typeof op === 'string' ? op : typeof op}`,
      );
  }
}

function source(v: unknown, path: string): DisplayItemSource {
  const o = obj(v, path);
  const type = o['type'];
  switch (type) {
    case 'object':
      return {
        type,
        objectId: str(o['objectId'], `${path}.objectId`, ExportValueLimits.maxIdLength),
      };
    case 'frame':
    case 'sheet':
    case 'report':
      return { type };
    default:
      return fail('invalidValue', `${path}.type`, 'unknown item source');
  }
}

interface Counter {
  total: number;
}

/** Sprünge (M15): nur Ziele innerhalb der Datei, also Seiten-ID und Punkt. */
function links(v: unknown, path: string, total: Counter): PageLink[] {
  const raw = arr(v, path);
  total.total += raw.length;
  if (raw.length > PdfLinkLimits.maxLinksPerPage || total.total > PdfLinkLimits.maxLinksTotal) {
    fail('tooManyLinks', path, 'too many links');
  }
  return raw.map((entry, i) => {
    const here = `${path}[${i}]`;
    const o = obj(entry, here);
    const b = obj(o['box'], `${here}.box`);
    const t = obj(o['target'], `${here}.target`);
    const minX = int(b['minX'], `${here}.box.minX`);
    const minY = int(b['minY'], `${here}.box.minY`);
    const point = t['point'] === null ? null : obj(t['point'], `${here}.target.point`);
    return {
      box: {
        minX,
        minY,
        maxX: int(b['maxX'], `${here}.box.maxX`, minX),
        maxY: int(b['maxY'], `${here}.box.maxY`, minY),
      },
      target: {
        pageId: str(t['pageId'], `${here}.target.pageId`, ExportValueLimits.maxIdLength),
        point: point && {
          x: int(point['x'], `${here}.target.point.x`),
          y: int(point['y'], `${here}.target.point.y`),
        },
      },
    };
  });
}

function item(v: unknown, path: string, perPage: Counter, total: Counter): DisplayItem {
  const o = obj(v, path);
  const b = obj(o['bounds'], `${path}.bounds`);
  const layerId = o['layerId'];
  const commandsRaw = arr(o['commands'], `${path}.commands`);
  perPage.total += commandsRaw.length;
  total.total += commandsRaw.length;
  if (perPage.total > PdfLimits.maxCommandsPerPage) {
    fail('tooManyCommands', path, `more than ${PdfLimits.maxCommandsPerPage} commands on one page`);
  }
  if (total.total > ReportExportLimits.maxCommandsTotal) {
    fail(
      'tooManyCommands',
      path,
      `more than ${ReportExportLimits.maxCommandsTotal} commands in total`,
    );
  }
  const result: DisplayItem = {
    source: source(o['source'], `${path}.source`),
    layerId:
      layerId === null ? null : str(layerId, `${path}.layerId`, ExportValueLimits.maxIdLength),
    bounds: {
      minX: finite(b['minX'], `${path}.bounds.minX`),
      minY: finite(b['minY'], `${path}.bounds.minY`),
      maxX: finite(b['maxX'], `${path}.bounds.maxX`),
      maxY: finite(b['maxY'], `${path}.bounds.maxY`),
    },
    commands: commandsRaw.map((c, i) => command(c, `${path}.commands[${i}]`)),
  };
  if (o['role'] !== undefined) {
    return { ...result, role: oneOf(o['role'], DisplayItemRoles, `${path}.role`) };
  }
  return result;
}

function page(v: unknown, path: string, total: Counter, linkTotal: Counter): PageDisplayList {
  const o = obj(v, path);
  const perPage: Counter = { total: 0 };
  const items = arr(o['items'], `${path}.items`);
  const result: PageDisplayList = {
    pageId: str(o['pageId'], `${path}.pageId`, ExportValueLimits.maxIdLength),
    sheetWidth: int(o['sheetWidth'], `${path}.sheetWidth`, 1, ExportValueLimits.maxSheetSize),
    sheetHeight: int(o['sheetHeight'], `${path}.sheetHeight`, 1, ExportValueLimits.maxSheetSize),
    items: items.map((it, i) => item(it, `${path}.items[${i}]`, perPage, total)),
  };
  if (o['links'] === undefined) return result;
  return { ...result, links: links(o['links'], `${path}.links`, linkTotal) };
}

function pagesOf(v: unknown, path: string): PageDisplayList[] {
  const raw = arr(v, path);
  if (raw.length === 0) fail('noPages', path, 'at least one page expected');
  if (raw.length > PdfLimits.maxPages)
    fail('tooManyPages', path, `more than ${PdfLimits.maxPages} pages`);
  const total: Counter = { total: 0 };
  const linkTotal: Counter = { total: 0 };
  return raw.map((p, i) => page(p, `${path}[${i}]`, total, linkTotal));
}

/**
 * Lesezeichenbaum (`PdfBookmarkLimits`): Tiefe und Gesamtzahl werden vor dem Absteigen geprüft. Damit endet
 * die Rekursion auch bei zyklischen oder vielfach geteilten Teilbäumen.
 */
function bookmarksOf(v: unknown, path: string, pageCount: number): PdfBookmark[] {
  let total = 0;
  const level = (value: unknown, at: string, depth: number): PdfBookmark[] => {
    const raw = arr(value, at);
    total += raw.length;
    if (total > ExportValueLimits.maxBookmarks) fail('tooManyBookmarks', at, 'too many bookmarks');
    return raw.map((b, i) => {
      const here = `${at}[${i}]`;
      const o = obj(b, here);
      const entry: PdfBookmark = {
        title: str(o['title'], `${here}.title`, ExportValueLimits.maxBookmarkTitleLength),
        pageIndex: int(o['pageIndex'], `${here}.pageIndex`, 0, pageCount - 1),
      };
      if (o['children'] === undefined) return entry;
      const children = arr(o['children'], `${here}.children`);
      if (children.length === 0) return entry;
      if (depth >= PdfBookmarkLimits.maxDepth) {
        fail('bookmarksTooDeep', `${here}.children`, 'bookmark tree too deep');
      }
      return { ...entry, children: level(children, `${here}.children`, depth + 1) };
    });
  };
  return level(v, path, 1);
}

const SuggestedNameRe = new RegExp(ReportExportLimits.suggestedNamePattern);

/** Dateinamenvorschlag: muss String sein; passt er nicht zum Muster, wird `report` verwendet. */
function suggestedNameOf(v: unknown, path: string): string {
  const s = str(v, path, 10_000);
  return SuggestedNameRe.test(s) ? s : 'report';
}

/**
 * Prüft Display-Listen für `writePdf` (gleiche Regeln wie im IPC-Validator). Intern genutzt, damit auch
 * direkt aufgerufenes `writePdf` nie ungültige Zahlen in die PDF-Syntax schreibt.
 */
export function validatePages(pages: unknown): EcadResult<PageDisplayList[]> {
  try {
    return ok(pagesOf(pages, 'pages'));
  } catch (e) {
    return err(toError(e));
  }
}

/**
 * Seiten eines `export:append` (Contract `ValidateDisplayPages`): gleiche Regeln wie `report:export-pdf`,
 * dazu höchstens `maxPagesPerAppend` Seiten und `maxCommandsPerAppend` Befehle.
 */
export const validateDisplayPages: ValidateDisplayPages = (payload: unknown) => {
  try {
    const raw = arr(payload, 'pages');
    if (raw.length === 0) fail('noPages', 'pages', 'at least one page expected');
    if (raw.length > ExportJobLimits.maxPagesPerAppend) {
      fail('tooManyPages', 'pages', `more than ${ExportJobLimits.maxPagesPerAppend} pages`);
    }
    // Befehle vorab zählen: die Kopie entsteht nur für Nutzlasten innerhalb der Grenze.
    let commands = 0;
    raw.forEach((p, i) => {
      const items = arr(obj(p, `pages[${i}]`)['items'], `pages[${i}].items`);
      items.forEach((it, k) => {
        const path = `pages[${i}].items[${k}]`;
        commands += arr(obj(it, path)['commands'], `${path}.commands`).length;
        if (commands > ExportJobLimits.maxCommandsPerAppend) {
          fail(
            'tooManyCommands',
            path,
            `more than ${ExportJobLimits.maxCommandsPerAppend} commands in one request`,
          );
        }
      });
    });
    return ok(pagesOf(raw, 'pages'));
  } catch (e) {
    return err(toError(e));
  }
};

export function validateBookmarks(
  bookmarks: unknown,
  pageCount: number,
): EcadResult<PdfBookmark[]> {
  try {
    return ok(bookmarksOf(bookmarks, 'bookmarks', pageCount));
  } catch (e) {
    return err(toError(e));
  }
}

export const validatePdfExportRequest: ValidatePdfExportRequest = (
  payload: unknown,
): EcadResult<ReportPdfExportRequest> => {
  try {
    const o = obj(payload, 'request');
    const pages = pagesOf(o['pages'], 'pages');
    return ok({
      pages,
      title: str(o['title'], 'title', ReportExportLimits.titleMaxLength),
      bookmarks: bookmarksOf(o['bookmarks'], 'bookmarks', pages.length),
      suggestedName: suggestedNameOf(o['suggestedName'], 'suggestedName'),
    });
  } catch (e) {
    return err(toError(e));
  }
};

export const validateCsvExportRequest: ValidateCsvExportRequest = (
  payload: unknown,
): EcadResult<ReportCsvExportRequest> => {
  try {
    const o = obj(payload, 'request');
    const t = obj(o['table'], 'table');
    const header = arr(t['header'], 'table.header').map((c, i) =>
      str(c, `table.header[${i}]`, Number.MAX_SAFE_INTEGER),
    );
    const rowsRaw = arr(t['rows'], 'table.rows');
    if (rowsRaw.length > CsvLimits.maxRows) {
      fail('tooManyRows', 'table.rows', `more than ${CsvLimits.maxRows} rows`);
    }
    const rows = rowsRaw.map((r, ri) =>
      arr(r, `table.rows[${ri}]`).map((c, ci) =>
        str(c, `table.rows[${ri}][${ci}]`, Number.MAX_SAFE_INTEGER),
      ),
    );
    const table: CsvTable = { header, rows };
    const problem = checkCsvTable(table);
    if (problem) return err(problem);
    const dialect: CsvDialect = oneOf(o['dialect'], CsvDialects, 'dialect');
    return ok({
      table,
      dialect,
      suggestedName: suggestedNameOf(o['suggestedName'], 'suggestedName'),
    });
  } catch (e) {
    return err(toError(e));
  }
};
