import {
  ContactCircuitRules,
  FunctionDefinitions,
  changeoverByDigits,
  formatFunctionNotation,
  parseFunctionNotation,
  validateArticleFunctions,
} from '@ecad/core';
import {
  ArticleFunctionLimits,
  FunctionKinds,
  type ArticleFunction,
  type ArticleFunctionSymbol,
  type ContactCircuit,
  type ContactKind,
  type EcadError,
  type FunctionKind,
  type FunctionNotationError,
  type Language,
} from '@ecad/core/contracts';

/**
 * Formularmodell der Funktionen eines Artikels (M14, ADR 0085, 0088). Die Tabelle ist die Quelle; die Kurzschreibweise
 * ist eine zweite Eingabe derselben Zeilen. „Nicht erfasst“ und „hat keine“ sind getrennte Zustände.
 */

export const FunctionModes = ['notRecorded', 'none', 'recorded'] as const;
export type FunctionMode = (typeof FunctionModes)[number];

export interface FunctionRow {
  /** Nur für die Oberfläche: bleibt beim Umordnen gleich, damit der Fokus mitwandert. */
  readonly id: number;
  readonly kind: FunctionKind;
  readonly contactKind: ContactKind | null;
  readonly circuit: ContactCircuit | null;
  /** Anschlüsse je Pol wie in der Kurzschreibweise: `1/2 3/4 5/6`. */
  readonly poles: string;
  readonly symbol: ArticleFunctionSymbol | undefined;
  readonly text: string;
}

export interface FunctionsForm {
  readonly mode: FunctionMode;
  /** Bleiben erhalten, wenn der Anwender auf „nicht erfasst“ oder „hat keine“ wechselt; gespeichert wird nach `mode`. */
  readonly rows: readonly FunctionRow[];
  /** Angefangene Eingabe in der Kurzschreibweise; `null` = das Feld zeigt die Tabelle. */
  readonly draft: string | null;
}

let lastId = 0;
const nextId = (): number => ++lastId;

export const EmptyFunctionsForm: FunctionsForm = { mode: 'notRecorded', rows: [], draft: null };

function toRow(f: ArticleFunction): FunctionRow {
  return {
    id: nextId(),
    kind: f.kind,
    contactKind: f.contactKind,
    circuit: f.circuit,
    poles: f.poles.map((names) => names.join('/')).join(' '),
    symbol: f.symbol,
    text: f.text ?? '',
  };
}

export function functionsToForm(functions: readonly ArticleFunction[] | undefined): FunctionsForm {
  if (functions === undefined) return EmptyFunctionsForm;
  if (functions.length === 0) return { mode: 'none', rows: [], draft: null };
  return { mode: 'recorded', rows: functions.map(toRow), draft: null };
}

/** Zeile als Funktion, wie eingegeben; gültig ist sie erst nach `validateArticleFunctions`. */
export function rowToFunction(row: FunctionRow): ArticleFunction {
  return {
    kind: row.kind,
    contactKind: row.contactKind,
    circuit: row.circuit,
    poles: row.poles
      .split(/\s+/)
      .filter((p) => p !== '')
      .map((p) => p.split('/')),
    ...(row.symbol === undefined ? {} : { symbol: row.symbol }),
    ...(row.text.trim() === '' ? {} : { text: row.text }),
  };
}

export const rowIsValid = (row: FunctionRow): boolean =>
  validateArticleFunctions([rowToFunction(row)]).ok;

export interface ChangeoverTypo {
  readonly found: string;
  readonly expected: string;
}

/**
 * Wechsler, deren Funktionsziffern der Reihenfolge gemeinsam/Öffner/Schließer widersprechen (11/14/12). Nur ein Hinweis:
 * Gespeichert wird, was da steht, gerechnet wird nach den Ziffern.
 */
export function changeoverTypos(functions: readonly ArticleFunction[]): readonly ChangeoverTypo[] {
  return functions
    .filter((f) => f.contactKind === 'CO')
    .flatMap((f) => f.poles)
    .flatMap((names) => {
      const expected = changeoverByDigits(names)?.join('/');
      const found = names.join('/');
      return expected === undefined || expected === found ? [] : [{ found, expected }];
    });
}

/** Kontaktart und Stromkreis, die eine Funktionsart üblicherweise hat. */
function usualContact(kind: FunctionKind): Pick<FunctionRow, 'contactKind' | 'circuit'> {
  const { contactKind } = FunctionDefinitions[kind];
  const { circuit } = ContactCircuitRules[kind];
  return contactKind === null || circuit === null
    ? { contactKind: null, circuit: null }
    : { contactKind, circuit };
}

export function newRow(): FunctionRow {
  const kind: FunctionKind = 'contactNO';
  return { id: nextId(), kind, ...usualContact(kind), poles: '', symbol: undefined, text: '' };
}

export const withKind = (row: FunctionRow, kind: FunctionKind): FunctionRow => ({
  ...row,
  kind,
  ...usualContact(kind),
  // Das bevorzugte Schaltzeichen gehörte zur alten Art.
  symbol: undefined,
});

export const withContactKind = (
  row: FunctionRow,
  contactKind: ContactKind | null,
): FunctionRow => ({
  ...row,
  contactKind,
  circuit: contactKind === null ? null : (row.circuit ?? 'auxiliary'),
  symbol: undefined,
});

