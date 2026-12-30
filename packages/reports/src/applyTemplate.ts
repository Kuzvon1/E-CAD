import { naturalCompareDesignation } from '@ecad/core';
import { isTextRow } from './table';
import type {
  ReportCellValue,
  ReportColumn,
  ReportFilterRule,
  ReportSortKey,
  ReportTemplateBody,
} from '@ecad/core';
import { ReportGroupColumnKeys, ReportTemplateCapabilities } from './capabilities';
import { reportValueKindOf, ReportValueScales, type ReportValueKind } from './capabilities';
import { reportText } from './catalog';
import { formatMoney, formatScaledBig } from './format';
import type { ReportGroup, ReportRow, ReportTable } from '@ecad/core';
import { drain, sortSteps, type Steps } from './steps';

export interface ApplyReportTemplateOptions {
  /** Dezimaltrennzeichen der Summenzellen; fehlt es, gilt es nach Sprache (de `,`, en `.`). */
  readonly decimalSeparator?: ',' | '.' | undefined;
}

// ---------------------------------------------------------------------------
// Werte
// ---------------------------------------------------------------------------

/** Einfache Faltung A–Z/Ä/Ö/Ü (kein Locale, ADR 0036). */
export function foldReportText(text: string): string {
  return text.replace(/[A-ZÄÖÜ]/g, (c) => c.toLowerCase());
}

/** Dezimalzahl mit Punkt oder Komma → ganzzahlig mit Teiler `scale` (überzählige Stellen abgeschnitten). */
export function parseScaledNumber(text: string, scale: number): bigint | null {
  const m = /^([+-]?)(\d+)(?:[.,](\d*))?$/.exec(text.trim());
  if (m === null) return null;
  const digits = String(scale).length - 1;
  const fraction = (m[3] ?? '').slice(0, digits).padEnd(digits, '0');
  const value = BigInt(`${m[2] ?? '0'}${fraction}`);
  return m[1] === '-' ? -value : value;
}

function numberOf(value: ReportCellValue | undefined): bigint | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value) : null;
  if (typeof value === 'object' && value !== null) {
    return Number.isSafeInteger(value.amount) ? BigInt(value.amount) : null;
  }
  return null;
}

interface Cell {
  readonly text: string;
  readonly value: ReportCellValue | undefined;
}

function cellOf(row: ReportRow, index: number): Cell {
  const raw = row.values?.[index];
  return { text: row.cells[index] ?? '', value: raw === null ? undefined : raw };
}

// ---------------------------------------------------------------------------
// Filter
// ---------------------------------------------------------------------------

function matchesRule(cell: Cell, rule: ReportFilterRule, valueKind: ReportValueKind): boolean {
  const text = typeof cell.value === 'string' ? cell.value : cell.text;
  switch (rule.operator) {
    case 'isEmpty':
      return text === '';
    case 'isNotEmpty':
      return text !== '';
    case 'contains':
      return foldReportText(text).includes(foldReportText(rule.value));
    case 'notContains':
      return !foldReportText(text).includes(foldReportText(rule.value));
    case 'startsWith':
      return foldReportText(text).startsWith(foldReportText(rule.value));
    case 'equals':
    case 'notEquals': {
      const same = isEqual(cell, text, rule.value, valueKind);
      return rule.operator === 'equals' ? same : !same;
    }
    case 'greaterThan':
    case 'lessThan': {
      const scale = ReportValueScales[valueKind === 'text' ? 'money' : valueKind];
      const left = numberOf(cell.value) ?? parseScaledNumber(text, scale);
      const right = parseScaledNumber(rule.value, scale);
      if (left === null || right === null) return false;
      return rule.operator === 'greaterThan' ? left > right : left < right;
    }
  }
}

function isEqual(cell: Cell, text: string, wanted: string, valueKind: ReportValueKind): boolean {
  const numeric = numberOf(cell.value);
  if (valueKind !== 'text' && numeric !== null) {
    const right = parseScaledNumber(wanted, ReportValueScales[valueKind]);
    if (right !== null) return numeric === right;
  }
  return foldReportText(text) === foldReportText(wanted);
}

