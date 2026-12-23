/** Austauschdatei lesen (Contract `ReadTranslationFile`): ganz oder gar nicht, nie eine Ausnahme. */
import {
  TabularImportLimits,
  TranslatableTextKinds,
  TranslationColumns,
  TranslationExportedSuffix,
  TranslationLimits,
} from '@ecad/core';
import type {
  InflateRawFunction,
  ReadTranslationFile,
  TabularCell,
  TabularSheet,
  TranslationProblemCode,
  TranslationReadOutcome,
  TranslationScope,
  TranslationTableRow,
} from '@ecad/core';
import { parseCsvFile } from '../import/csvParse';
import { readXlsxSheets } from '../import/xlsx';
import { unprotect } from './csvGuard';
import { ScopeNames } from './names';

type Problem = Extract<TranslationReadOutcome, { ok: false }>['problems'][number];

const MaxProblems = 200;
const LanguagePattern = new RegExp(TranslationLimits.languagePattern);
const Scopes: readonly TranslationScope[] = ['all', ...TranslatableTextKinds];

/** Bereich nach Kennung oder Namen in beiden Sprachen; leer gilt als „Alle“. */
const ScopeByName: ReadonlyMap<string, TranslationScope> = new Map([
  ['', 'all'],
  ...Scopes.flatMap((scope) =>
    [scope, ScopeNames[scope].de, ScopeNames[scope].en].map((name): [string, TranslationScope] => [
      name.toLowerCase(),
      scope,
    ]),
  ),
]);

class Problems {
  readonly list: Problem[] = [];

  add(code: TranslationProblemCode, row: number | null = null, params: Problem['params'] = {}) {
    if (this.list.length < MaxProblems) this.list.push({ code, row, params });
  }
}

interface Columns {
  readonly scope: number | undefined;
  readonly source: number | undefined;
  readonly sourceLanguage: string;
  readonly usage: number | undefined;
  readonly texts: ReadonlyMap<string, number>;
  readonly exported: ReadonlyMap<string, number>;
}

/** Spalten nach Kopfzeile; Reihenfolge beliebig, unbekannte Spalten werden übergangen. */
function columnsOf(sheet: TabularSheet): Columns {
  let scope: number | undefined;
  let source: number | undefined;
  let usage: number | undefined;
  let sourceLanguage = 'de';
  const texts = new Map<string, number>();
  const exported = new Map<string, number>();
  const suffix = TranslationExportedSuffix.trim().toLowerCase();
  const is = (header: string, names: { readonly de: string; readonly en: string }): boolean =>
    header.toLowerCase() === names.de.toLowerCase() ||
    header.toLowerCase() === names.en.toLowerCase();

  (sheet.rows[0] ?? []).forEach((cell, index) => {
    const header = cell?.value.trim() ?? '';
    // `Quelltext (de)`: der Zusatz nennt die Quellsprache.
    const withLanguage = /^(.*?)\s*\(([^()]*)\)$/.exec(header);
    if (is(header, TranslationColumns.scope)) scope ??= index;
    else if (is(header, TranslationColumns.usage)) usage ??= index;
    else if (is(header, TranslationColumns.source)) source ??= index;
    else if (
      is(withLanguage?.[1] ?? '', TranslationColumns.source) &&
      LanguagePattern.test(withLanguage?.[2] ?? '')
    ) {
      source ??= index;
      sourceLanguage = withLanguage?.[2] ?? sourceLanguage;
    } else if (header.toLowerCase().endsWith(suffix)) {
      const language = header.slice(0, -suffix.length).trim();
      if (LanguagePattern.test(language) && !exported.has(language)) exported.set(language, index);
    } else if (LanguagePattern.test(header) && !texts.has(header)) {
      texts.set(header, index);
    }
  });
  return { scope, source, sourceLanguage, usage, texts, exported };
}

/** Zelle als Text; Zeilenenden vereinheitlicht wie in der Beschriftungsmappe. */
function textOf(cell: TabularCell | null | undefined): string {
  if (cell === null || cell === undefined) return '';
  if (cell.kind === 'number') {
    return /^-?\d+$/.test(cell.value) ? cell.value : String(Number(cell.value));
  }
  return cell.value.replaceAll('\r\n', '\n');
}

/** Trennzeichen aus der Kopfzeile: Die Texte darunter dürfen beliebig viele Kommas enthalten. */
function separatorOf(bytes: Uint8Array): ';' | ',' | '\t' {
  const counts = new Map<number, number>();
  let quoted = false;
  for (const byte of bytes) {
    if (byte === 0x22) quoted = !quoted;
    else if (!quoted && (byte === 0x0a || byte === 0x0d)) break;
    else if (!quoted) counts.set(byte, (counts.get(byte) ?? 0) + 1);
  }
  const semicolon = counts.get(0x3b) ?? 0;
  const tab = counts.get(0x09) ?? 0;
  const comma = counts.get(0x2c) ?? 0;
  if (semicolon >= tab && semicolon >= comma) return ';';
  return tab >= comma ? '\t' : ',';
}

interface Loaded {
  readonly format: 'csv' | 'xlsx';
  readonly sheets: readonly TabularSheet[];
  /** Zellen mit Formel ohne gespeicherten Wert: Blatt, Zeile, Spalte. */
  readonly missing: ReadonlySet<string>;
}

