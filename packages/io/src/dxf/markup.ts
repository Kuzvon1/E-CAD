/** Steuerfolgen in Textwerten: `\U+XXXX`, `%%x`, Caret-Schreibweise und die Formatcodes von MTEXT. */

/** Längster Text eines Elements; der Rest wird abgeschnitten. */
export const MaxTextLength = 10_000;

const Special: Readonly<Record<string, string>> = { d: '°', p: '±', c: 'Ø', '%': '%' };

export function plainText(raw: string, mtext: boolean): string {
  let out = '';
  let i = 0;
  const n = raw.length;
  // `indexOf` je Code nur einmal hinter der Fundstelle suchen: sonst quadratisch bei vielen offenen Codes.
  let nextSemicolon = -1;
  const semicolon = (from: number): number => {
    if (nextSemicolon !== n && nextSemicolon < from) {
      const at = raw.indexOf(';', from);
      nextSemicolon = at < 0 ? n : at;
    }
    return nextSemicolon;
  };
  while (i < n && out.length < MaxTextLength) {
    const ch = raw.charAt(i);
    const next = raw.charAt(i + 1);
    if (ch === '\\' && next === 'U' && raw.charAt(i + 2) === '+') {
      const hex = raw.slice(i + 3, i + 7);
      if (/^[0-9A-Fa-f]{4}$/.test(hex)) {
        out += String.fromCharCode(parseInt(hex, 16));
        i += 7;
        continue;
      }
    }
    if (ch === '%' && next === '%') {
      const code = raw.charAt(i + 2).toLowerCase();
      const digits = /^\d{3}/.exec(raw.slice(i + 2, i + 5));
      if (digits) {
        out += String.fromCharCode(Number(digits[0]));
        i += 5;
        continue;
      }
      if (code === 'u' || code === 'o' || code === 'k') {
        i += 3;
        continue;
      }
      const special = Special[code];
      if (special !== undefined) {
        out += special;
        i += 3;
        continue;
      }
    }
    if (ch === '^' && next !== '') {
      if (next === 'J') out += '\n';
      else if (next === 'I') out += ' ';
      else if (next === ' ') out += '^';
      i += 2;
      continue;
    }
    if (mtext && ch === '\\') {
      if (next === 'P' || next === 'X' || next === 'N') out += '\n';
      else if (next === '~') out += '\u00a0';
      else if (next === '\\' || next === '{' || next === '}') out += next;
      else if ('LlOoKk'.includes(next)) {
        // Unter-, Über- und Durchstreichen entfallen.
      } else if (next === 'S') {
        const end = semicolon(i + 2);
        out += raw.slice(i + 2, Math.min(end, i + 202)).replace(/[\^#]/, '/');
        i = end + 1;
        continue;
      } else if ('fFHWCcTQAp'.includes(next)) {
        i = semicolon(i + 2) + 1;
        continue;
      } else {
        out += next;
      }
      i += 2;
      continue;
    }
    if (mtext && (ch === '{' || ch === '}')) {
      i++;
      continue;
    }
    out += ch;
    i++;
  }
  return out.slice(0, MaxTextLength);
}
