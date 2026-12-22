/**
 * Eigene Dekodierung (io hat `types: []`, kein `TextDecoder`): UTF-8 streng und Windows-1252.
 */

const CHUNK = 8192;

/** `apply` nimmt das Teilfeld direkt; eine Kopie als Array wäre bei großen Dateien spürbar langsam. */
const fromUnits = (units: Uint16Array): string =>
  String.fromCharCode.apply(null, units as unknown as number[]);

function unitsToString(units: Uint16Array, n: number): string {
  if (n <= CHUNK) return fromUnits(units.subarray(0, n));
  const parts: string[] = [];
  for (let i = 0; i < n; i += CHUNK) {
    parts.push(fromUnits(units.subarray(i, Math.min(n, i + CHUNK))));
  }
  return parts.join('');
}

/**
 * Strenge UTF-8-Dekodierung (keine überlangen Folgen, keine Ersatz-Surrogate, höchstens U+10FFFF).
 * Ungültig → `null`.
 */
export function decodeUtf8Strict(bytes: Uint8Array, start = 0, end = bytes.length): string | null {
  const units = new Uint16Array(Math.max(0, end - start));
  let n = 0;
  let i = start;
  while (i < end) {
    const b = bytes[i] ?? 0;
    if (b < 0x80) {
      units[n++] = b;
      i++;
      continue;
    }
    let need: number;
    let cp: number;
    let min: number;
    if (b >= 0xc2 && b <= 0xdf) {
      need = 1;
      cp = b & 0x1f;
      min = 0x80;
    } else if (b >= 0xe0 && b <= 0xef) {
      need = 2;
      cp = b & 0x0f;
      min = 0x800;
    } else if (b >= 0xf0 && b <= 0xf4) {
      need = 3;
      cp = b & 0x07;
      min = 0x10000;
    } else {
      return null;
    }
    for (let k = 1; k <= need; k++) {
      const c = bytes[i + k];
      if (c === undefined || i + k >= end || (c & 0xc0) !== 0x80) return null;
      cp = (cp << 6) | (c & 0x3f);
    }
    if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null;
    if (cp >= 0x10000) {
      const v = cp - 0x10000;
      units[n++] = 0xd800 + (v >> 10);
      units[n++] = 0xdc00 + (v & 0x3ff);
    } else {
      units[n++] = cp;
    }
    i += need + 1;
  }
  return unitsToString(units, n);
}

/** Windows-1252 (0x80–0x9F); nicht belegte Stellen behalten den C1-Codepunkt (wie die Browser-Variante). */
const Cp1252High: readonly number[] = [
  0x20ac, 0x81, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039,
  0x0152, 0x8d, 0x017d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc,
  0x2122, 0x0161, 0x203a, 0x0153, 0x9d, 0x017e, 0x0178,
];

export function decodeWindows1252(bytes: Uint8Array, start = 0, end = bytes.length): string {
  const units = new Uint16Array(Math.max(0, end - start));
  let n = 0;
  for (let i = start; i < end; i++) {
    const b = bytes[i] ?? 0;
    units[n++] = b >= 0x80 && b <= 0x9f ? (Cp1252High[b - 0x80] ?? b) : b;
  }
  return unitsToString(units, n);
}
