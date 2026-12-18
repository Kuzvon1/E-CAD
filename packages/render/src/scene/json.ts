/**
 * Stabile JSON-Darstellung für Golden-Dateien: 2 Leerzeichen, Objekte aufgeklappt, Zahlenfelder
 * (Koordinatenlisten) füllen Zeilen bis 100 Spalten. Das entspricht dem Prettier-Format des
 * Repositories, damit `format:check` Golden-Dateien nicht beanstandet; die Ausgabe hängt nicht von
 * Prettier ab.
 */
const PrintWidth = 100;

function isNumberArray(v: unknown): v is number[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'number');
}

function write(value: unknown, indent: number, prefixLength: number, trailing: number): string {
  const pad = ' '.repeat(indent);
  if (isNumberArray(value)) {
    if (value.length === 0) return '[]';
    const one = `[${value.join(', ')}]`;
    if (prefixLength + one.length + trailing <= PrintWidth) return one;
    const inner = ' '.repeat(indent + 2);
    const lines: string[] = [];
    let cur = inner;
    value.forEach((n, i) => {
      const token = `${String(n)}${i < value.length - 1 ? ',' : ''}`;
      if (cur === inner) cur += token;
      else if (cur.length + 1 + token.length <= PrintWidth) cur += ` ${token}`;
      else {
        lines.push(cur);
        cur = inner + token;
      }
    });
    lines.push(cur);
    return `[\n${lines.join('\n')}\n${pad}]`;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const inner = ' '.repeat(indent + 2);
    const parts = value.map(
      (v, i) => inner + write(v, indent + 2, indent + 2, i < value.length - 1 ? 1 : 0),
    );
    return `[\n${parts.join(',\n')}\n${pad}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return '{}';
    const inner = ' '.repeat(indent + 2);
    const parts = entries.map(([k, v], i) => {
      const key = `${JSON.stringify(k)}: `;
      return (
        inner + key + write(v, indent + 2, indent + 2 + key.length, i < entries.length - 1 ? 1 : 0)
      );
    });
    return `{\n${parts.join(',\n')}\n${pad}}`;
  }
  return JSON.stringify(value);
}

export function stableJson(value: unknown): string {
  return `${write(value, 0, 0, 0)}\n`;
}
