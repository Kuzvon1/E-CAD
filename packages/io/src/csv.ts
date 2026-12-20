import type { CsvDialect, CsvTable, EcadError, EcadResult, SerializeCsv } from '@ecad/core';
import { CsvDialectDefinitions, CsvDialects, CsvLimits, ecadError, err, ok } from '@ecad/core';
import { utf8Length, writeUtf8 } from './bytes';

/**
 * CSV-Serialisierung (ADR 0033, Contract `SerializeCsv`). Dialekt `excelDe` (Standard): `;`, UTF-8 mit
 * BOM, CRLF, Formelschutz; `rfc4180`: `,`, ohne BOM, CRLF, kein Formelschutz. Das Dezimaltrennzeichen
 * kommt schon formatiert aus der Berichtstabelle (io ändert Zellinhalte nur durch Formelschutz/Quoting).
 */

/** Zeichen, die am Zellanfang eine Formel einleiten können (Formelschutz). */
const FormulaStarts = new Set(['=', '+', '-', '@', '\t', '\r']);

function csvError(
  reason: string,
  params: Record<string, string | number>,
  detail: string,
): EcadError {
  return ecadError('VALIDATION_FAILED', { reason, ...params }, detail);
}

/** Formelschutz: vorangestelltes Hochkomma, wenn die Zelle mit `= + - @`, Tab oder CR beginnt. */
export function guardFormula(cell: string): string {
  return cell.length > 0 && FormulaStarts.has(cell.charAt(0)) ? `'${cell}` : cell;
}

/** Quoting nach RFC 4180 (Trennzeichen, `"`, CR, LF, führende/abschließende Leerzeichen). */
export function quoteCsvField(cell: string, separator: string): string {
  const needs =
    cell.includes(separator) ||
    cell.includes('"') ||
    cell.includes('\r') ||
    cell.includes('\n') ||
    cell.startsWith(' ') ||
    cell.endsWith(' ');
  return needs ? `"${cell.replace(/"/g, '""')}"` : cell;
}

/** Prüft Form und Grenzen einer Tabelle (gemeinsam für `serializeCsv` und den IPC-Validator). */
export function checkCsvTable(table: CsvTable): EcadError | null {
  const columns = table.header.length;
  if (columns === 0) return csvError('emptyHeader', {}, 'CSV header must have at least one column');
  if (columns > CsvLimits.maxColumns) {
    return csvError(
      'tooManyColumns',
      { columns, max: CsvLimits.maxColumns },
      `CSV has ${columns} columns (max ${CsvLimits.maxColumns})`,
    );
  }
  if (table.rows.length > CsvLimits.maxRows) {
    return csvError(
      'tooManyRows',
      { rows: table.rows.length, max: CsvLimits.maxRows },
      `CSV has ${table.rows.length} rows (max ${CsvLimits.maxRows})`,
    );
  }
  const checkCells = (cells: readonly string[], row: number): EcadError | null => {
    if (cells.length !== columns) {
      return csvError(
        'rowLength',
        { row, cells: cells.length, columns },
        `CSV row ${row} has ${cells.length} cells, header has ${columns}`,
      );
    }
    for (let c = 0; c < cells.length; c++) {
      const cell = cells[c];
      if (typeof cell !== 'string') {
        return csvError(
          'cellNotString',
          { row, column: c },
          `CSV cell ${row}/${c} is not a string`,
        );
      }
      if (cell.length > CsvLimits.maxCellLength) {
        return csvError(
          'cellTooLong',
          { row, column: c, max: CsvLimits.maxCellLength },
          `CSV cell ${row}/${c} has ${cell.length} characters (max ${CsvLimits.maxCellLength})`,
        );
      }
    }
    return null;
  };
  // Zeile 0 = Kopfzeile, Datenzeilen ab 1 (wie in der Datei).
  const headerError = checkCells(table.header, 0);
  if (headerError) return headerError;
  for (let r = 0; r < table.rows.length; r++) {
    const row = table.rows[r];
    if (!Array.isArray(row)) {
      return csvError('rowNotArray', { row: r + 1 }, `CSV row ${r + 1} is not an array`);
    }
    const e = checkCells(row as readonly string[], r + 1);
    if (e) return e;
  }
  return null;
}

export const serializeCsv: SerializeCsv = (
  table: CsvTable,
  dialect: CsvDialect,
): EcadResult<Uint8Array> => {
  if (!(CsvDialects as readonly string[]).includes(dialect)) {
    return err(
      csvError(
        'unknownDialect',
        { dialect: typeof dialect === 'string' ? dialect : '?' },
        'Unknown CSV dialect',
      ),
    );
  }
  const def = CsvDialectDefinitions[dialect];
  const problem = checkCsvTable(table);
  if (problem) return err(problem);

  const lines: string[] = [];
  const line = (cells: readonly string[]): string =>
    cells
      .map((cell) => quoteCsvField(def.formulaGuard ? guardFormula(cell) : cell, def.separator))
      .join(def.separator) + def.lineEnding;
  lines.push(line(table.header));
  for (const row of table.rows) lines.push(line(row));

  let size = def.byteOrderMark ? 3 : 0;
  for (const l of lines) {
    size += utf8Length(l);
    if (size > CsvLimits.maxBytes) {
      return err(
        csvError(
          'tooLarge',
          { max: CsvLimits.maxBytes },
          `CSV exceeds ${CsvLimits.maxBytes} bytes`,
        ),
      );
    }
  }
  const out = new Uint8Array(size);
  let p = 0;
  if (def.byteOrderMark) {
    out[0] = 0xef;
    out[1] = 0xbb;
    out[2] = 0xbf;
    p = 3;
  }
  for (const l of lines) p = writeUtf8(l, out, p);
  return ok(out);
};
