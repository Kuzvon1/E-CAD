import { LineTypes, TextHAligns, TextVAligns } from '../contracts/document';
import {
  DxfImportLimits,
  DxfWarningCodes,
  type DxfDrawing,
  type ValidateDxfDrawing,
} from '../contracts/dxf';
import {
  ValidationFailure,
  asRec,
  bool,
  checkKeys,
  color,
  colorOrNull,
  fail,
  int,
  oneOf,
  type Rec,
} from '../model/primitives';
import { ecadError, err, ok } from '../result';

/** Prüfung der neutralen DXF-Zeichnung (ADR 0052): Form, Aufzählungen und `DxfImportLimits`. */

function list(v: unknown, field: string, max: number): readonly unknown[] {
  if (!Array.isArray(v)) fail('notArray', field);
  if (v.length > max) fail('tooMany', field);
  return v as readonly unknown[];
}

function text(v: unknown, field: string): void {
  if (typeof v !== 'string') fail('notString', field);
}

function num(v: unknown, field: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail('outOfRange', field);
  return v;
}

/** Koordinate, Länge oder Winkel: endlich und im Betrag höchstens `maxCoordinate`. */
function coordinate(v: unknown, field: string): number {
  const n = num(v, field);
  if (Math.abs(n) > DxfImportLimits.maxCoordinate) fail('outOfRange', field);
  return n;
}

function positive(v: unknown, field: string): void {
  if (coordinate(v, field) <= 0) fail('outOfRange', field);
}

function notNegative(v: unknown, field: string): void {
  if (coordinate(v, field) < 0) fail('outOfRange', field);
}

function lineWidthOrNull(v: unknown, field: string): void {
  if (v !== null) notNegative(v, field);
}

const StyleKeys = ['kind', 'layer', 'color', 'lineWidth', 'lineType'] as const;

function checkEntity(value: unknown, field: string, points: { left: number }): void {
  const r: Rec = asRec(value, field);
  const keys = (...own: string[]): void => {
    checkKeys(r, [...StyleKeys, ...own], field);
  };
  const coordinates = (...names: string[]): void => {
    for (const n of names) coordinate(r[n], `${field}.${n}`);
  };
  text(r['layer'], `${field}.layer`);
  colorOrNull(r['color'], `${field}.color`);
  lineWidthOrNull(r['lineWidth'], `${field}.lineWidth`);
  if (r['lineType'] !== null) oneOf(r['lineType'], LineTypes, `${field}.lineType`);
  switch (r['kind']) {
    case 'line':
      keys('x1', 'y1', 'x2', 'y2');
      coordinates('x1', 'y1', 'x2', 'y2');
      break;
    case 'polyline': {
      keys('points', 'closed', 'filled', 'outlined');
      const flat = list(r['points'], `${field}.points`, points.left);
      points.left -= flat.length;
      if (flat.length < 4 || flat.length % 2 !== 0) fail('tooFewPoints', `${field}.points`);
      for (const v of flat) coordinate(v, `${field}.points`);
      bool(r['closed'], `${field}.closed`);
      bool(r['filled'], `${field}.filled`);
      bool(r['outlined'], `${field}.outlined`);
      break;
    }
    case 'circle':
      keys('cx', 'cy', 'r', 'filled', 'outlined');
      coordinates('cx', 'cy');
      positive(r['r'], `${field}.r`);
      bool(r['filled'], `${field}.filled`);
      bool(r['outlined'], `${field}.outlined`);
      break;
    case 'arc': {
      keys('cx', 'cy', 'r', 'startAngle', 'sweep');
      coordinates('cx', 'cy', 'startAngle');
      positive(r['r'], `${field}.r`);
      const sweep = num(r['sweep'], `${field}.sweep`);
      if (sweep <= 0 || sweep >= 360) fail('outOfRange', `${field}.sweep`);
      break;
    }
    case 'text':
      keys('x', 'y', 'content', 'height', 'rotation', 'hAlign', 'vAlign');
      coordinates('x', 'y', 'rotation');
      text(r['content'], `${field}.content`);
      notNegative(r['height'], `${field}.height`);
      oneOf(r['hAlign'], TextHAligns, `${field}.hAlign`);
      oneOf(r['vAlign'], TextVAligns, `${field}.vAlign`);
      break;
    default:
      fail('invalidEnum', `${field}.kind`);
  }
}

function checkDrawing(payload: unknown): void {
  const d = asRec(payload, 'drawing');
  checkKeys(
    d,
    ['version', 'millimetersPerUnit', 'layers', 'entities', 'bounds', 'warnings'],
    'drawing',
  );
  text(d['version'], 'version');
  if (d['millimetersPerUnit'] !== null) positive(d['millimetersPerUnit'], 'millimetersPerUnit');
  list(d['layers'], 'layers', DxfImportLimits.maxLayers).forEach((value, i) => {
    const field = `layers[${String(i)}]`;
    const l = asRec(value, field);
    checkKeys(l, ['name', 'color', 'lineWidth', 'lineType', 'hidden', 'entityCount'], field);
    text(l['name'], `${field}.name`);
    color(l['color'], `${field}.color`);
    lineWidthOrNull(l['lineWidth'], `${field}.lineWidth`);
    oneOf(l['lineType'], LineTypes, `${field}.lineType`);
    bool(l['hidden'], `${field}.hidden`);
    int(l['entityCount'], `${field}.entityCount`, 0, Number.MAX_SAFE_INTEGER);
  });
  const points = { left: DxfImportLimits.maxPairs };
  list(d['entities'], 'entities', DxfImportLimits.maxEntities).forEach((e, i) => {
    checkEntity(e, `entities[${String(i)}]`, points);
  });
  if (d['bounds'] !== null) {
    const b = asRec(d['bounds'], 'bounds');
    checkKeys(b, ['minX', 'minY', 'maxX', 'maxY'], 'bounds');
    const minX = coordinate(b['minX'], 'bounds.minX');
    const minY = coordinate(b['minY'], 'bounds.minY');
    if (coordinate(b['maxX'], 'bounds.maxX') < minX) fail('outOfRange', 'bounds.maxX');
    if (coordinate(b['maxY'], 'bounds.maxY') < minY) fail('outOfRange', 'bounds.maxY');
  }
  // Höchstens eine Meldung je Code und Layer/Block; die Obergrenze entspricht der der Elemente.
  list(d['warnings'], 'warnings', DxfImportLimits.maxEntities).forEach((value, i) => {
    const field = `warnings[${String(i)}]`;
    const w = asRec(value, field);
    checkKeys(w, ['code', 'params'], field);
    oneOf(w['code'], DxfWarningCodes, `${field}.code`);
    for (const p of Object.values(asRec(w['params'], `${field}.params`))) {
      if (typeof p !== 'string') num(p, `${field}.params`);
    }
  });
}

/** Contract `ValidateDxfDrawing`: `VALIDATION_FAILED` mit `params.reason` `dxfUnreadable` und `params.field`. */
export const validateDxfDrawing: ValidateDxfDrawing = (payload) => {
  try {
    checkDrawing(payload);
    return ok(payload as DxfDrawing);
  } catch (e) {
    if (e instanceof ValidationFailure) {
      return err(
        ecadError(
          'VALIDATION_FAILED',
          { reason: 'dxfUnreadable', field: e.field },
          `invalid dxf drawing: ${e.message}`,
        ),
      );
    }
    throw e;
  }
};
