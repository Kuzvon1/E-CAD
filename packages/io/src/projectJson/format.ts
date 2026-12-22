/**
 * Formatierung der JSON-Dateien (Contract `WriteProjectJson`): Einzug zwei Leerzeichen, Schlüssel sortiert,
 * Objekte und Arrays ohne verschachtelten Inhalt in einer Zeile, wenn die Zeile samt Einzug, Schlüssel und
 * Komma höchstens 100 Zeichen lang ist. `undefined`-Eigenschaften zählen als nicht vorhanden.
 */

const LineWidth = 100;

export class JsonFormatError extends Error {}

/** `keys`: feste Schlüssel, die vor den sortierten übrigen stehen (nur oberste Ebene). */
export function formatJson(value: unknown, keys: readonly string[] = []): string {
  const out: string[] = [];
  write(value, out, 0, '', '', keys);
  return `${out.join('\n')}\n`;
}

function primitive(value: unknown): string | null {
  if (value === null || value === undefined) return 'null';
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) throw new JsonFormatError('non-finite number');
      return JSON.stringify(value);
    case 'object':
      return null;
    default:
      throw new JsonFormatError(`unsupported type ${typeof value}`);
  }
}

function write(
  value: unknown,
  out: string[],
  depth: number,
  prefix: string,
  comma: string,
  first: readonly string[],
): void {
  const pad = '  '.repeat(depth);
  const simple = primitive(value);
  if (simple !== null) {
    out.push(`${pad}${prefix}${simple}${comma}`);
    return;
  }
  const array = Array.isArray(value);
  let entries: (readonly [string, unknown])[];
  if (array) {
    entries = (value as unknown[]).map((v) => ['', v] as const);
  } else {
    const record = value as Record<string, unknown>;
    const present = Object.keys(record).filter((k) => record[k] !== undefined);
    if (present.includes('__proto__')) throw new JsonFormatError('key __proto__ is not allowed');
    const ordered = [
      ...first.filter((k) => present.includes(k)),
      ...present.filter((k) => !first.includes(k)).sort(),
    ];
    entries = ordered.map((k) => [`${JSON.stringify(k)}: `, record[k]] as const);
  }
  const [open, close] = array ? ['[', ']'] : ['{', '}'];
  if (entries.length === 0) {
    out.push(`${pad}${prefix}${open}${close}${comma}`);
    return;
  }
  const flat = inline(entries, pad.length + prefix.length + comma.length + 2);
  if (flat !== null) {
    const space = array ? '' : ' ';
    out.push(`${pad}${prefix}${open}${space}${flat}${space}${close}${comma}`);
    return;
  }
  out.push(`${pad}${prefix}${open}`);
  entries.forEach(([key, child], i) => {
    write(child, out, depth + 1, key, i < entries.length - 1 ? ',' : '', []);
  });
  out.push(`${pad}${close}${comma}`);
}

/** Inhalt in einer Zeile oder `null` (verschachtelt oder zu lang). `used`: übrige Zeichen der Zeile. */
function inline(entries: readonly (readonly [string, unknown])[], used: number): string | null {
  const parts: string[] = [];
  // Geschweifte Klammern haben innen je ein Leerzeichen.
  let length = used + (entries[0]?.[0] === '' ? 0 : 2);
  for (const [key, child] of entries) {
    const simple = primitive(child);
    if (simple === null) return null;
    const part = key + simple;
    length += part.length + (parts.length > 0 ? 2 : 0);
    if (length > LineWidth) return null;
    parts.push(part);
  }
  return parts.join(', ');
}
