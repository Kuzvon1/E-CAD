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
