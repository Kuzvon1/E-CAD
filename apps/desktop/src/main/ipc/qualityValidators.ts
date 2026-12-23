/**
 * Kanäle aus qualityIpc.ts (M10). Strikt wie alle Kanäle: unbekannte Felder werden abgelehnt, Mengen geprüft,
 * bevor über sie gelaufen wird. Fehlermeldungen nennen nie Inhalte.
 */
import { ecadError, err, ok, validateRuleFile } from '@ecad/core';
import {
  RevisionLimits,
  RuleFileFormat,
  SupportedLanguages,
  TranslatableTextKinds,
  TranslationLimits,
  XlsxWriteLimits,
  type QualityIpcRequest,
  type QualityIpcRequestValidators,
  type TranslationTableRow,
} from '@ecad/core/contracts';
import {
  array,
  empty,
  fail,
  guard,
  integer,
  object,
  oneOf,
  strict,
  string,
  suggestedName,
} from './exchangeValidators';

const MaxChecksums = 10_000;
const checksumPattern = new RegExp(RevisionLimits.checksumPattern);
const languagePattern = new RegExp(TranslationLimits.languagePattern);
const scopes = ['all', ...TranslatableTextKinds] as const;
// eslint-disable-next-line no-control-regex -- Steuerzeichen gehören nicht in einen Namen
const controlCharacters = /[\u0000-\u001f\u007f-\u009f]/;

const checksum = (value: unknown): string => {
  const text = string(value, 'checksum', 64);
  return checksumPattern.test(text) ? text : fail('checksum: invalid');
};

const languageCode = (value: unknown, path: string): string => {
  const text = string(value, path, 10);
  return languagePattern.test(text) ? text : fail(`${path}: invalid language`);
};

const archiveState = guard<QualityIpcRequest<'revision:archive-state'>>((payload) => {
  const o = strict(payload, 'request', ['expectedRevision']);
  return {
    expectedRevision: integer(
      o['expectedRevision'],
      'expectedRevision',
      0,
      Number.MAX_SAFE_INTEGER,
    ),
  };
});

const loadState = guard<QualityIpcRequest<'revision:load-state'>>((payload) => {
  const o = strict(payload, 'request', ['checksum']);
  return { checksum: checksum(o['checksum']) };
});

const deleteStates = guard<QualityIpcRequest<'revision:delete-states'>>((payload) => {
  const o = strict(payload, 'request', ['checksums']);
  return { checksums: array(o['checksums'], 'checksums', MaxChecksums).map(checksum) };
});

/** Texte je Sprache: nur die Sprachen der Tabelle. */
function texts(value: unknown, path: string, targets: ReadonlySet<string>): void {
  const o = object(value, path);
  for (const key in o) {
    if (!targets.has(key)) fail(`${path}: unknown language`);
    string(o[key], path, XlsxWriteLimits.maxCellLength);
  }
}

const RowKeys = ['scope', 'source', 'texts', 'exported', 'usageCount', 'row'] as const;

const exportTranslations = guard<QualityIpcRequest<'translation:export'>>((payload) => {
  const o = strict(payload, 'request', ['table', 'format', 'language', 'suggestedName']);
  const table = strict(o['table'], 'table', ['source', 'targets', 'rows']);
  const targets = array(table['targets'], 'table.targets', TranslationLimits.maxTargets).map((t) =>
    languageCode(t, 'table.targets'),
  );
  const known = new Set(targets);
  if (known.size !== targets.length) fail('table.targets: duplicate');
  const source = languageCode(table['source'], 'table.source');
  if (known.has(source)) fail('table.targets: contains the source language');
  // Zeilen ohne Kopie prüfen: Es können sehr viele sein.
  const rows = array(table['rows'], 'table.rows', TranslationLimits.maxEntries);
  for (const value of rows) {
    const row = strict(value, 'row', RowKeys);
    oneOf(row['scope'], scopes, 'row.scope');
    string(row['source'], 'row.source', XlsxWriteLimits.maxCellLength);
    texts(row['texts'], 'row.texts', known);
    if (row['exported'] !== null) texts(row['exported'], 'row.exported', known);
    integer(row['usageCount'], 'row.usageCount', 0, Number.MAX_SAFE_INTEGER);
    integer(row['row'], 'row.row', 0, Number.MAX_SAFE_INTEGER);
  }
  return {
    table: { source, targets, rows: rows as readonly TranslationTableRow[] },
    format: oneOf(o['format'], ['csv', 'xlsx'] as const, 'format'),
    language: oneOf(o['language'], SupportedLanguages, 'language'),
    suggestedName: suggestedName(o['suggestedName']),
  };
});

const exportRules = guard<QualityIpcRequest<'rules:export'>>((payload) => {
  const o = strict(payload, 'request', ['file', 'suggestedName']);
  let size: number;
  try {
    size = JSON.stringify(o['file']).length;
  } catch {
    return fail('file: not serializable');
  }
  if (size > RuleFileFormat.maxFileBytes) fail('file: too large');
  // Inhalt prüft core; eine Warnung heißt unbekanntes Feld oder unbekannter Code.
  const checked = validateRuleFile(o['file']);
  if (!checked.ok) return checked;
  if (checked.value.warnings.length > 0) fail('file: unknown content');
  return ok({ file: checked.value.file, suggestedName: suggestedName(o['suggestedName']) });
});

const setUserName = guard<QualityIpcRequest<'settings:set-user-name'>>((payload) => {
  const o = strict(payload, 'request', ['userName']);
  const userName = string(o['userName'], 'userName', 1_000).trim();
  if (userName.length > RevisionLimits.nameMaxLength || controlCharacters.test(userName)) {
    return err(ecadError('VALIDATION_FAILED', undefined, 'userName: invalid'));
  }
  return ok({ userName });
});

export const qualityRequestValidators: QualityIpcRequestValidators = {
  'revision:archive-state': archiveState,
  'revision:load-state': loadState,
  'revision:list-states': empty,
  'revision:delete-states': deleteStates,
  'translation:export': exportTranslations,
  'translation:import': empty,
  'rules:export': exportRules,
  'rules:import': empty,
  'settings:set-user-name': setUserName,
};
