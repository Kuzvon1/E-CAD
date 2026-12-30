import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { articleKeyString, changeoverByDigits, ecadError, err, ok } from '@ecad/core';
import {
  ArticleImportHintLimit,
  ArticleImportLimits,
  ArticleIpcLimits,
  ArticleLibraryLimits,
  TabularImportLimits,
  type ArticleData,
  type ArticleImportOpenResponse,
  type ArticleImportPreviewResponse,
  type ArticleImportRequest,
  type ArticleLibraryRecord,
  type ArticleUpsertReport,
  type EcadResult,
  type Language,
  type Logger,
  type TabularWorkbook,
} from '@ecad/core/contracts';
import { mapArticleRows, proposeArticleImportMapping } from '@ecad/io';
import type { MainIoClient } from '../worker/client';
import type { ArticleLibraryService } from './articleLibraryService';

export interface ArticleImportDialogs {
  pickArticleImportPath(): Promise<string | null>;
}

export interface ArticleImportFileSystem {
  fileSize(path: string): Promise<number>;
  readBytes(path: string): Promise<Uint8Array>;
}

export const nodeArticleImportFileSystem: ArticleImportFileSystem = {
  fileSize: async (path) => (await stat(path)).size,
  readBytes: async (path) => new Uint8Array(await readFile(path)),
};

export { boundedInflateRaw } from '../worker/zlib';

export interface ArticleImport {
  /** Dialog → lesen (Größe vor und nach dem Lesen geprüft) → parsen → Token. CANCELLED bei Abbruch. */
  open(): Promise<EcadResult<ArticleImportOpenResponse>>;
  preview(request: ArticleImportRequest): Promise<EcadResult<ArticleImportPreviewResponse>>;
  apply(request: ArticleImportRequest): Promise<EcadResult<ArticleUpsertReport>>;
  discard(token: string): EcadResult<null>;
}

