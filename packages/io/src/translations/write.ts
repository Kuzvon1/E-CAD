/** Austauschdatei der Übersetzungen schreiben (Contract `WriteTranslationXlsx`, ADR 0063). */
import { TranslationColumns, TranslationExportedSuffix } from '@ecad/core';
import type {
  CsvDialect,
  EcadResult,
  Language,
  TranslationTable,
  TranslationTableRow,
  WriteTranslationXlsx,
  XlsxCell,
  XlsxColumn,
} from '@ecad/core';
import { serializeCsv } from '../csv';
import { writeXlsx } from '../xlsx/write';
import { protect } from './csvGuard';
import { ScopeNames, SheetName, sourceHeader } from './names';

function headers(table: TranslationTable, language: Language): string[] {
  return [
    TranslationColumns.scope[language],
    sourceHeader(language, table.source),
    TranslationColumns.usage[language],
    ...table.targets,
    ...table.targets.map((t) => `${t}${TranslationExportedSuffix}`),
  ];
}

/** Zellen einer Zeile als Text; ohne Stand beim Export ist es der jetzige. */
function cells(table: TranslationTable, row: TranslationTableRow, language: Language): string[] {
  const exported = row.exported ?? row.texts;
  return [
    ScopeNames[row.scope][language],
    row.source,
    String(row.usageCount),
    ...table.targets.map((t) => row.texts[t] ?? ''),
    ...table.targets.map((t) => exported[t] ?? ''),
  ];
}

export const writeTranslationXlsx: WriteTranslationXlsx = (table, language, deflateRaw) => {
  const count = table.targets.length;
  const columns: XlsxColumn[] = headers(table, language).map((header, c) => {
    if (c === 0) return { header, width: 20 };
    if (c === 1) return { header, width: 60 };
    if (c === 2) return { header, width: 12 };
    return c < 3 + count
      ? { header, width: 60, editable: true }
      : { header, width: 60, hidden: true };
  });
  const rows = table.rows.map((row) =>
    cells(table, row, language).map((value, c): XlsxCell => {
      if (value === '') return null;
      return { kind: c === 2 ? 'number' : 'text', value };
    }),
  );
  return writeXlsx([{ name: SheetName[language], columns, rows }], deflateRaw);
};

/**
 * Wie die XLSX-Datei als CSV. Was eine Tabellenkalkulation als Formel, Zahl oder Datum läse, bekommt ein
 * `'` davor; der Leser entfernt es wieder.
 */
export function writeTranslationCsv(
  table: TranslationTable,
  language: Language,
  dialect: CsvDialect = 'excelDe',
): EcadResult<Uint8Array> {
  return serializeCsv(
    {
      header: headers(table, language),
      rows: table.rows.map((row) =>
        cells(table, row, language).map((value, c) => (c === 2 ? value : protect(value))),
      ),
    },
    dialect,
  );
}
