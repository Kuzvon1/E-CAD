import { LineTypes, PageObjectLimits } from '../contracts/document';
import { CoordLimits, Units } from '../contracts/geometry';
import type { EcadError, EcadResult } from '../contracts/errors';
import { ecadError, err, ok } from '../result';

/**
 * Gemeinsame Prüfprimitive der Entitätsvalidatoren (document, Geräte, Symbole). Prüffunktionen werfen
 * `ValidationFailure`; die öffentlichen Funktionen fangen sie und liefern `EcadResult`.
 */

export const IdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const ColorPattern = /^#[0-9a-f]{6}$/;

/** Interner Abbruch: Prüffunktionen werfen, die öffentlichen Funktionen fangen. */
export class ValidationFailure extends Error {
  readonly reason: string;
  readonly field: string;
  constructor(reason: string, field: string) {
    super(`${reason} at ${field}`);
    this.reason = reason;
    this.field = field;
  }
}

export function fail(reason: string, field: string): never {
  throw new ValidationFailure(reason, field);
}

/** Wandelt eine Prüffunktion in ein Ergebnis um. */
export function validationResult(check: () => void): EcadResult<void> {
  try {
    check();
    return ok(undefined);
  } catch (e) {
    if (e instanceof ValidationFailure) {
      return err(invalidChange(e.reason, e.field));
    }
    throw e;
  }
}

export function invalidChange(
  reason: string,
  field?: string,
  extra?: Readonly<Record<string, string | number | boolean>>,
): EcadError {
  return ecadError(
    'INVALID_DOCUMENT_CHANGE',
    { reason, ...(field === undefined ? {} : { field }), ...extra },
    `invalid document change: ${reason}${field === undefined ? '' : ` (${field})`}`,
  );
}

// --- Primitive -----------------------------------------------------------------------------------

export type Rec = Readonly<Record<string, unknown>>;

export function isRec(v: unknown): v is Rec {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function asRec(v: unknown, field: string): Rec {
  if (!isRec(v)) fail('notObject', field);
  return v;
}

/**
 * Ladetoleranz (ADR 0023): Während `withStrippedUnknownFields` läuft, entfernt `checkKeys` unbekannte
 * Felder aus dem (vom Aufrufer kopierten) Objekt und merkt sich ihre Pfade, statt abzulehnen.
 */
let stripSink: string[] | null = null;

export function withStrippedUnknownFields<T>(sink: string[], check: () => T): T {
  const previous = stripSink;
  stripSink = sink;
  try {
    return check();
  } finally {
    stripSink = previous;
  }
}

export function checkKeys(rec: Rec, keys: readonly string[], field: string): void {
  for (const k of Object.keys(rec)) {
    if (!keys.includes(k) && rec[k] !== undefined) {
      if (stripSink === null) fail('unknownField', `${field}.${k}`);
      stripSink.push(`${field}.${k}`);
      delete (rec as Record<string, unknown>)[k];
    }
  }
  for (const k of keys) {
    if (!(k in rec) || rec[k] === undefined) fail('missingField', `${field}.${k}`);
  }
}

export function str(v: unknown, field: string, max: number, min = 0): string {
  if (typeof v !== 'string') fail('notString', field);
  if (v.length > max) fail('tooLong', field);
  if (v.length < min) fail('tooShort', field);
  return v;
}

export function bool(v: unknown, field: string): boolean {
  if (typeof v !== 'boolean') fail('notBoolean', field);
  return v;
}

export function int(v: unknown, field: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) fail('notInteger', field);
  if (v < min || v > max) fail('outOfRange', field);
  return v;
}

export function oneOf<T extends string>(v: unknown, allowed: readonly T[], field: string): T {
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v))
    fail('invalidEnum', field);
  return v as T;
}

export function id(v: unknown, field: string): string {
  if (typeof v !== 'string' || !IdPattern.test(v)) fail('invalidId', field);
  return v;
}

export function idOrNull(v: unknown, field: string): string | null {
  return v === null ? null : id(v, field);
}

export function color(v: unknown, field: string): string {
  if (typeof v !== 'string' || !ColorPattern.test(v)) fail('invalidColor', field);
  return v;
}

export function colorOrNull(v: unknown, field: string): string | null {
  return v === null ? null : color(v, field);
}

export function coord(v: unknown, field: string): number {
  return int(v, field, CoordLimits.min, CoordLimits.max);
}

export const maxSpan = CoordLimits.max - CoordLimits.min;

export function length(v: unknown, field: string): number {
  return int(v, field, 1, maxSpan);
}

export function point(v: unknown, field: string): void {
  const r = asRec(v, field);
  checkKeys(r, ['x', 'y'], field);
  coord(r['x'], `${field}.x`);
  coord(r['y'], `${field}.y`);
}

export function lineWidth(v: unknown, field: string): number {
  return int(v, field, 1, PageObjectLimits.maxLineWidth);
}

export function stroke(v: unknown, field: string): void {
  const r = asRec(v, field);
  checkKeys(r, ['color', 'width', 'lineType'], field);
  colorOrNull(r['color'], `${field}.color`);
  if (r['width'] !== null) lineWidth(r['width'], `${field}.width`);
  if (r['lineType'] !== null) oneOf(r['lineType'], LineTypes, `${field}.lineType`);
}

export function angle(v: unknown, field: string): number {
  return int(v, field, 0, Units.fullCircle - 1);
}