// ---------------------------------------------------------------------------
// Sortierung
// ---------------------------------------------------------------------------

interface SortCell {
  readonly empty: boolean;
  readonly number: bigint | null;
  readonly currency: string;
  readonly text: string;
}

function sortCell(cell: Cell): SortCell {
  const number = numberOf(cell.value);
  const currency = typeof cell.value === 'object' && cell.value !== null ? cell.value.currency : '';
  const text = typeof cell.value === 'string' ? cell.value : cell.text;
  return { empty: number === null && text === '', number, currency, text };
}

function compareSortCells(a: SortCell, b: SortCell): number {
  if (a.number !== null && b.number !== null) {
    if (a.number !== b.number) return a.number < b.number ? -1 : 1;
    return a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0;
  }
  return naturalCompareDesignation(a.text, b.text);
}

function* sortRows(
  rows: readonly ReportRow[],
  keys: readonly { readonly index: number; readonly descending: boolean }[],
): Steps<ReportRow[]> {
  if (keys.length === 0) return [...rows];
  const decorated = rows.map((row, order) => ({
    row,
    order,
    cells: keys.map((k) => sortCell(cellOf(row, k.index))),
  }));
  const sorted = yield* sortSteps(decorated, (x, y) => {
    for (let i = 0; i < keys.length; i++) {
      const a = x.cells[i];
      const b = y.cells[i];
      if (a === undefined || b === undefined) continue;
      // Leere Werte stehen immer am Ende, unabhängig von der Richtung.
      if (a.empty !== b.empty) return a.empty ? 1 : -1;
      if (a.empty) continue;
      const c = compareSortCells(a, b);
      if (c !== 0) return keys[i]?.descending === true ? -c : c;
    }
    return x.order - y.order;
  });
  return sorted.map((d) => d.row);
}

// ---------------------------------------------------------------------------
// Summen
// ---------------------------------------------------------------------------

interface SumState {
  /** Je Spaltenindex (Originalspalten) Summe der Nicht-Geld-Werte. */
  readonly plain: Map<number, bigint>;
  /** Je Spaltenindex je Währung. */
  readonly money: Map<number, Map<string, bigint>>;
  rows: number;
}

const newSumState = (): SumState => ({ plain: new Map(), money: new Map(), rows: 0 });

function addToSums(
  state: SumState,
  row: ReportRow,
  summed: readonly { readonly index: number; readonly valueKind: ReportValueKind }[],
): void {
  state.rows++;
  for (const col of summed) {
    const raw = row.values?.[col.index];
    if (col.valueKind === 'money') {
      if (typeof raw !== 'object' || raw === null || !Number.isSafeInteger(raw.amount)) continue;
      const perCurrency = state.money.get(col.index) ?? new Map<string, bigint>();
      perCurrency.set(raw.currency, (perCurrency.get(raw.currency) ?? 0n) + BigInt(raw.amount));
      state.money.set(col.index, perCurrency);
    } else {
      const n = numberOf(raw);
      if (n !== null) state.plain.set(col.index, (state.plain.get(col.index) ?? 0n) + n);
    }
  }
}

function mergeSums(into: SumState, from: SumState): void {
  into.rows += from.rows;
  for (const [index, value] of from.plain) {
    into.plain.set(index, (into.plain.get(index) ?? 0n) + value);
  }
  for (const [index, perCurrency] of from.money) {
    const target = into.money.get(index) ?? new Map<string, bigint>();
    for (const [currency, value] of perCurrency) {
      target.set(currency, (target.get(currency) ?? 0n) + value);
    }
    into.money.set(index, target);
  }
}

/** Zeilen je Schritt. */
const RowsPerStep = 200;

// ---------------------------------------------------------------------------
// Anwenden
// ---------------------------------------------------------------------------

