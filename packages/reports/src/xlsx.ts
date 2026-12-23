import type {
  AnyReportKind,
  ReportRow,
  ReportTable,
  ReportTableToXlsx,
  XlsxCell,
} from '@ecad/core';
import { reportText } from './catalog';
import { reportTableToCsv } from './csv';
import { splitLongRows } from './split';

/**
 * Spalten, die eine Menge, eine Länge oder einen Geldbetrag zeigen. Nur sie werden Zahlenzellen;
 * Positionen, Blattnummern, Querschnitte, Prozentwerte und Kennzeichen bleiben Text.
 */
const numberColumns: Partial<Record<AnyReportKind, readonly string[]>> = {
  billOfMaterials: ['quantity', 'unitPrice', 'totalPrice'],
  plcAddressOverview: ['channelCount', 'usedCount', 'freeCount'],
  cabinetWiringList: ['estimatedLength'],
  cabinetLabelList: ['quantity'],
  cabinetDuctList: ['length', 'wireCount'],
};

/** Formatierte Zahl der Berichte: ohne Tausendertrennzeichen, Komma oder Punkt. */
const NumberText = /^-?\d+(?:[.,]\d+)?$/;

/** Breite in Zeichen: längster Inhalt plus Rand, begrenzt. */
const MinWidth = 8;
const MaxWidth = 60;

/** Blattname nach den Excel-Regeln; bleibt nichts übrig, gilt der Katalogtitel der Berichtsart. */
function sheetName(table: ReportTable): string {
  const clean = (text: string): string => {
    const cut = text
      .replace(/[[\]:*?/\\\p{Cc}]/gu, ' ')
      .trim()
      .slice(0, 31)
      .replace(/[\uD800-\uDBFF]$/, '');
    return cut.replace(/^[' ]+|[' ]+$/g, '');
  };
  const name = clean(table.title);
  // „History“ ist in Excel reserviert.
  return name === '' || name.toLowerCase() === 'history'
    ? clean(reportText(table.language, `titles.${table.kind}`))
    : name;
}

/**
 * `ReportTableToXlsx` (ADR 0053): ein Blatt mit denselben Spalten und Zeilen wie die CSV. Eine Zahlenzelle
 * übernimmt den formatierten Zelltext (nur Dezimalkomma → Punkt), es wird nicht neu gerechnet. Zahl nur,
 * wenn `ReportRow.values` an der Stelle eine Zahl oder einen Geldbetrag liefert.
 */
export const reportTableToXlsx: ReportTableToXlsx = (table) => {
  const split = splitLongRows(table);
  const csv = reportTableToCsv(split);
  const sources: readonly ReportRow[] = split.groups.flatMap((g) => g.rows);
  const numeric = table.columns.map((c) => numberColumns[table.kind]?.includes(c.key) === true);
  const rows = csv.rows.map((cells, r) =>
    cells.map((text, c): XlsxCell => {
      if (text === '') return null;
      const value = sources[r]?.values?.[c];
      const isNumber =
        numeric[c] === true &&
        (typeof value === 'number' || (typeof value === 'object' && value !== null)) &&
        NumberText.test(text);
      return isNumber
        ? { kind: 'number', value: text.replace(',', '.') }
        : { kind: 'text', value: text };
    }),
  );
  return {
    name: sheetName(table),
    columns: csv.header.map((header, c) => {
      const longest = csv.rows.reduce(
        (max, row) => Math.max(max, row[c]?.length ?? 0),
        header.length,
      );
      return { header, width: Math.min(MaxWidth, Math.max(MinWidth, longest + 2)) };
    }),
    rows,
  };
};
