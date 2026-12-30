import {
  ArticleFunctionLimits,
  type ArticleFunction,
  type ArticleFunctionSymbol,
  type ValidateArticleFunctions,
} from '../contracts/articleFunctions';
import { ContactCircuits } from '../contracts/crossReference';
import { ContactKinds, FunctionKinds, type ContactKind } from '../contracts/device';
import { ProjectSymbolLibraryId, SymbolLimits } from '../contracts/symbol';
import { ValidationFailure, asRec, checkKeys, fail, oneOf } from '../model/primitives';
import { ecadError, err, ok } from '../result';

/**
 * Prüfung und Normalform von `ArticleData.functions` (M14, ADR 0085). Fremder Inhalt: Grenzen vor Inhalt, jede Lücke
 * in einer Liste zählt als Fehler. Normalform = Unicode NFC, damit die Kurzschreibweise (ADR 0088) jede gültige Liste
 * unverändert zurückliest; deshalb sind auch `"` und Steuerzeichen im Text nicht erlaubt.
 */

const NamePattern = new RegExp(ArticleFunctionLimits.namePattern);
const LibraryIdPattern = new RegExp(SymbolLimits.libraryIdPattern);
const SymbolKeyPattern = new RegExp(SymbolLimits.keyPattern);
// eslint-disable-next-line no-control-regex
const ForbiddenText = /["\u0000-\u001f\u007f]/;

function list(v: unknown, field: string, max: number): readonly unknown[] {
  if (!Array.isArray(v)) fail('notArray', field);
  if (v.length > max) fail('tooMany', field);
  // `Array.from` macht Lücken sichtbar (`undefined` statt übersprungen).
  return Array.from(v as readonly unknown[]);
}

/** `exact`: Eingabe muss schon in Normalform sein, sonst `notNormalized` (wie `ArticleDataMode`). */
function normalForm(v: unknown, field: string, exact: boolean): string {
  if (typeof v !== 'string') fail('notString', field);
  const n = v.normalize('NFC');
  if (exact && n !== v) fail('notNormalized', field);
  return n;
}

const namesPerPole: Readonly<Record<ContactKind, number>> = { NO: 2, NC: 2, CO: 3 };

function readSymbol(v: unknown, field: string): ArticleFunctionSymbol {
  const r = asRec(v, field);
  checkKeys(r, ['libraryId', 'key'], field);
  const { libraryId, key } = r;
  if (
    typeof libraryId !== 'string' ||
    libraryId.length > SymbolLimits.libraryIdMaxLength ||
    (libraryId !== ProjectSymbolLibraryId && !LibraryIdPattern.test(libraryId))
  ) {
    fail('invalidKey', `${field}.libraryId`);
  }
  if (
    typeof key !== 'string' ||
    key.length > SymbolLimits.keyMaxLength ||
    !SymbolKeyPattern.test(key)
  ) {
    fail('invalidKey', `${field}.key`);
  }
  return { libraryId, key };
}

function readPoles(
  v: unknown,
  field: string,
  contactKind: ContactKind | null,
  exact: boolean,
): string[][] {
  const poles = list(v, field, ArticleFunctionLimits.maxPoles);
  if (poles.length === 0) fail('tooShort', field);
  const seen = new Set<string>();
  return poles.map((pole, i) => {
    const at = `${field}[${String(i)}]`;
    const names = list(pole, at, ArticleFunctionLimits.maxNamesPerPole);
    if (contactKind === null ? names.length === 0 : names.length !== namesPerPole[contactKind]) {
      fail('wrongNameCount', at);
    }
    return names.map((raw, j) => {
      const nameAt = `${at}[${String(j)}]`;
      const name = normalForm(raw, nameAt, exact);
      if (!NamePattern.test(name)) fail('invalidName', nameAt);
      if (seen.has(name)) fail('duplicateName', nameAt);
      seen.add(name);
      return name;
    });
  });
}

function readFunction(v: unknown, field: string, exact: boolean): ArticleFunction {
  const r = asRec(v, field);
  checkKeys(
    r,
    [
      'kind',
      'contactKind',
      'circuit',
      'poles',
      ...(r['symbol'] === undefined ? [] : ['symbol']),
      ...(r['text'] === undefined ? [] : ['text']),
    ],
    field,
  );
  const kind = oneOf(r['kind'], FunctionKinds, `${field}.kind`);
  const contactKind =
    r['contactKind'] === null
      ? null
      : oneOf(r['contactKind'], ContactKinds, `${field}.contactKind`);
  const circuit =
    r['circuit'] === null ? null : oneOf(r['circuit'], ContactCircuits, `${field}.circuit`);
  if ((contactKind === null) !== (circuit === null)) fail('circuitMismatch', `${field}.circuit`);
  const poles = readPoles(r['poles'], `${field}.poles`, contactKind, exact);
  let text: string | undefined;
  if (r['text'] !== undefined) {
    text = normalForm(r['text'], `${field}.text`, exact);
    if (text.trim() === '') fail('tooShort', `${field}.text`);
    if (text.length > ArticleFunctionLimits.textMaxLength) fail('tooLong', `${field}.text`);
    if (ForbiddenText.test(text)) fail('forbiddenCharacter', `${field}.text`);
  }
  return {
    kind,
    contactKind,
    circuit,
    poles,
    ...(r['symbol'] === undefined ? {} : { symbol: readSymbol(r['symbol'], `${field}.symbol`) }),
    ...(text === undefined ? {} : { text }),
  };
}

/** Wirft `ValidationFailure`. Ergebnis ist ein neues Objekt mit fester Schlüsselreihenfolge. */
export function readArticleFunctions(
  value: unknown,
  field: string,
  mode: 'normalize' | 'exact',
): ArticleFunction[] {
  const raw = list(value, field, ArticleFunctionLimits.maxFunctions);
  let names = 0;
  return raw.map((v, i) => {
    const at = `${field}[${String(i)}]`;
    const f = readFunction(v, at, mode === 'exact');
    for (const pole of f.poles) names += pole.length;
    if (names > ArticleFunctionLimits.maxNames) fail('tooMany', `${at}.poles`);
    return f;
  });
}

export const validateArticleFunctions: ValidateArticleFunctions = (value) => {
  try {
    return ok(readArticleFunctions(value, 'functions', 'normalize'));
  } catch (e) {
    if (!(e instanceof ValidationFailure)) throw e;
    return err(
      ecadError(
        'VALIDATION_FAILED',
        { reason: e.reason, field: e.field },
        `invalid article functions: ${e.reason} (${e.field})`,
      ),
    );
  }
};