/**
 * `ApplyReportTemplate` (ADR 0036), rein und deterministisch. Reihenfolge: Filter → Gruppierung →
 * stabile Sortierung je Gruppe → Spaltenauswahl/-reihenfolge/-breite/-kopf → Summenzeilen.
 * - Filter wirken auf Daten- und Zubehörzeilen; Warnzeilen bleiben immer.
 * - Gruppierung (`groupBy`): Zeilen aller Gruppen nach dem Zelltext der Spalte neu gruppiert (Gruppen
 *   natürlich nach Schlüssel, leerer Schlüssel zuletzt als „Ohne Zuordnung“). Warnzeilen wandern in die
 *   Gruppe gleichen Schlüssels, sonst in eine Gruppe „Hinweise“ am Ende. Ohne `groupBy` bleiben die Gruppen
 *   des Modells.
 * - Sortierung: natürlich/codepunktbasiert bzw. numerisch nach `values`, leere Werte zuletzt, Warnzeilen am
 *   Gruppenende. Unbekannte Schlüssel werden übersprungen (die Dateiprüfung meldet sie).
 * - Spalten: nur sichtbare Spalten der Vorlage in deren Reihenfolge; unbekannte Schlüssel werden
 *   ignoriert; bleibt keine übrig, gelten alle Spalten. Der Text einer Warnzeile wandert in die erste
 *   sichtbare Spalte außerhalb der Gruppenspalte (nie stiller Verlust).
 * - Summen (`sums`, nur summierbare und sichtbare Spalten): je Gruppe eine Zeile (`kind 'sum'`, Geld je
 *   Währung eine Zeile) NACH den Warnzeilen (so schreibt es das handgeschriebene T2-Golden), bei mehr als
 *   einer Gruppe mit Daten zusätzlich die Gesamtsumme am Ende der letzten Gruppe (Gruppenspalte leer). Das Etikett steht in der ersten sichtbaren Spalte außerhalb der
 *   Gruppenspalte, die nicht summiert wird.
 * Mit der Standardvorlage einer M5-Art ist das Ergebnis gleich der Eingabe.
 */
export function applyReportTemplate(
  table: ReportTable,
  template: ReportTemplateBody,
  options: ApplyReportTemplateOptions = {},
): ReportTable {
  return drain(applyReportTemplateSteps(table, template, options));
}

