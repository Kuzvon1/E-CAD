/**
 * Zahlen aus Tabellenzellen. Alles ganzzahlig über Dezimalzeichenketten (keine Gleitkomma-Rundung), damit
 * Preise und Maße exakt und plattformunabhängig sind.
 */

const MaxNumberText = 40;

/**
 * `s` (ohne Vorzeichen, Punkt als Dezimalzeichen, optional Exponent) × 10^`scaleExp`, kaufmännisch gerundet
 * (halb auf) auf eine Ganzzahl. `null`, wenn `s` keine Zahl ist oder die Ganzzahl nicht sicher darstellbar ist.
 */
export function scaleDecimal(s: string, scaleExp: number): number | null {
  const m = /^(\d*)\.?(\d*)(?:[eE]([+-]?\d{1,3}))?$/.exec(s);
  if (m === null || s.length > MaxNumberText) return null;
  const intDigits = m[1] ?? '';
  const fracDigits = m[2] ?? '';
  if (intDigits === '' && fracDigits === '') return null;
  const exp = m[3] === undefined ? 0 : parseInt(m[3], 10);
  const digits = intDigits + fracDigits;
  const pointPos = intDigits.length + exp + scaleExp;
  if (pointPos > 30) return null;
  let whole: string;
  let roundDigit: string;
  if (pointPos <= 0) {
    whole = '0';
    roundDigit = pointPos === 0 ? (digits[0] ?? '0') : '0';
  } else {
    whole = digits.slice(0, pointPos).padEnd(pointPos, '0');
    roundDigit = digits[pointPos] ?? '0';
  }
  whole = whole.replace(/^0+(?=\d)/, '');
  if (whole.length > 16) return null;
  const value = Number(whole) + (roundDigit >= '5' ? 1 : 0);
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * Zahl aus Text normalisieren: Leer-/Schmalzeichen raus, Tausendertrennzeichen (das jeweils andere
 * Zeichen) raus, Dezimalzeichen → Punkt. `null` bei allem, was keine nichtnegative Dezimalzahl ist.
 */
export function normalizeDecimalText(raw: string, decimal: ',' | '.'): string | null {
  let t = raw.replace(/[\s\u00a0\u202f\u2009']/g, '');
  if (t === '') return null;
  if (decimal === ',') t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(/,/g, '');
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(t) ? t : null;
}
