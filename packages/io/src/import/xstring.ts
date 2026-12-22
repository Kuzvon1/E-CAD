/**
 * Schreibweise `_xHHHH_` in SpreadsheetML-Zeichenketten (ECMA-376, Typ `ST_Xstring`): eine UTF-16-Einheit als
 * vier Hex-Ziffern. So stehen Zeichen in der Datei, die XML nicht darstellen kann. Ein wörtlicher Text dieser
 * Form wird geschützt, indem sein führender Unterstrich selbst kodiert wird (`_x005F_`).
 */

const Escape = /_x([0-9A-Fa-f]{4})_/g;
/** Schnelltest: Nur dann kann beim Kodieren etwas zu tun sein. */
// eslint-disable-next-line no-control-regex
const NeedsWork = /_x[0-9A-Fa-f]{4}|[\u0000-\u0008\u000b-\u001f\ud800-\udfff\ufffe\uffff]/;
const Hex4 = /^[0-9A-Fa-f]{4}$/;

/** Längste Kodierung eines Zeichens (`_xHHHH_`): so viel Rohtext kann ein Zeichen belegen. */
export const XstringMaxExpansion = 7;

/** Steht an Stelle `i` ein Zeichen, das nur kodiert gespeichert werden kann? (CR: XML würde es zu LF machen.) */
function mustEncode(text: string, i: number): boolean {
  const c = text.charCodeAt(i);
  if (c < 0x20) return c !== 0x09 && c !== 0x0a;
  if (c === 0xfffe || c === 0xffff) return true;
  if (c >= 0xd800 && c <= 0xdbff) {
    const d = text.charCodeAt(i + 1);
    return !(d >= 0xdc00 && d <= 0xdfff);
  }
  if (c >= 0xdc00 && c <= 0xdfff) {
    const b = text.charCodeAt(i - 1);
    return !(b >= 0xd800 && b <= 0xdbff);
  }
  return false;
}

const code = (unit: number): string => `_x${unit.toString(16).toUpperCase().padStart(4, '0')}_`;

export function encodeXstring(text: string): string {
  if (!NeedsWork.test(text)) return text;
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (mustEncode(text, i)) {
      out += code(text.charCodeAt(i));
    } else if (
      text[i] === '_' &&
      text[i + 1] === 'x' &&
      Hex4.test(text.slice(i + 2, i + 6)) &&
      // Auch ein folgendes kodiertes Zeichen beginnt mit `_` und vervollständigt das Muster.
      (text[i + 6] === '_' || (i + 6 < text.length && mustEncode(text, i + 6)))
    ) {
      out += code(0x5f);
    } else {
      out += text.charAt(i);
    }
  }
  return out;
}

export function decodeXstring(text: string): string {
  if (!text.includes('_x')) return text;
  return text.replace(Escape, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}
