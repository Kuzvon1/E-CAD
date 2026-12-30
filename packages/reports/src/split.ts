import { CsvLimits, XlsxWriteLimits } from '@ecad/core';
import type { ReportRow, ReportTable } from '@ecad/core';
import { ReportGroupColumnKeys } from './capabilities';
import { reportText } from './catalog';

/**
 * Längster Zelltext einer Berichtszeile (ADR 0053). CSV, XLSX und PDF lehnen längere Zellen ab (die
 * PDF-Grenze in io ist dieselbe Zahl wie die beiden hier).
 */
export const ReportMaxCellLength = Math.min(XlsxWriteLimits.maxCellLength, CsvLimits.maxCellLength);

/** Trennstellen der Aufzählungen: `, ` (`joinList`) und `; ` (Bemerkungen). */
const Separators = [', ', '; '] as const;

/**
 * Text in Stücke bis `max` Zeichen teilen. Geteilt wird nach dem letzten passenden Trennzeichen (es
 * bleibt am Ende des Stücks, das Leerzeichen entfällt); ohne Trennstelle hart, aber nie in einem
 * Ersatzpaar.
 */
function splitText(text: string, max: number): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (text.length - start > max) {
    const window = text.slice(start, start + max + 1);
    const at = Math.max(...Separators.map((s) => window.lastIndexOf(s)));
    if (at >= 0) {
      chunks.push(window.slice(0, at + 1));
      start += at + 2;
    } else {
      const high = /[\uD800-\uDBFF]/.test(window.charAt(max - 1));
      const cut = high ? max - 1 : max;
      chunks.push(window.slice(0, cut));
      start += cut;
    }
  }
  chunks.push(text.slice(start));
  return chunks;
}

/** Kennzeichnung einer Folgezeile: „Fortsetzung Pos. 3“, ohne Positionsnummer „Fortsetzung“. */
export function continuationMarker(table: ReportTable, row: ReportRow): string {
  const position = table.columns.findIndex((c) => c.key === 'position');
  const item = row.cells[position] ?? '';
  return item === ''
    ? reportText(table.language, 'values.continuation')
    : reportText(table.language, 'values.continuationOfItem', { item });
}

/**
 * Zeile mit zu langen Zellen auf Folgezeilen verteilen. Folgezeilen tragen nur die Gruppe, die
 * Fortsetzungen und eine Kennzeichnung, also keine Mengen und Preise.
 */
function splitRow(table: ReportTable, row: ReportRow): ReportRow[] {
  if (row.cells.every((cell) => cell.length <= ReportMaxCellLength)) return [row];
  const keys = table.columns.map((c) => c.key);
  const group = keys.indexOf(ReportGroupColumnKeys[table.kind] ?? '');
  const position = keys.indexOf('position');
  const marker = continuationMarker(table, row);
  const isFree = (i: number): boolean =>
    i !== group && (row.cells[i] ?? '').length <= ReportMaxCellLength;
  const markerColumn =
    position >= 0 && isFree(position) ? position : keys.findIndex((_, i) => isFree(i));
  // Ohne freie Spalte steht die Kennzeichnung vor dem Text.
  const prefix = markerColumn < 0 ? `${marker}: ` : '';

  const chunks = row.cells.map((cell) =>
    cell.length <= ReportMaxCellLength
      ? [cell]
      : splitText(cell, ReportMaxCellLength - prefix.length),
  );
  const count = Math.max(...chunks.map((c) => c.length));
  return Array.from({ length: count }, (_, n): ReportRow => {
    if (n === 0) {
      const cells = chunks.map((c) => c[0] ?? '');
      // Geteilte Zellen sind Text, die übrigen Rohwerte bleiben.
      const values = row.values?.map((v, i) =>
        (chunks[i]?.length ?? 1) > 1 ? (cells[i] ?? '') : v,
      );
      return values === undefined ? { ...row, cells } : { ...row, cells, values };
    }
    const cells = chunks.map((c, i) => {
      if (c.length === 1) {
        if (i === markerColumn) return marker;
        return i === group ? (c[0] ?? '') : '';
      }
      const part = c[n];
      return part === undefined ? '' : `${prefix}${part}`;
    });
    // M15: Eine Folgezeile springt nur dort, wo der geteilte Text der Zelle weitergeht.
    const targets = row.targets?.map((t, i) => (chunks[i]?.[n] === undefined ? null : t));
    return targets === undefined
      ? { ...row, cells, values: cells }
      : { ...row, cells, values: cells, targets };
  });
}

/**
 * Zu lange Textzellen auf Folgezeilen direkt darunter fortsetzen (ADR 0053). Ohne solche Zellen kommt
 * dieselbe Tabelle zurück.
 */
export function splitLongRows(table: ReportTable): ReportTable {
  const tooLong = table.groups.some((g) =>
    g.rows.some((r) => r.cells.some((cell) => cell.length > ReportMaxCellLength)),
  );
  if (!tooLong) return table;
  return {
    ...table,
    groups: table.groups.map((g) => ({ ...g, rows: g.rows.flatMap((r) => splitRow(table, r)) })),
  };
}