/** Funktionsarten, die ein Artikel tragen kann; Klemmen und SPS haben eigene Modelle (ADR 0086). */
export const SelectableFunctionKinds: readonly FunctionKind[] = FunctionKinds.filter((kind) => {
  const d = FunctionDefinitions[kind];
  return d.requiresDevice && d.category !== 'plc' && d.category !== 'terminal';
});

export function moveRow(
  rows: readonly FunctionRow[],
  index: number,
  by: -1 | 1,
): readonly FunctionRow[] {
  const target = index + by;
  const row = rows[index];
  if (row === undefined || target < 0 || target >= rows.length) return rows;
  const next = rows.filter((_, i) => i !== index);
  next.splice(target, 0, row);
  return next;
}

/** Text des Felds „Kurzschreibweise“ zur Tabelle. */
export function notationOf(form: FunctionsForm, language: Language): string {
  if (form.mode === 'notRecorded') return '';
  if (form.mode === 'none') return '-';
  return form.rows.length === 0
    ? ''
    : formatFunctionNotation(form.rows.map(rowToFunction), language);
}

/** Zu lang für das Eingabefeld: Der Leser nähme den Text nicht mehr an, die Tabelle gilt weiter. */
export const notationTooLong = (text: string): boolean =>
  text.length > ArticleFunctionLimits.notationMaxLength;

const meaning = (f: ArticleFunction): string =>
  JSON.stringify([f.kind, f.contactKind, f.circuit, f.poles.length]);
const identity = (f: ArticleFunction): string => meaning(f) + JSON.stringify([f.poles, f.text]);

/**
 * Das bevorzugte Schaltzeichen steht nicht in der Kurzschreibweise. Unveränderte Funktionen behalten es, geänderte an
 * derselben Stelle auch, solange Art und Polzahl gleich sind.
 */
export function keepSymbols(
  parsed: readonly ArticleFunction[],
  before: readonly ArticleFunction[],
): readonly ArticleFunction[] {
  const open = new Set(before.keys());
  const source = new Map<number, ArticleFunction>();
  parsed.forEach((f, i) => {
    const same = [...open].find((j) => {
      const b = before[j];
      return b !== undefined && identity(b) === identity(f);
    });
    if (same === undefined) return;
    open.delete(same);
    const b = before[same];
    if (b !== undefined) source.set(i, b);
  });
  return parsed.map((f, i) => {
    const b = source.get(i) ?? (open.has(i) ? before[i] : undefined);
    return b?.symbol === undefined || meaning(b) !== meaning(f) ? f : { ...f, symbol: b.symbol };
  });
}

/** Eingabe in der Kurzschreibweise. `before` = Stand der Tabelle, als die Eingabe begann. */
export function applyNotation(before: FunctionsForm, text: string): FunctionsForm {
  const parsed = parseFunctionNotation(text);
  if (!parsed.ok) return { ...before, draft: text };
  const { functions } = parsed;
  if (functions === null) return { mode: 'notRecorded', rows: before.rows, draft: text };
  if (functions.length === 0) return { mode: 'none', rows: before.rows, draft: text };
  const rows = keepSymbols(functions, before.rows.map(rowToFunction)).map(toRow);
  return { mode: 'recorded', rows, draft: text };
}

export type FunctionsFormError =
  /** „Erfasst“ gewählt, aber keine Zeile. */
  | { readonly reason: 'empty' }
  | { readonly reason: 'notation'; readonly error: FunctionNotationError }
  | { readonly reason: 'invalid'; readonly error: EcadError };

export type FunctionsFormResult =
  | { readonly ok: true; readonly functions: readonly ArticleFunction[] | undefined }
  | { readonly ok: false; readonly error: FunctionsFormError };

/** Fehlerstelle der Kurzschreibweise, die gerade im Feld steht. */
export function notationError(
  form: FunctionsForm,
  language: Language,
): FunctionNotationError | null {
  const text = form.draft ?? notationOf(form, language);
  if (form.draft === null && (form.mode !== 'recorded' || notationTooLong(text))) return null;
  const parsed = parseFunctionNotation(text);
  return parsed.ok ? null : parsed.error;
}

/** Was gespeichert wird: genau das, was der Editor zeigt. */
export function formToFunctions(form: FunctionsForm, language: Language): FunctionsFormResult {
  const error = notationError(form, language);
  if (form.draft !== null && error !== null) {
    return { ok: false, error: { reason: 'notation', error } };
  }
  if (form.mode === 'notRecorded') return { ok: true, functions: undefined };
  if (form.mode === 'none') return { ok: true, functions: [] };
  if (form.rows.length === 0) return { ok: false, error: { reason: 'empty' } };
  const checked = validateArticleFunctions(form.rows.map(rowToFunction));
  if (checked.ok) return { ok: true, functions: checked.value };
  return {
    ok: false,
    error:
      error === null ? { reason: 'invalid', error: checked.error } : { reason: 'notation', error },
  };
}

/** Vorlage einsetzen: an die Stelle der Zeilen oder dahinter. */
export function insertFunctions(
  form: FunctionsForm,
  functions: readonly ArticleFunction[],
  how: 'replace' | 'append',
): FunctionsForm {
  const before = how === 'append' && form.mode === 'recorded' ? form.rows : [];
  return { mode: 'recorded', rows: [...before, ...functions.map(toRow)], draft: null };
}
