import {
  ecadError,
  err,
  normalizeArticleKey,
  ok,
  validateArticleData,
  validateDatasheetUrl,
} from '@ecad/core';
import {
  ArticleImportModes,
  ArticleIpcLimits,
  ArticleLibraryLimits,
  ArticleLimits,
  ArticleSuggestLimits,
  ContactCircuits,
  ContactClasses,
  ContactKinds,
  CsvDialects,
  FunctionKinds,
  SymbolLimits,
  type ArticleData,
  type ArticleImportMode,
  type ArticleImportRequest,
  type ArticleIpcRequestValidators,
  type ArticleKey,
  type ArticleSearchQuery,
  type ContactKind,
  type CsvDialect,
  type DrawnPole,
  type EcadResult,
  type ReportTemplateFile,
} from '@ecad/core/contracts';
import { validateArticleImportMapping } from '@ecad/io';
import { validateReportTemplateFile } from '@ecad/reports';

/**
 * Validierung der M6-Kanäle (articleIpc.ts). Der Renderer ist nicht vertrauenswürdig: unbekannte Felder auf
 * jeder Ebene werden abgelehnt, Texte und Zahlen auf Grenzen geprüft, Dateipfade gibt es nie.
 */

function invalid(detail: string): EcadResult<never> {
  return err(ecadError('VALIDATION_FAILED', undefined, detail));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Objekt mit genau den erlaubten Schlüsseln; `null` = in Ordnung. */
function strictObject(value: unknown, path: string, allowed: readonly string[]): string | null {
  if (!isPlainObject(value)) return `${path}: expected object`;
  const extra = Object.keys(value).find((key) => !allowed.includes(key));
  return extra === undefined ? null : `${path}: unknown field ${extra}`;
}

function validateEmpty(payload: unknown): EcadResult<undefined> {
  if (payload === undefined) return ok(undefined);
  if (isPlainObject(payload) && Object.keys(payload).length === 0) return ok(undefined);
  return invalid('expected empty payload');
}

function intInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

const MaxFilterTextLength = 200;
const EclassPrefixPattern = /^\d{2}(?:-\d{2}){0,3}$/;

function optionalText(
  record: Record<string, unknown>,
  field: string,
  maxLength: number,
): EcadResult<string | undefined> {
  const value = record[field];
  if (value === undefined) return ok(undefined);
  if (typeof value !== 'string' || value.length > maxLength) {
    return invalid(`${field}: expected text up to ${String(maxLength)} characters`);
  }
  return ok(value);
}

export function validateSearch(payload: unknown): EcadResult<ArticleSearchQuery> {
  const problem = strictObject(payload, 'request', [
    'text',
    'manufacturer',
    'category',
    'eclassPrefix',
    'offset',
    'limit',
  ]);
  if (problem !== null) return invalid(problem);
  const r = payload as Record<string, unknown>;
  const text = r['text'];
  if (typeof text !== 'string' || text.length > MaxFilterTextLength) {
    return invalid('text: expected text up to 200 characters');
  }
  if (!intInRange(r['offset'], 0, ArticleLibraryLimits.maxArticles)) {
    return invalid('offset: out of range');
  }
  if (!intInRange(r['limit'], 1, ArticleLibraryLimits.maxSearchLimit)) {
    return invalid('limit: out of range');
  }
  const manufacturer = optionalText(r, 'manufacturer', ArticleLimits.manufacturerMaxLength);
  if (!manufacturer.ok) return manufacturer;
  const category = optionalText(r, 'category', ArticleLimits.categoryMaxLength);
  if (!category.ok) return category;
  const eclass = optionalText(r, 'eclassPrefix', 11);
  if (!eclass.ok) return eclass;
  if (
    eclass.value !== undefined &&
    eclass.value !== '' &&
    !EclassPrefixPattern.test(eclass.value)
  ) {
    return invalid('eclassPrefix: invalid');
  }
  return ok({
    text,
    offset: r['offset'],
    limit: r['limit'],
    ...(manufacturer.value === undefined ? {} : { manufacturer: manufacturer.value }),
    ...(category.value === undefined ? {} : { category: category.value }),
    ...(eclass.value === undefined ? {} : { eclassPrefix: eclass.value }),
  });
}

function validateKeyList(value: unknown): EcadResult<readonly ArticleKey[]> {
  if (!Array.isArray(value)) return invalid('keys: expected array');
  if (value.length > ArticleIpcLimits.maxKeysPerRequest) return invalid('keys: too many');
  const keys: ArticleKey[] = [];
  for (let i = 0; i < value.length; i++) {
    const item: unknown = value[i];
    const problem = strictObject(item, `keys[${String(i)}]`, ['manufacturer', 'orderNumber']);
    if (problem !== null) return invalid(problem);
    const { manufacturer, orderNumber } = item as Record<string, unknown>;
    if (
      typeof manufacturer !== 'string' ||
      typeof orderNumber !== 'string' ||
      manufacturer.length > ArticleLimits.manufacturerMaxLength * 2 ||
      orderNumber.length > ArticleLimits.orderNumberMaxLength * 2
    ) {
      return invalid(`keys[${String(i)}]: invalid`);
    }
    const key = normalizeArticleKey({ manufacturer, orderNumber });
    if (key.manufacturer === '' || key.orderNumber === '')
      return invalid(`keys[${String(i)}]: empty`);
    keys.push(key);
  }
  return ok(keys);
}

function validateKeysRequest(
  payload: unknown,
): EcadResult<{ readonly keys: readonly ArticleKey[] }> {
  const problem = strictObject(payload, 'request', ['keys']);
  if (problem !== null) return invalid(problem);
  const keys = validateKeyList((payload as Record<string, unknown>)['keys']);
  return keys.ok ? ok({ keys: keys.value }) : keys;
}

function validateMode(value: unknown): EcadResult<ArticleImportMode> {
  const mode = ArticleImportModes.find((m) => m === value);
  return mode === undefined ? invalid('mode: unsupported') : ok(mode);
}

export function validateUpsert(
  payload: unknown,
): EcadResult<{ readonly records: readonly ArticleData[]; readonly mode: ArticleImportMode }> {
  const problem = strictObject(payload, 'request', ['records', 'mode']);
  if (problem !== null) return invalid(problem);
  const r = payload as Record<string, unknown>;
  const records = r['records'];
  if (!Array.isArray(records)) return invalid('records: expected array');
  if (records.length > ArticleIpcLimits.maxRecordsPerUpsert) return invalid('records: too many');
  const mode = validateMode(r['mode']);
  if (!mode.ok) return mode;
  const checked: ArticleData[] = [];
  for (let i = 0; i < records.length; i++) {
    // `validateArticleData` lehnt unbekannte Felder ab (u. a. `libraryId`/`modifiedAt` des Stamms).
    const record = validateArticleData(records[i]);
    if (!record.ok) return invalid(`records[${String(i)}]: ${record.error.detail ?? 'invalid'}`);
    checked.push(record.value);
  }
  return ok({ records: checked, mode: mode.value });
}

const TokenPattern = /^[0-9a-f-]{36}$/;

function validateToken(value: unknown): EcadResult<string> {
  return typeof value === 'string' && TokenPattern.test(value)
    ? ok(value)
    : invalid('token: invalid');
}

function validateImportRequest(payload: unknown): EcadResult<ArticleImportRequest> {
  const problem = strictObject(payload, 'request', ['token', 'mapping']);
  if (problem !== null) return invalid(problem);
  const r = payload as Record<string, unknown>;
  const token = validateToken(r['token']);
  if (!token.ok) return token;
  const mapping = validateArticleImportMapping(r['mapping']);
  if (!mapping.ok) return invalid(`mapping: ${mapping.error.detail ?? 'invalid'}`);
  return ok({ token: token.value, mapping: mapping.value });
}

function validateDiscard(payload: unknown): EcadResult<{ readonly token: string }> {
  const problem = strictObject(payload, 'request', ['token']);
  if (problem !== null) return invalid(problem);
  const token = validateToken((payload as Record<string, unknown>)['token']);
  return token.ok ? ok({ token: token.value }) : token;
}

function validateChoose(
  payload: unknown,
): EcadResult<{ readonly mode: 'open' | 'create' | 'default' }> {
  const problem = strictObject(payload, 'request', ['mode']);
  if (problem !== null) return invalid(problem);
  const mode = (payload as Record<string, unknown>)['mode'];
  return mode === 'open' || mode === 'create' || mode === 'default'
    ? ok({ mode })
    : invalid('mode: unsupported');
}

/**
 * Datenblatt-Link: core-Regeln (nur http/https, keine Benutzerdaten) UND `new URL` (Main-Prüfung vor
 * `shell.openExternal`). Ergebnis ist der normalisierte Link; leer ist hier nicht erlaubt.
 */
export function validateDatasheetRequest(payload: unknown): EcadResult<{ readonly url: string }> {
  const problem = strictObject(payload, 'request', ['url']);
  if (problem !== null) return invalid(problem);
  const url = (payload as Record<string, unknown>)['url'];
  if (typeof url !== 'string' || url === '') return invalid('url: expected non-empty text');
  const checked = validateDatasheetUrl(url);
  if (!checked.ok) return invalid(`url: ${checked.error.detail ?? 'invalid'}`);
  try {
    const parsed = new URL(checked.value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return invalid('url: scheme');
    if (parsed.username !== '' || parsed.password !== '') return invalid('url: user info');
    if (parsed.hostname === '') return invalid('url: host');
  } catch {
    return invalid('url: not parseable');
  }
  return ok({ url: checked.value });
}

const SuggestedNameRegex = new RegExp(ArticleIpcLimits.suggestedNamePattern);

function validateTemplateExport(
  payload: unknown,
): EcadResult<{ readonly file: ReportTemplateFile; readonly suggestedName: string }> {
  const problem = strictObject(payload, 'request', ['file', 'suggestedName']);
  if (problem !== null) return invalid(problem);
  const r = payload as Record<string, unknown>;
  const name = r['suggestedName'];
  if (typeof name !== 'string' || !SuggestedNameRegex.test(name)) {
    return invalid('suggestedName: invalid');
  }
  // Eine vom Renderer gelieferte Datei muss vollständig sauber sein: Warnungen (unbekannte Felder/Schlüssel)
  // bedeuten Manipulation oder Versionsfehler.
  const checked = validateReportTemplateFile(r['file']);
  if (!checked.ok) return invalid(`file: ${checked.error.detail ?? 'invalid'}`);
  if (checked.value.warnings.length > 0) return invalid('file: unknown fields');
  return ok({ file: checked.value.file, suggestedName: name });
}

const ConnectionIdRegex = new RegExp(SymbolLimits.connectionIdPattern);
const MaxObjectIdLength = 64;
const NamesOfContact: Readonly<Record<ContactKind, number>> = { NO: 2, NC: 2, CO: 3 };
const DrawnPoleKeys = [
  'objectId',
  'poleIndex',
  'connectionIds',
  'kind',
  'contactKind',
  'circuit',
  'contactClass',
  'names',
] as const;

/** Liste aus Texten; `null` = keine. Lücken zählen als Fehler. */
function textList(value: unknown, accepts: (text: string) => boolean): readonly string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > SymbolLimits.maxConnections) {
    return null;
  }
  const out: string[] = [];
  for (const item of Array.from(value as readonly unknown[])) {
    if (typeof item !== 'string' || !accepts(item)) return null;
    out.push(item);
  }
  return out;
}

