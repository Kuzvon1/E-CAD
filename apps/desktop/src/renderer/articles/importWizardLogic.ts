import { proposeArticleImportMapping } from '@ecad/io';
import {
  ArticleImportFields,
  type ArticleImportField,
  type ArticleImportMapping,
  type ArticleImportRowError,
  type ArticleImportSheetPreview,
  type Language,
  type TabularCell,
  type TabularSheet,
} from '@ecad/core/contracts';

/** Spaltenbuchstabe wie in Tabellenprogrammen (0 → A, 26 → AA). */
export function columnLetter(index: number): string {
  let s = '';
  let n = index + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function cellText(cell: TabularCell | null | undefined): string {
  return cell === null || cell === undefined ? '' : cell.value.trim();
}

export interface ColumnChoice {
  readonly value: number;
  /** `A – Hersteller` (Kopftext, wenn eine Kopfzeile gewählt ist). */
  readonly label: string;
}

/** Auswahl der Spalten für die Zuordnung. */
export function columnChoices(
  sheet: ArticleImportSheetPreview,
  headerRow: number,
): readonly ColumnChoice[] {
  const header = headerRow > 0 ? sheet.rows[headerRow - 1] : undefined;
  return Array.from({ length: sheet.columnCount }, (_, i) => {
    const head = cellText(header?.[i]);
    return { value: i, label: head === '' ? columnLetter(i) : `${columnLetter(i)} – ${head}` };
  });
}

/** Die Vorschauzeilen eines Blatts als Tabellenmodell (Vorschlag der Zuordnung läuft in io). */
export function sheetAsTabular(sheet: ArticleImportSheetPreview): TabularSheet {
  return { name: sheet.name, rows: sheet.rows, columnCount: sheet.columnCount };
}

/** Zuordnungsvorschlag für ein anderes Blatt (aus den Vorschauzeilen, io `proposeArticleImportMapping`). */
export function proposeForSheet(
  sheet: ArticleImportSheetPreview,
  sheetIndex: number,
  language: Language,
  keep?: Pick<ArticleImportMapping, 'mode'>,
): ArticleImportMapping {
  const proposed = proposeArticleImportMapping(sheetAsTabular(sheet), language);
  return { ...proposed, sheetIndex, ...(keep === undefined ? {} : { mode: keep.mode }) };
}

/** Zielfeld einer Spalte zuordnen (`null` = Zuordnung entfernen). Je Spalte höchstens ein Zielfeld. */
export function setColumn(
  mapping: ArticleImportMapping,
  field: ArticleImportField,
  column: number | null,
): ArticleImportMapping {
  const columns: Partial<Record<ArticleImportField, number>> = {};
  for (const f of ArticleImportFields) {
    const current = mapping.columns[f];
    if (f === field) continue;
    if (current !== undefined && current !== column) columns[f] = current;
  }
  if (column !== null) columns[field] = column;
  return { ...mapping, columns };
}

/** Erste Datenzeile folgt der Kopfzeile, sobald diese wandert. */
export function setHeaderRow(
  mapping: ArticleImportMapping,
  headerRow: number,
): ArticleImportMapping {
  const row = Math.max(0, Math.floor(headerRow));
  return {
    ...mapping,
    headerRow: row,
    firstDataRow: Math.max(mapping.firstDataRow, row + 1, 1),
  };
}

/** Pflicht: Bestellnummer; Hersteller aus Spalte oder Vorgabe. */
export function mappingReady(mapping: ArticleImportMapping): boolean {
  return (
    mapping.columns.orderNumber !== undefined &&
    (mapping.columns.manufacturer !== undefined || mapping.defaults.manufacturer.trim() !== '') &&
    mapping.firstDataRow > mapping.headerRow
  );
}

export function errorFieldKey(error: ArticleImportRowError): string | null {
  return error.field === null ? null : `articles.import.field.${error.field}`;
}

export const ImportErrorReasonKeyPrefix = 'articles.import.errorReason';

/** Gleiche Zuordnung (für die Vorschau-Entprellung: nur bei echter Änderung neu berechnen). */
export function sameMapping(a: ArticleImportMapping, b: ArticleImportMapping): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
