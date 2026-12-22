import type { PlcImportItem, PlcImportPlan, PlcImportProblem } from '@ecad/core/contracts';

/** Reine Aufbereitung der Importvorschau und der Fehlerliste (ohne React). */

export type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string;

export interface PlcImportSections {
  readonly added: readonly PlcImportItem[];
  readonly updated: readonly PlcImportItem[];
  /** `skip` und `conflict`: wird nicht übernommen, mit Grund. */
  readonly skipped: readonly PlcImportItem[];
  readonly missing: readonly PlcImportItem[];
}

export function importSections(plan: PlcImportPlan): PlcImportSections {
  const of = (...actions: readonly PlcImportItem['action'][]) =>
    plan.items.filter((item) => actions.includes(item.action));
  return {
    added: of('add'),
    updated: of('update'),
    skipped: of('skip', 'conflict'),
    missing: of('missingInFile'),
  };
}

/** Eine Zeile der Vorschau: ein Eintrag oder mehrere Kanäle einer Baugruppe. */
export interface PlcImportRow {
  readonly item: PlcImportItem;
  /** Kanalnamen, wenn die Zeile mehrere Kanäle zusammenfasst, sonst `null`. */
  readonly channels: readonly string[] | null;
}

/**
 * Fasst aufeinanderfolgende Kanäle derselben Baugruppe (ohne Feldänderungen, gleicher Grund) zu einer Zeile
 * zusammen; so bleibt die Liste auch bei vielen Kanälen lesbar. `item.label` ist dann die Baugruppe.
 */
export function importRows(items: readonly PlcImportItem[]): readonly PlcImportRow[] {
  const rows: PlcImportRow[] = [];
  for (const item of items) {
    const split = item.entity === 'channel' && item.changes.length === 0;
    const at = split ? item.label.lastIndexOf(':') : -1;
    if (at < 0) {
      rows.push({ item, channels: null });
      continue;
    }
    const module = item.label.slice(0, at);
    const name = item.label.slice(at + 1);
    const last = rows.at(-1);
    if (
      last !== undefined &&
      last.channels !== null &&
      last.item.label === module &&
      last.item.action === item.action &&
      last.item.reason === item.reason
    ) {
      rows[rows.length - 1] = { item: last.item, channels: [...last.channels, name] };
    } else {
      rows.push({ item: { ...item, label: module }, channels: [name] });
    }
  }
  return rows;
}

/**
 * Fehler oder Hinweis als Satz mit Fundstelle. CSV nennt Zeile und Spalte, AutomationML (`row = null`) das
 * Element und Attribut.
 */
export function problemText(t: Translate, problem: PlcImportProblem): string {
  const { row, params } = problem;
  const message = t(`plc.import.problems.${problem.code}`, {
    defaultValue: t('plc.import.problems.unreadable'),
    ...params,
    field: params['column'] ?? params['attribute'] ?? params['field'] ?? '',
    value: params['value'] ?? '',
    module: params['module'] ?? '',
    version: params['version'] ?? '',
    column: params['column'] ?? '',
    attribute: params['attribute'] ?? '',
  });
  const first =
    params['firstRow'] === undefined
      ? ''
      : ` ${t('plc.import.firstRow', { row: params['firstRow'] })}`;
  const location =
    row !== null
      ? t('plc.import.atRow', { row })
      : params['element'] === undefined
        ? ''
        : t('plc.import.atElement', { element: params['element'] });
  return `${location === '' ? '' : `${location}: `}${message}${first}`;
}