/** Ein gezeichneter Pol (`DrawnPole`), neu aufgebaut; Text = Grund der Ablehnung. */
function readDrawnPole(value: unknown): DrawnPole | string {
  const problem = strictObject(value, 'pole', DrawnPoleKeys);
  if (problem !== null) return problem;
  const r = value as Record<string, unknown>;
  const { objectId, poleIndex } = r;
  if (typeof objectId !== 'string' || objectId === '' || objectId.length > MaxObjectIdLength) {
    return 'objectId: invalid';
  }
  if (!intInRange(poleIndex, 0, SymbolLimits.maxConnections)) return 'poleIndex: out of range';
  const kind = FunctionKinds.find((k) => k === r['kind']);
  if (kind === undefined) return 'kind: unsupported';
  const connectionIds = textList(r['connectionIds'], (t) => ConnectionIdRegex.test(t));
  if (connectionIds === null) return 'connectionIds: invalid';
  // Ein Anschluss ohne Bezeichnung ist erlaubt.
  const names = textList(r['names'], (t) => t.length <= SymbolLimits.connectionNameMaxLength);
  if (names?.length !== connectionIds.length) return 'names: invalid';
  if (r['contactKind'] === null) {
    if (r['circuit'] !== null || r['contactClass'] !== null) return 'contactKind: inconsistent';
    const none = { contactKind: null, circuit: null, contactClass: null };
    return { objectId, poleIndex, connectionIds, kind, ...none, names };
  }
  const contactKind = ContactKinds.find((k) => k === r['contactKind']);
  const circuit = ContactCircuits.find((c) => c === r['circuit']);
  const contactClass = ContactClasses.find((c) => c === r['contactClass']);
  if (contactKind === undefined || circuit === undefined || contactClass === undefined) {
    return 'contactKind, circuit or contactClass: unsupported';
  }
  if (names.length !== NamesOfContact[contactKind]) return 'names: wrong count';
  return { objectId, poleIndex, connectionIds, kind, contactKind, circuit, contactClass, names };
}

