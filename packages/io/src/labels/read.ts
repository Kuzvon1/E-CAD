/** Beschriftungsmappe lesen (Contract `ReadLabelWorkbook`): ganz oder gar nicht, nie eine Ausnahme. */
import type {
  LabelColumn,
  LabelEntryKind,
  LabelFileEntry,
  LabelImportProblem,
  LabelProblemCode,
  ReadLabelWorkbook,
  TabularCell,
  TabularSheet,
} from '@ecad/core';
import { LabelColumns, LabelEntryKinds, LabelSheetNames } from '@ecad/core';
import { readXlsxSheets } from '../import/xlsx';

const MaxProblems = 200;
/** Form einer `EntityId` (UUID, kleingeschrieben oder nicht). */
const IdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ohne diese Spalten lässt sich ein Blatt nicht einlesen. */
const Required: readonly LabelColumn[] = ['text', 'id', 'exported'];

type Language = 'de' | 'en';
const Languages: readonly Language[] = ['de', 'en'];

/** Blattname → Art und Sprache. */
function sheetKind(name: string): { kind: LabelEntryKind; language: Language } | null {
  const wanted = name.trim().toLowerCase();
  for (const kind of LabelEntryKinds) {
    for (const language of Languages) {
      if (LabelSheetNames[kind][language].toLowerCase() === wanted) return { kind, language };
    }
  }
  return null;
}

function columnsOf(sheet: TabularSheet): Map<LabelColumn, number> {
  const found = new Map<LabelColumn, number>();
  (sheet.rows[0] ?? []).forEach((cell, index) => {
    const header = cell?.value.trim().toLowerCase();
    for (const key of Object.keys(LabelColumns) as LabelColumn[]) {
      const names = LabelColumns[key];
      if (
        !found.has(key) &&
        (header === names.de.toLowerCase() || header === names.en.toLowerCase())
      ) {
        found.set(key, index);
      }
    }
  });
  return found;
}

/** Zelle als Text. Zahlen in kürzester Schreibung (Excel speichert `0.1` sonst mit allen Stellen). */
function textOf(cell: TabularCell | null | undefined, language: Language): string {
  if (cell === null || cell === undefined) return '';
  switch (cell.kind) {
    case 'number':
      return /^-?\d+$/.test(cell.value) ? cell.value : String(Number(cell.value));
    case 'boolean':
      if (language === 'de') return cell.value === '1' ? 'WAHR' : 'FALSCH';
      return cell.value === '1' ? 'TRUE' : 'FALSE';
    default:
      // Zeilenenden wie in XML üblich vereinheitlichen, sonst sähe jede Zeile geändert aus.
      return cell.value.replaceAll('\r\n', '\n');
  }
}

class Problems {
  readonly list: LabelImportProblem[] = [];

  add(
    code: LabelProblemCode,
    sheet: string | null = null,
    row: number | null = null,
    params: LabelImportProblem['params'] = {},
  ): void {
    if (this.list.length < MaxProblems) this.list.push({ code, sheet, row, params });
  }
}

export const readLabelWorkbook: ReadLabelWorkbook = (bytes, inflateRaw) => {
  const problems = new Problems();
  const failed = () => ({ ok: false as const, problems: problems.list });

  const missingValues = new Set<string>();
  const cellKey = (sheet: string, row: number, col: number): string =>
    JSON.stringify([sheet, row, col]);
  const workbook = readXlsxSheets(bytes, inflateRaw, true, (sheet, row, col) => {
    missingValues.add(cellKey(sheet, row, col));
  });
  if (!workbook.ok) {
    const reason = String(workbook.error.params?.['reason'] ?? 'unreadable');
    problems.add(reason === 'fileTooLarge' ? 'fileTooLarge' : 'unreadable', null, null, { reason });
    return failed();
  }
  // Ein wegen seiner Größe übersprungenes Blatt darf nicht still fehlen.
  for (const warning of workbook.value.warnings) {
    const sheet = String(warning.params['sheet'] ?? '');
    if (warning.code === 'sheetSkipped' && sheetKind(sheet) !== null) {
      problems.add('unreadable', sheet, null, { reason: String(warning.params['reason']) });
    }
  }

  const entries: LabelFileEntry[] = [];
  const seen = new Map<string, { sheet: string; row: number }>();
  let labelSheets = 0;
  for (const sheet of workbook.value.sheets) {
    const kind = sheetKind(sheet.name);
    if (kind === null) continue;
    const columns = columnsOf(sheet);
    // Gleicher Name, aber keine der Spalten: ein fremdes Blatt.
    if (!Required.some((key) => columns.has(key))) continue;
    labelSheets++;
    const missing = Required.filter((key) => !columns.has(key));
    if (missing.length > 0) {
      for (const key of missing) {
        problems.add('missingColumn', sheet.name, 1, { column: LabelColumns[key][kind.language] });
      }
      continue;
    }
    for (let r = 1; r < sheet.rows.length; r++) {
      const cells = sheet.rows[r] ?? [];
      const read = (key: LabelColumn): string => {
        const index = columns.get(key);
        return index === undefined ? '' : textOf(cells[index], kind.language);
      };
      const designation = read('designation');
      const text = read('text');
      const exported = read('exported');
      const id = read('id').trim();
      if (id === '' && text === '' && exported === '' && designation === '') continue;
      const row = r + 1;
      if (!IdPattern.test(id)) {
        problems.add('invalidId', sheet.name, row, { id: id.slice(0, 80) });
        continue;
      }
      const key = id.toLowerCase();
      const first = seen.get(key);
      if (first !== undefined) {
        problems.add('duplicateId', sheet.name, row, {
          id,
          firstSheet: first.sheet,
          firstRow: first.row,
        });
        continue;
      }
      seen.set(key, { sheet: sheet.name, row });
      // Sonst würde aus der Zelle ein leerer Text oder `#NAME?` im Projekt.
      const unusable = (['text', 'exported'] as const)
        .map((column) => {
          const col = columns.get(column) ?? -1;
          if (cells[col]?.kind === 'error') return 'errorValue';
          return missingValues.has(cellKey(sheet.name, row, col)) ? 'formulaWithoutValue' : null;
        })
        .find((code) => code !== null);
      if (unusable) {
        problems.add(unusable, sheet.name, row);
        continue;
      }
      entries.push({
        kind: kind.kind,
        id: key,
        designation,
        text,
        exported,
        sheet: sheet.name,
        row,
      });
    }
  }
  if (labelSheets === 0 && problems.list.length === 0) problems.add('noLabelSheet');
  return problems.list.length > 0 ? failed() : { ok: true, entries };
};
