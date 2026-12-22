/** Beschriftungsmappe schreiben (Contract `WriteLabelWorkbook`, ADR 0053). */
import type { LabelEntry, WriteLabelWorkbook, XlsxCell, XlsxColumn } from '@ecad/core';
import { LabelColumns, LabelEntryKinds, LabelSheetNames } from '@ecad/core';
import { writeXlsx } from '../xlsx/write';

const Layout: readonly (Omit<XlsxColumn, 'header'> & { key: keyof typeof LabelColumns })[] = [
  { key: 'designation', width: 28 },
  { key: 'info', width: 36 },
  { key: 'text', width: 60, editable: true },
  { key: 'id', width: 38, hidden: true },
  { key: 'exported', width: 60, hidden: true },
];

const cell = (value: string): XlsxCell => (value === '' ? null : { kind: 'text', value });

export const writeLabelWorkbook: WriteLabelWorkbook = (model, language, deflateRaw) => {
  const row = (entry: LabelEntry): XlsxCell[] => [
    cell(entry.designation),
    cell(entry.info),
    cell(entry.text),
    cell(entry.id),
    cell(entry.text),
  ];
  return writeXlsx(
    LabelEntryKinds.map((kind) => ({
      name: LabelSheetNames[kind][language],
      columns: Layout.map(({ key, ...column }) => ({
        header: LabelColumns[key][language],
        ...column,
      })),
      rows: model.entries.filter((e) => e.kind === kind).map(row),
    })),
    deflateRaw,
  );
};
