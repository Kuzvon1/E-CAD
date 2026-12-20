import { ecadError, err, ok } from '@ecad/core';
import type {
  EcadResult,
  ReportCsvExportRequest,
  ReportIpcRequestValidators,
  ReportPdfExportRequest,
} from '@ecad/core/contracts';
import { validateCsvExportRequest, validatePdfExportRequest } from '@ecad/io';
import {
  isCsvDialect,
  type ReportPreferences,
  type ReportPreferencesIpcRequestValidators,
} from '../../shared/reportPreferences';

/**
 * Kanalgruppen `report:*` (M5, ADR 0033) und `report-preferences:*` (App-Einstellung CSV-Dialekt).
 * Strikt wie alle Kanäle: unbekannte Felder auf jeder Objektebene, die der Desktop selbst kennt, werden
 * abgelehnt; Inhalt, Zahlen und Grenzen (Befehle, Seiten, Zeilen, Zellen) prüft io.
 */

function invalid(detail: string): EcadResult<never> {
  return err(ecadError('VALIDATION_FAILED', undefined, detail));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function unknownKey(value: Record<string, unknown>, allowed: readonly string[]): string | null {
  return Object.keys(value).find((key) => !allowed.includes(key)) ?? null;
}

/** Prüft Objekt + erlaubte Schlüssel; `null` = in Ordnung. */
function strictObject(value: unknown, path: string, allowed: readonly string[]): string | null {
  if (!isPlainObject(value)) return `${path}: expected object`;
  const extra = unknownKey(value, allowed);
  return extra === null ? null : `${path}: unknown field ${extra}`;
}

const PdfRequestKeys = ['pages', 'title', 'bookmarks', 'suggestedName'] as const;
const PageKeys = ['pageId', 'sheetWidth', 'sheetHeight', 'items'] as const;
const BookmarkKeys = ['title', 'pageIndex'] as const;
const CsvRequestKeys = ['table', 'dialect', 'suggestedName'] as const;
const CsvTableKeys = ['header', 'rows'] as const;

export function validateReportPdfExport(payload: unknown): EcadResult<ReportPdfExportRequest> {
  const top = strictObject(payload, 'request', PdfRequestKeys);
  if (top !== null) return invalid(top);
  const request = payload as Record<string, unknown>;
  const pages = request['pages'];
  if (Array.isArray(pages)) {
    for (let i = 0; i < pages.length; i++) {
      const problem = strictObject(pages[i], `pages[${String(i)}]`, PageKeys);
      if (problem !== null) return invalid(problem);
    }
  }
  const bookmarks = request['bookmarks'];
  if (Array.isArray(bookmarks)) {
    for (let i = 0; i < bookmarks.length; i++) {
      const problem = strictObject(bookmarks[i], `bookmarks[${String(i)}]`, BookmarkKeys);
      if (problem !== null) return invalid(problem);
    }
  }
  // Display-Listen, Befehle, Zahlen und Grenzen (`ReportExportLimits.maxCommandsTotal`, `PdfLimits`).
  return validatePdfExportRequest(payload);
}

export function validateReportCsvExport(payload: unknown): EcadResult<ReportCsvExportRequest> {
  const top = strictObject(payload, 'request', CsvRequestKeys);
  if (top !== null) return invalid(top);
  const table = (payload as Record<string, unknown>)['table'];
  const tableProblem = strictObject(table, 'table', CsvTableKeys);
  if (tableProblem !== null) return invalid(tableProblem);
  // Dialekt, Zeilenlängen und Grenzen (`CsvLimits`).
  return validateCsvExportRequest(payload);
}

export const reportRequestValidators: ReportIpcRequestValidators = {
  'report:export-pdf': validateReportPdfExport,
  'report:export-csv': validateReportCsvExport,
};

function validateEmpty(payload: unknown): EcadResult<undefined> {
  if (payload === undefined) return ok(undefined);
  if (isPlainObject(payload) && Object.keys(payload).length === 0) return ok(undefined);
  return invalid('expected empty payload');
}

function validateReportPreferences(payload: unknown): EcadResult<ReportPreferences> {
  const problem = strictObject(payload, 'request', ['csvDialect']);
  if (problem !== null) return invalid(problem);
  const dialect = (payload as Record<string, unknown>)['csvDialect'];
  if (!isCsvDialect(dialect)) return invalid('unsupported csvDialect');
  return ok({ csvDialect: dialect });
}

export const reportPreferencesRequestValidators: ReportPreferencesIpcRequestValidators = {
  'report-preferences:get': validateEmpty,
  'report-preferences:set': validateReportPreferences,
};
