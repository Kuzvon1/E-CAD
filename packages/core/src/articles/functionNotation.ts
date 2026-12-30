import {
  ArticleFunctionLimits,
  type ArticleFunction,
  type FormatFunctionNotation,
  type ParseFunctionNotation,
} from '../contracts/articleFunctions';

/**
 * Kurzschreibweise der Funktionen (Contracts `ParseFunctionNotation`/`FormatFunctionNotation`, ADR 0088).
 *
 * // M14: T3 – Platzhalter. Der Schreiber benutzt nur die allgemeine Form `@Funktionsart(Kontaktart,Stromkreis)`, die
 * jede gültige Liste verlustfrei darstellt (gebraucht vom Revisionsvergleich). Der Leser kennt nur „keine Angabe“ und
 * „ausdrücklich keine“; alles andere lehnt er ab, statt es stillschweigend zu verwerfen.
 */

function formatFunction(f: ArticleFunction): string {
  const contact =
    f.contactKind === null || f.circuit === null ? '' : `(${f.contactKind},${f.circuit})`;
  const poles = f.poles.map((names) => names.join('/')).join(' ');
  return `@${f.kind}${contact} ${poles}${f.text === undefined ? '' : ` "${f.text}"`}`;
}

export const formatFunctionNotation: FormatFunctionNotation = (functions, _language) =>
  functions.length === 0 ? '-' : functions.map(formatFunction).join('; ');

export const parseFunctionNotation: ParseFunctionNotation = (text) => {
  const cell = text.slice(0, ArticleFunctionLimits.notationMaxLength + 1).trim();
  if (cell === '') return { ok: true, functions: null };
  if (cell === '-') return { ok: true, functions: [] };
  const position = text.length - text.trimStart().length + 1;
  return {
    ok: false,
    error: { reason: 'unknownKeyword', position, found: cell.slice(0, 40) },
  };
};
