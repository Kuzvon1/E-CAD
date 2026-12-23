import type { CsvTable } from '@ecad/core';
import type { ReportTable } from '@ecad/core';
import { splitLongRows } from './split';

/**
 * Tabelle → flache CSV-Tabelle (`ReportTableToCsv`): Kopfzeile aus den Spaltenköpfen, danach alle Zeilen
 * aller Gruppen in Reihenfolge (Gruppenspalte steht schon in jeder Zeile, Warnzeilen enthalten).
 * Zu lange Zellen stehen auf Folgezeilen (`splitLongRows`). Summenzeilen (Vorlagenstufe) sind enthalten. Serialisierung (Dialekt, BOM, Formelschutz) macht io `serializeCsv`.
 * Wirft, wenn eine Zeile nicht so lang ist wie der Kopf (Programmierfehler im Formatierer).
 */
export function reportTableToCsv(table: ReportTable): CsvTable {
  const header = table.columns.map((c) => c.header);
  const rows: (readonly string[])[] = [];
  for (const group of splitLongRows(table).groups) {
    for (const row of group.rows) {
      if (row.cells.length !== header.length) {
        throw new Error(
          `reportTableToCsv: Zeile mit ${row.cells.length} Zellen, erwartet ${header.length} (Gruppe ${group.key})`,
        );
      }
      rows.push([...row.cells]);
    }
  }
  return { header, rows };
}
