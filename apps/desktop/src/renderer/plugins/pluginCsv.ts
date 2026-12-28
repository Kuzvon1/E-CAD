/** Tabelle eines Plugins für den CSV-Export: Der Inhalt ist fremd, also immer mit Formelschutz. */
import {
  CsvDialectDefinitions,
  type CsvDialect,
  type CsvTable,
  type PluginTable,
} from '@ecad/core/contracts';

/** Wie io `guardFormula`: So beginnende Zellen läse ein Tabellenprogramm als Formel. */
const FormulaStart = /^[=+\-@\t\r]/;
const guard = (cell: string): string => (FormulaStart.test(cell) ? `'${cell}` : cell);

export function pluginCsvTable(table: PluginTable, dialect: CsvDialect): CsvTable {
  // Dialekte mit eigenem Schutz setzt der Schreiber selbst; doppelt wäre ein sichtbares Hochkomma.
  const cells = CsvDialectDefinitions[dialect].formulaGuard
    ? (row: readonly string[]) => row
    : (row: readonly string[]) => row.map(guard);
  return { header: cells(table.columns), rows: table.rows.map((r) => cells(r.cells)) };
}
