import { asRec, fail, str, type Rec } from '../model/primitives';

/** Prüfbausteine der SPS-Austauschmodelle (M7, AR APC); nicht Teil der öffentlichen API. */

/** Genau diese Schlüssel; `optional` darf fehlen (oder `undefined` sein). */
export function record(
  v: unknown,
  field: string,
  required: readonly string[],
  optional: readonly string[] = [],
): Rec {
  const r = asRec(v, field);
  for (const k of Object.keys(r)) {
    if (!required.includes(k) && !optional.includes(k)) fail('unknownField', `${field}.${k}`);
  }
  for (const k of required) {
    if (!Object.hasOwn(r, k) || r[k] === undefined) fail('missingField', `${field}.${k}`);
  }
  return r;
}

export function list(v: unknown, field: string, max: number): readonly unknown[] {
  if (!Array.isArray(v)) fail('notArray', field);
  if (v.length > max) fail('tooMany', field);
  return v as readonly unknown[];
}

export function matching(v: unknown, field: string, pattern: RegExp, max: number): string {
  const s = str(v, field, max);
  if (!pattern.test(s)) fail('invalidText', field);
  return s;
}

export function unique(seen: Set<string>, key: string, field: string): void {
  if (seen.has(key)) fail('duplicate', field);
  seen.add(key);
}