/** `applyReportTemplate` in Schritten (ADR 0076), mit demselben Ergebnis. */
export function* applyReportTemplateSteps(
  table: ReportTable,
  template: ReportTemplateBody,
  options: ApplyReportTemplateOptions = {},
): Steps<ReportTable> {
  if (template.reportKind !== table.kind) {
    throw new RangeError(
      `applyReportTemplate: Vorlage für ${template.reportKind} auf Tabelle ${table.kind}`,
    );
  }
  const { language } = table;
  const separator = options.decimalSeparator ?? (language === 'de' ? ',' : '.');
  const kind = table.kind;
  const index = new Map(table.columns.map((c, i) => [c.key, i] as const));
  const groupColumnKey = ReportGroupColumnKeys[kind];
  const capability = ReportTemplateCapabilities[kind];

  // 1. Filter
  const rules = template.filters.flatMap((rule) => {
    const i = index.get(rule.column);
    return i === undefined
      ? []
      : [{ rule, index: i, valueKind: reportValueKindOf(kind, rule.column) }];
  });
  const filtered: ReportGroup[] = [];
  for (const group of table.groups) {
    const rows: ReportRow[] = [];
    for (const [i, row] of group.rows.entries()) {
      if (i % RowsPerStep === 0) yield;
      const keep =
        isTextRow(row) ||
        (row.kind !== 'sum' &&
          rules.every((r) => matchesRule(cellOf(row, r.index), r.rule, r.valueKind)));
      if (keep) rows.push(row);
    }
    filtered.push({ ...group, rows });
  }
  let groups = rules.length === 0 ? filtered : filtered.filter((g) => g.rows.length > 0);

  // 2. Gruppierung
  const groupIndex = template.groupBy === null ? undefined : index.get(template.groupBy);
  if (groupIndex !== undefined && capability.groupable.includes(template.groupBy ?? '')) {
    groups = regroup(groups, groupIndex, language);
  }

  // 3. Sortierung je Gruppe
  const sortKeys = template.sort.flatMap((k: ReportSortKey) => {
    const i = index.get(k.column);
    return i === undefined || !capability.sortable.includes(k.column)
      ? []
      : [{ index: i, descending: k.direction === 'desc' }];
  });
  const inOrder: ReportGroup[] = [];
  for (const group of groups) {
    yield;
    const data = group.rows.filter((r) => !isTextRow(r));
    const warnings = group.rows.filter(isTextRow);
    const sorted = yield* sortRows(data, sortKeys);
    for (const warning of warnings) sorted.push(warning);
    inOrder.push({ ...group, rows: sorted });
  }
  groups = inOrder;

  // 4. Spalten
  const seen = new Set<string>();
  const chosen = template.columns.flatMap((c) => {
    const i = index.get(c.key);
    if (i === undefined || !c.visible || seen.has(c.key)) return [];
    seen.add(c.key);
    return [{ index: i, template: c }];
  });
  const selection =
    chosen.length > 0
      ? chosen
      : table.columns.map((column, i) => ({
          index: i,
          template: { key: column.key, visible: true, width: null, header: '' },
        }));
  const columns: ReportColumn[] = selection.flatMap(({ index: i, template: t }) => {
    const original = table.columns[i];
    return original === undefined
      ? []
      : [
          {
            key: original.key,
            header: t.header !== '' ? t.header : original.header,
            align: original.align,
            width: t.width ?? original.width,
          },
        ];
  });
  const groupColumnIndex = groupColumnKey === null ? undefined : index.get(groupColumnKey);
  const groupColumnPosition = selection.findIndex((s) => s.index === groupColumnIndex);
  const textColumn = selection.findIndex((s) => s.index !== groupColumnIndex);

  // 5. Summen vorbereiten
  const summed = template.sums.flatMap((key) => {
    const i = index.get(key);
    return i !== undefined &&
      capability.summable.includes(key) &&
      selection.some((s) => s.index === i)
      ? [{ index: i, valueKind: reportValueKindOf(kind, key) }]
      : [];
  });
  const labelPosition = selection.findIndex(
    (s) => s.index !== groupColumnIndex && !summed.some((c) => c.index === s.index),
  );
  const total = newSumState();
  const withData = groups.filter((g) => g.rows.some((r) => !isTextRow(r))).length;

  const project = (row: ReportRow, group: ReportGroup): ReportRow => {
    const cells = selection.map((s) => row.cells[s.index] ?? '');
    const values =
      row.values === undefined ? undefined : selection.map((s) => row.values?.[s.index] ?? null);
    if (isTextRow(row)) {
      const text = row.cells.find((c, i) => c !== '' && i !== groupColumnIndex) ?? '';
      const out = selection.map((): string => '');
      if (groupColumnPosition >= 0)
        out[groupColumnPosition] = row.cells[groupColumnIndex ?? 0] ?? group.key;
      const target = textColumn >= 0 ? textColumn : 0;
      if (text !== '' && out.length > 0) out[target] = text;
      return { kind: row.kind, cells: out };
    }
    const out: ReportRow =
      values === undefined ? { kind: row.kind, cells } : { kind: row.kind, cells, values };
    // M15: Sprungziele folgen der Spaltenauswahl.
    const targets = row.targets;
    return targets === undefined
      ? out
      : { ...out, targets: selection.map((s) => targets[s.index] ?? null) };
  };

  const sumRows = (
    state: SumState,
    label: 'group' | 'total',
    group: ReportGroup | null,
  ): ReportRow[] => {
    if (summed.length === 0 || state.rows === 0) return [];
    const currencies = [...new Set([...state.money.values()].flatMap((m) => [...m.keys()]))].sort();
    const count = Math.max(1, currencies.length);
    const rows: ReportRow[] = [];
    for (let r = 0; r < count; r++) {
      const currency = currencies[r];
      const cells = selection.map((): string => '');
      const values: ReportCellValue[] = selection.map(() => null);
      const found = { any: false };
      selection.forEach((s, position) => {
        const column = summed.find((c) => c.index === s.index);
        if (column === undefined) return;
        if (column.valueKind === 'money') {
          const amount =
            currency === undefined ? undefined : state.money.get(s.index)?.get(currency);
          if (amount === undefined || currency === undefined) return;
          cells[position] = formatMoney(amount, separator);
          values[position] = { amount: Number(amount), currency };
          found.any = true;
        } else if (r === 0) {
          const sum = state.plain.get(s.index);
          if (sum === undefined) return;
          cells[position] =
            column.valueKind === 'integer'
              ? String(sum)
              : formatScaledBig(sum, ReportValueScales[column.valueKind], separator);
          values[position] = Number(sum);
          found.any = true;
        }
      });
      if (!found.any) continue;
      const key = currency === undefined ? `sums.${label}` : `sums.${label}Currency`;
      const text = reportText(language, key, currency === undefined ? {} : { currency });
      const at = labelPosition >= 0 ? labelPosition : 0;
      cells[at] = text;
      values[at] = text;
      if (group !== null && groupColumnPosition >= 0 && groupColumnPosition !== at) {
        cells[groupColumnPosition] = group.key;
        values[groupColumnPosition] = group.key;
      }
      rows.push({ kind: 'sum', cells, values });
    }
    return rows;
  };

  const outGroups: ReportGroup[] = [];
  for (const group of groups) {
    const data = group.rows.filter((r) => !isTextRow(r));
    const warnings = group.rows.filter(isTextRow);
    const state = newSumState();
    const rows: ReportRow[] = [];
    for (const [i, row] of data.entries()) {
      if (i % RowsPerStep === 0) yield;
      addToSums(state, row, summed);
      rows.push(project(row, group));
    }
    for (const [i, row] of warnings.entries()) {
      if (i % RowsPerStep === 0) yield;
      rows.push(project(row, group));
    }
    for (const row of sumRows(state, 'group', group)) rows.push(row);
    mergeSums(total, state);
    outGroups.push({ ...group, rows });
  }
  const last = withData > 1 ? outGroups.pop() : undefined;
  if (last !== undefined) {
    outGroups.push({ ...last, rows: [...last.rows, ...sumRows(total, 'total', null)] });
  }
  return { ...table, columns, groups: outGroups };
}

