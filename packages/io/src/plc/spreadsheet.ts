/**
 * Schreibform der PLC-CSV gegen das Umdeuten durch Tabellenkalkulationen (ADR 0042, Review M7 W2).
 * Ein `'` davor bleibt beim Öffnen und Speichern einer CSV wörtlich erhalten und hält die Zelle als Text;
 * SPS-Texte selbst beginnen nie mit `'`, der Leser kann es deshalb immer entfernen.
 */

/** Ganze Zahl ohne führende Null und mit höchstens 15 Stellen: bleibt als Zahl zeichengleich. */
const PlainInteger = /^(0|[1-9]\d{0,14})$/;
/** Zahlenartige Liste mit `, `, z. B. `9, 10` oder `1+, 1-`: kein Dezimal- oder Tausenderkomma. */
const SpacedList = /^[\d.+-]+(, [\d.+-]+)+$/;
const FormulaStart = /^[=+\-@\t\r]/;
const Booleans = /^(true|false|wahr|falsch)$/i;
/** Monatsnamen (de, en) und Währungskürzel: Mit einer Zahl wird daraus ein Datum oder Betrag. */
const DateOrAmountWords = new Set(
  (
    'jan januar january jän jänner feb februar february mär märz mrz mar march apr april may mai ' +
    'jun juni june jul juli july aug august sep sept september okt oct oktober october nov november ' +
    'dez dec dezember december eur usd chf gbp dm'
  ).split(' '),
);
/** Uhrzeit mit Zusatz, z. B. `5 A` (ampere) → `5:00 AM`. `A0.7` und `1A` sind nicht gemeint. */
const ClockSuffix = /\d(\s+[ap]|\s*[ap]\.?m\.?)$/i;

/** Ob eine Tabellenkalkulation den Zellinhalt als Zahl, Datum, Uhrzeit, Wahrheitswert oder Formel liest. */
function mayBeReinterpreted(cell: string): boolean {
  if (FormulaStart.test(cell) || Booleans.test(cell)) return true;
  if (PlainInteger.test(cell) || SpacedList.test(cell) || !/\d/.test(cell)) return false;
  if (ClockSuffix.test(cell)) return true;
  // Das `e` der Exponentialschreibweise (`1e5`) zählt nicht als Wort.
  const words = cell.replace(/(\d)e[+-]?(?=\d)/gi, '$1').match(/\p{L}+/gu) ?? [];
  // Nur Ziffern und Satzzeichen (`01`, `1.2`, `1-`, `(1)`) oder nur Datums-/Betragswörter.
  return words.every((word) => DateOrAmountWords.has(word.toLowerCase()));
}

export const protectCell = (cell: string): string => (mayBeReinterpreted(cell) ? `'${cell}` : cell);

export const unprotectCell = (cell: string): string =>
  cell.startsWith("'") ? cell.slice(1) : cell;