export interface ArticleImportDeps {
  readonly library: Pick<ArticleLibraryService, 'getByKeys' | 'upsert'>;
  readonly dialogs: ArticleImportDialogs;
  readonly fs?: ArticleImportFileSystem;
  /** Gelesen wird im Worker; Zuordnung und Stamm bleiben in Main (ADR 0055). */
  readonly io: MainIoClient;
  readonly language: () => Language;
  readonly logger: Logger;
  readonly now?: () => number;
  readonly newToken?: () => string;
  readonly setTimer?: (callback: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

interface Pending {
  readonly token: string;
  readonly workbook: TabularWorkbook;
  readonly createdAt: number;
  readonly timer: unknown;
}

const invalid = (reason: string, detail: string): EcadResult<never> =>
  err(ecadError('VALIDATION_FAILED', { reason }, detail));

/** Wechsler wie 11/14/12: Die Funktionsziffern nennen eine andere Reihenfolge als gemeinsam/Öffner/Schließer. */
function changeoverHints(
  records: readonly ArticleData[],
): ArticleImportPreviewResponse['changeoverHints'] {
  const all = records.flatMap(({ orderNumber, functions = [] }) =>
    functions
      .filter((f) => f.contactKind === 'CO')
      .flatMap((f) => f.poles)
      .flatMap((names) => {
        const found = names.join('/');
        const expected = changeoverByDigits(names)?.join('/');
        return expected === undefined || expected === found
          ? []
          : [{ orderNumber, found, expected }];
      }),
  );
  return { count: all.length, items: all.slice(0, ArticleImportHintLimit) };
}

/** Anschlüsse, die im Schaltzeichen anders heißen: Beim Einfügen werden sie nur der Reihe nach zugeordnet. */
async function uncertainHints(
  records: readonly ArticleData[],
): Promise<ArticleImportPreviewResponse['uncertainHints']> {
  // Die Symbolbibliothek ist groß; der Start der Anwendung soll nicht auf sie warten.
  const { createSymbolCatalog, hasUncertainNames } = await import('@ecad/symbols');
  const catalog = createSymbolCatalog();
  const known = new Map<string, boolean>();
  const items: { orderNumber: string; names: string }[] = [];
  let count = 0;
  for (const { orderNumber, functions = [] } of records) {
    for (const f of functions) {
      if (f.contactKind !== null) continue;
      const names = f.poles.map((p) => p.join('/')).join(' ');
      // Preislisten wiederholen dieselbe Funktion oft tausendfach.
      const key = `${f.kind} ${names}`;
      let uncertain = known.get(key);
      if (uncertain === undefined) {
        uncertain = hasUncertainNames(f, (id, symbol) => catalog.getSymbol(id, symbol));
        known.set(key, uncertain);
      }
      if (!uncertain) continue;
      count++;
      if (items.length < ArticleImportHintLimit) items.push({ orderNumber, names });
    }
  }
  return { count, items };
}

type SourceFormat = 'csv' | 'xlsx';

/**
 * Gründe des Tabellenlesers, gegen die der Anwender etwas tun kann → Text unter `commandErrors`. Eigene
 * Schlüssel, weil `errorReasons` dieselben Gründe für den Export ohne Abhilfe beschreibt.
 */
const ReadReasons = new Map<unknown, string>([
  ['tooManyCells', 'importTooManyCells'],
  ['tooManyRows', 'importTooManyRows'],
  ['tooManyColumns', 'importTooManyColumns'],
  ['tooManySheets', 'importTooManySheets'],
  ['noVisibleSheets', 'importNoVisibleSheets'],
  ['unterminatedQuote', 'importUnterminatedQuote'],
  ['utf16', 'importUtf16'],
  ['fileTooLarge', 'importTooLarge'],
  ['tooManySharedStrings', 'importContentTooLarge'],
  ['entryTooLarge', 'importContentTooLarge'],
  ['totalTooLarge', 'importContentTooLarge'],
]);

function formatOf(path: string): SourceFormat | 'xls' | null {
  switch (extname(path).toLowerCase()) {
    case '.csv':
    case '.txt':
    case '.tsv':
      return 'csv';
    case '.xlsx':
    case '.xlsm':
      return 'xlsx';
    case '.xls':
      return 'xls';
    default:
      return null;
  }
}

/**
 * Import-Ablauf (articleIpc.ts): höchstens ein offener Import, Token 10 min gültig. Die Datei verlässt Main
 * nie als Ganzes; der Renderer erhält nur Dateiname (ohne Pfad), Blattübersicht mit den ersten Zeilen und
 * einen Zuordnungsvorschlag. Dateien sind nicht vertrauenswürdig: Größe per `stat` vor dem Lesen und an den
 * gelesenen Bytes, Grenzen und Entpacken in io.
 */
export function createArticleImport(deps: ArticleImportDeps): ArticleImport {
  const fs = deps.fs ?? nodeArticleImportFileSystem;
  const now = deps.now ?? Date.now;
  const newToken = deps.newToken ?? randomUUID;
  const setTimer =
    deps.setTimer ??
    ((callback, ms) => {
      const handle = setTimeout(callback, ms);
      handle.unref();
      return handle;
    });
  const clearTimer =
    deps.clearTimer ??
    ((handle) => {
      clearTimeout(handle as NodeJS.Timeout);
    });
  let pending: Pending | null = null;

  function drop(): void {
    if (pending !== null) clearTimer(pending.timer);
    pending = null;
  }

  function find(token: string): EcadResult<Pending> {
    if (pending?.token !== token) {
      return invalid('importExpired', 'no such import');
    }
    if (now() - pending.createdAt > ArticleIpcLimits.importTokenTtlMs) {
      drop();
      return invalid('importExpired', 'import token expired');
    }
    return ok(pending);
  }

  function mapped(request: ArticleImportRequest) {
    const open = find(request.token);
    if (!open.ok) return open;
    const sheet = open.value.workbook.sheets[request.mapping.sheetIndex];
    if (sheet === undefined) return invalid('invalidMapping', 'sheetIndex out of range');
    return mapArticleRows(sheet, request.mapping);
  }

  /** Datensätze des Stamms zu den Schlüsseln der Datei. */
  function existingRecords(
    records: readonly ArticleData[],
  ): EcadResult<readonly ArticleLibraryRecord[]> {
    const out: ArticleLibraryRecord[] = [];
    for (let i = 0; i < records.length; i += ArticleIpcLimits.maxKeysPerRequest) {
      const found = deps.library.getByKeys(
        records
          .slice(i, i + ArticleIpcLimits.maxKeysPerRequest)
          .map((r) => ({ manufacturer: r.manufacturer, orderNumber: r.orderNumber })),
      );
      if (!found.ok) return found;
      for (const record of found.value) out.push(record);
    }
    return ok(out);
  }

  /**
   * `upsert` schreibt ganze Datensätze. Macht die Datei keine Angabe zu den Funktionen (Spalte fehlt, Zelle leer),
   * bleiben die des Stamms; gelöscht werden sie nur mit `-` oder im Editor (ADR 0088).
   */
  function keepRecordedFunctions(
    records: readonly ArticleData[],
  ): EcadResult<readonly ArticleData[]> {
    const silent = records.filter((r) => r.functions === undefined);
    const existing = existingRecords(silent);
    if (!existing.ok) return existing;
    const recorded = new Map(existing.value.map((r) => [articleKeyString(r), r.functions]));
    return ok(
      records.map((r) => {
        const functions = r.functions ?? recorded.get(articleKeyString(r));
        return functions === undefined ? r : { ...r, functions };
      }),
    );
  }

  return {
    async open() {
      const path = await deps.dialogs.pickArticleImportPath();
      if (path === null) return err(ecadError('CANCELLED'));
      const format = formatOf(path);
      if (format === null) return invalid('importFormat', 'unsupported file type');
      if (format === 'xls') return invalid('importFormatXls', 'binary xls not supported');
      let bytes: Uint8Array;
      try {
        if ((await fs.fileSize(path)) > TabularImportLimits.maxFileBytes) {
          return invalid('importTooLarge', 'file too large');
        }
        bytes = await fs.readBytes(path);
      } catch (cause) {
        deps.logger.warn('article import: read failed', { cause });
        return err(ecadError('FILE_ACCESS_DENIED', undefined, 'read failed'));
      }
      // Die Datei kann zwischen `stat` und Lesen gewachsen sein.
      if (bytes.length > TabularImportLimits.maxFileBytes) {
        return invalid('importTooLarge', 'file too large');
      }
      const fileName = basename(path);
      const sheetName = fileName.slice(0, fileName.length - extname(fileName).length);
      const workbook = await deps.io.run('readTable', { bytes, format, sheetName });
      if (!workbook.ok) {
        // Absturz, Zeit- oder Speichergrenze des Workers ist kein Fehler der Datei.
        if (workbook.error.code === 'INTERNAL') return workbook;
        const { code, params, detail } = workbook.error;
        const reason = ReadReasons.get(params?.['reason']) ?? 'importUnreadable';
        return err(ecadError(code, { ...params, reason }, detail));
      }
      const first = workbook.value.sheets[0];
      if (first === undefined) return invalid('importEmpty', 'no sheets');

      drop();
      const token = newToken();
      pending = {
        token,
        workbook: workbook.value,
        createdAt: now(),
        timer: setTimer(() => {
          if (pending?.token === token) pending = null;
        }, ArticleIpcLimits.importTokenTtlMs),
      };
      return ok({
        token,
        fileName,
        format: workbook.value.format,
        sheets: workbook.value.sheets.map((sheet) => ({
          name: sheet.name,
          rowCount: sheet.rows.length,
          columnCount: sheet.columnCount,
          rows: sheet.rows.slice(0, ArticleImportLimits.previewRows),
        })),
        warnings: workbook.value.warnings,
        proposedMapping: proposeArticleImportMapping(first, deps.language()),
      });
    },

    async preview(request) {
      const result = mapped(request);
      if (!result.ok) return result;
      const { records, errors, errorCount } = result.value;
      const existing = existingRecords(records);
      if (!existing.ok) return existing;
      return ok({
        sample: records.slice(0, ArticleImportLimits.previewRows),
        validCount: records.length,
        errors,
        errorCount,
        existingCount: existing.value.length,
        changeoverHints: changeoverHints(records),
        uncertainHints: await uncertainHints(records),
      });
    },

    apply(request) {
      const result = mapped(request);
      if (!result.ok) return Promise.resolve(result);
      const records = result.value.records;
      if (records.length > ArticleLibraryLimits.maxRecordsPerUpsert) {
        return Promise.resolve(invalid('importTooLarge', 'too many records'));
      }
      const kept =
        request.mapping.mode === 'addAndUpdate' ? keepRecordedFunctions(records) : ok(records);
      if (!kept.ok) return Promise.resolve(kept);
      const report = deps.library.upsert(kept.value, request.mapping.mode);
      if (report.ok) drop();
      return Promise.resolve(report);
    },

    discard(token) {
      if (pending?.token === token) drop();
      return ok(null);
    },
  };
}