export function validateSuggest(
  payload: unknown,
): EcadResult<{ readonly required: readonly DrawnPole[] }> {
  const problem = strictObject(payload, 'request', ['required']);
  if (problem !== null) return invalid(problem);
  const list = (payload as Record<string, unknown>)['required'];
  if (!Array.isArray(list)) return invalid('required: expected array');
  if (list.length > ArticleSuggestLimits.maxRequiredPoles) return invalid('required: too many');
  const required: DrawnPole[] = [];
  const seen = new Set<string>();
  for (const [i, item] of Array.from(list as readonly unknown[]).entries()) {
    const pole = readDrawnPole(item);
    if (typeof pole === 'string') return invalid(`required[${String(i)}]: ${pole}`);
    const id = `${pole.objectId}/${String(pole.poleIndex)}`;
    if (seen.has(id)) return invalid(`required[${String(i)}]: duplicate pole`);
    seen.add(id);
    required.push(pole);
  }
  return ok({ required });
}

function validateCsvDialectRequest(
  payload: unknown,
): EcadResult<{ readonly csvDialect: CsvDialect }> {
  const problem = strictObject(payload, 'request', ['csvDialect']);
  if (problem !== null) return invalid(problem);
  const dialect = CsvDialects.find((d) => d === (payload as Record<string, unknown>)['csvDialect']);
  return dialect === undefined ? invalid('csvDialect: unsupported') : ok({ csvDialect: dialect });
}

export const articleRequestValidators: ArticleIpcRequestValidators = {
  'article-library:info': validateEmpty,
  'article-library:search': validateSearch,
  'article-library:get-by-keys': validateKeysRequest,
  'article-library:upsert': validateUpsert,
  'article-library:delete': validateKeysRequest,
  'article-library:list-facets': validateEmpty,
  'article-library:choose': validateChoose,
  'article-library:import-open': validateEmpty,
  'article-library:import-preview': validateImportRequest,
  'article-library:import-apply': validateImportRequest,
  'article-library:import-discard': validateDiscard,
  'article:open-datasheet': validateDatasheetRequest,
  'report-template:import': validateEmpty,
  'report-template:export': validateTemplateExport,
  'settings:set-csv-dialect': validateCsvDialectRequest,
  'article-library:suggest': validateSuggest,
};