function regroup(
  groups: readonly ReportGroup[],
  columnIndex: number,
  language: ReportTable['language'],
): ReportGroup[] {
  const buckets = new Map<string, ReportRow[]>();
  const warnings = new Map<string, ReportRow[]>();
  const stray: ReportRow[] = [];
  for (const group of groups) {
    for (const row of group.rows) {
      if (isTextRow(row)) continue;
      const key = row.cells[columnIndex] ?? '';
      const list = buckets.get(key) ?? [];
      list.push(row);
      buckets.set(key, list);
    }
  }
  for (const group of groups) {
    for (const row of group.rows) {
      if (!isTextRow(row)) continue;
      if (buckets.has(group.key)) {
        const list = warnings.get(group.key) ?? [];
        list.push(row);
        warnings.set(group.key, list);
      } else {
        stray.push(row);
      }
    }
  }
  const keys = [...buckets.keys()].sort((a, b) =>
    a === b ? 0 : a === '' ? 1 : b === '' ? -1 : naturalCompareDesignation(a, b),
  );
  const out: ReportGroup[] = keys.map((key) => ({
    key,
    title: key === '' ? reportText(language, 'groups.noGroup') : key,
    rows: [...(buckets.get(key) ?? []), ...(warnings.get(key) ?? [])],
  }));
  if (stray.length > 0) {
    const title = reportText(language, 'groups.hints');
    out.push({ key: title, title, rows: stray });
  }
  return out;
}
