/**
 * Textkodierung der DXF-Werte. Geschrieben wird Windows-1252; alles andere, Steuerzeichen und die Zeichen,
 * die ein Leser als Steuerfolge verstehen könnte, als `\U+XXXX`.
 */

/** Unicode → Windows-1252-Byte für die Stellen 0x80–0x9F. */
const Cp1252: ReadonlyMap<number, number> = new Map([
  [0x20ac, 0x80],
  [0x201a, 0x82],
  [0x0192, 0x83],
  [0x201e, 0x84],
  [0x2026, 0x85],
  [0x2020, 0x86],
  [0x2021, 0x87],
  [0x02c6, 0x88],
  [0x2030, 0x89],
  [0x0160, 0x8a],
  [0x2039, 0x8b],
  [0x0152, 0x8c],
  [0x017d, 0x8e],
  [0x2018, 0x91],
  [0x2019, 0x92],
  [0x201c, 0x93],
  [0x201d, 0x94],
  [0x2022, 0x95],
  [0x2013, 0x96],
  [0x2014, 0x97],
  [0x02dc, 0x98],
  [0x2122, 0x99],
  [0x0161, 0x9a],
  [0x203a, 0x9b],
  [0x0153, 0x9c],
  [0x017e, 0x9e],
  [0x0178, 0x9f],
]);

/** Windows-1252-Byte oder `-1`, wenn das Zeichen als `\U+XXXX` geschrieben werden muss. */
export function cp1252Byte(unit: number): number {
  if (unit >= 0x20 && unit < 0x7f) return unit;
  if (unit >= 0xa0 && unit <= 0xff) return unit;
  return Cp1252.get(unit) ?? -1;
}

const escapeUnit = (unit: number): string =>
  `\\U+${unit.toString(16).toUpperCase().padStart(4, '0')}`;

/**
 * Wert für eine Textgruppe: Ergebnis enthält nur Zeichen, die `cp1252Byte` kennt. Maskiert werden auch
 * `^` (Caret-Schreibweise), `%` neben `%` (Sonderzeichen `%%x`) und `\` vor `U+`.
 */
export function escapeDxfText(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    const special =
      unit === 0x5e ||
      (unit === 0x25 && (text[i - 1] === '%' || text[i + 1] === '%')) ||
      (unit === 0x5c && text.startsWith('U+', i + 1));
    out += special || cp1252Byte(unit) < 0 ? escapeUnit(unit) : text.charAt(i);
  }
  return out;
}
