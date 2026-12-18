/**
 * Kanonische Serialisierung und Gleichheit für reine JSON-Daten (Objekte, Arrays, Zahlen, Strings,
 * Booleans, `null`). Schlüssel werden sortiert; `undefined`-Eigenschaften zählen als nicht vorhanden;
 * `-0` wird zu `0`. Nicht endliche Zahlen sind ein Programmierfehler (Exception).
 */
export function canonicalJson(value: unknown): string {
  return stringify(value);
}

function stringify(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) throw new Error('canonicalJson: non-finite number');
      return JSON.stringify(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'object': {
      if (Array.isArray(value)) {
        return `[${(value as unknown[]).map((v) => stringify(v === undefined ? null : v)).join(',')}]`;
      }
      const rec = value as Record<string, unknown>;
      const keys = Object.keys(rec)
        .filter((k) => rec[k] !== undefined)
        .sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${stringify(rec[k])}`).join(',')}}`;
    }
    default:
      throw new Error(`canonicalJson: unsupported type ${typeof value}`);
  }
}

/** Gleichheit im Sinne von `canonicalJson(a) === canonicalJson(b)`, aber ohne Zwischenstring. */
export function canonicalEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (typeof a === 'number' && typeof b === 'number') return a === b || (a === 0 && b === 0);
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const aArr = Array.isArray(a);
  if (aArr !== Array.isArray(b)) return false;
  if (aArr) {
    const x = a as unknown[];
    const y = b as unknown[];
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!canonicalEquals(x[i], y[i])) return false;
    return true;
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const xk = Object.keys(x).filter((k) => x[k] !== undefined);
  const yk = Object.keys(y).filter((k) => y[k] !== undefined);
  if (xk.length !== yk.length) return false;
  for (const k of xk) {
    if (!Object.prototype.hasOwnProperty.call(y, k)) return false;
    if (!canonicalEquals(x[k], y[k])) return false;
  }
  return true;
}