const cellKey = (sheet: string, row: number, col: number): string =>
  JSON.stringify([sheet, row, col]);

function load(
  bytes: Uint8Array,
  inflateRaw: InflateRawFunction,
  problems: Problems,
): Loaded | null {
  const unreadable = (reason: string): null => {
    problems.add('unreadable', null, { reason });
    return null;
  };
  if (bytes.length > TabularImportLimits.maxFileBytes) return unreadable('fileTooLarge');
  const missing = new Set<string>();
  // Am Inhalt erkannt: ZIP → XLSX, sonst CSV (binäres `xls` lehnt der CSV-Leser ab).
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const result = zip
    ? readXlsxSheets(bytes, inflateRaw, true, (sheet, row, col) => {
        missing.add(cellKey(sheet, row, col));
      })
    : parseCsvFile(bytes, { separator: separatorOf(bytes), sheetName: 'csv' });
  if (!result.ok) return unreadable(String(result.error.params?.['reason'] ?? 'unreadable'));
  // Ein gekürzter Text oder ein übersprungenes Blatt darf nicht still durchgehen.
  const lost = result.value.warnings.find(
    (w) => w.code === 'cellTruncated' || w.code === 'sheetSkipped',
  );
  if (lost) return unreadable(lost.code);
  return { format: result.value.format, sheets: result.value.sheets, missing };
}

export const readTranslationFile: ReadTranslationFile = (bytes, inflateRaw) => {
  const problems = new Problems();
  const failed = () => ({ ok: false as const, problems: problems.list });
  const file = load(bytes, inflateRaw, problems);
  if (file === null) return failed();

  const candidates = file.sheets.map((sheet) => ({ sheet, columns: columnsOf(sheet) }));
  const found =
    candidates.find((c) => c.columns.scope !== undefined && c.columns.source !== undefined) ??
    candidates.find((c) => c.columns.source !== undefined) ??
    candidates[0];
  const sheet = found?.sheet;
  const columns = found?.columns;
  if (sheet === undefined || columns === undefined) {
    problems.add('unreadable', null, { reason: 'empty' });
    return failed();
  }
  for (const key of ['scope', 'source'] as const) {
    if (columns[key] === undefined) {
      problems.add('missingColumn', 1, { column: TranslationColumns[key].de });
    }
  }
  const targets = [...columns.texts.keys()].filter((t) => t !== columns.sourceLanguage);
  if (targets.length === 0) problems.add('noLanguageColumn', 1);
  if (targets.length > TranslationLimits.maxTargets) {
    problems.add('unreadable', 1, { reason: 'tooManyLanguages' });
  }
  if (problems.list.length > 0) return failed();
  if (sheet.rows.length - 1 > TranslationLimits.maxEntries) {
    problems.add('unreadable', null, { reason: 'tooManyRows' });
    return failed();
  }

  const rows: TranslationTableRow[] = [];
  const seen = new Map<string, number>();
  for (let r = 1; r < sheet.rows.length; r++) {
    const cells = sheet.rows[r] ?? [];
    const row = r + 1;
    const unusable: TranslationProblemCode[] = [];
    const read = (col: number | undefined): string => {
      if (col === undefined) return '';
      const cell = cells[col];
      if (cell?.kind === 'error') unusable.push('errorValue');
      else if (file.missing.has(cellKey(sheet.name, row, col)))
        unusable.push('formulaWithoutValue');
      const value = textOf(cell);
      return file.format === 'csv' ? unprotect(value) : value;
    };
    const scopeText = read(columns.scope).trim();
    const source = read(columns.source);
    const texts: Record<string, string> = {};
    const exported: Record<string, string> = {};
    for (const language of targets) {
      const text = read(columns.texts.get(language));
      if (text !== '') texts[language] = text;
      const col = columns.exported.get(language);
      if (col !== undefined) exported[language] = read(col);
    }
    if (unusable[0] !== undefined) {
      problems.add(unusable[0], row);
      continue;
    }
    if (source === '') {
      // Leere Zeile; eine Übersetzung ohne Quelltext darf nicht still verschwinden.
      if (Object.keys(texts).length > 0) problems.add('unreadable', row, { reason: 'noSource' });
      continue;
    }
    const scope = ScopeByName.get(scopeText.toLowerCase());
    if (scope === undefined) {
      problems.add('unknownScope', row, { scope: scopeText.slice(0, 80) });
      continue;
    }
    const key = JSON.stringify([scope, source]);
    const first = seen.get(key);
    if (first !== undefined) {
      problems.add('duplicateRow', row, { firstRow: first });
      continue;
    }
    seen.set(key, row);
    const usage = Number(textOf(columns.usage === undefined ? null : cells[columns.usage]));
    rows.push({
      scope,
      source,
      texts,
      exported: columns.exported.size === 0 ? null : exported,
      usageCount: Number.isSafeInteger(usage) && usage > 0 ? usage : 0,
      row,
    });
  }
  if (problems.list.length > 0) return failed();
  return { ok: true, table: { source: columns.sourceLanguage, targets, rows } };
};
