import { formatDesignation } from '@ecad/core';
import {
  PlcLimits,
  type DesignationStyle,
  type PlcApcModel,
  type PlcExchangeModel,
  type PlcImportItem,
  type PlcImportPlan,
  type PlcImportProblem,
  type PlcImportResponse,
} from '@ecad/core/contracts';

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

/** Gelesene Datei, gleich geformt für CSV und beide AutomationML-Profile. */
export type PlcReadFile =
  | { readonly ok: false; readonly problems: readonly PlcImportProblem[] }
  | {
      readonly ok: true;
      readonly profile: 'csv' | 'ecadStudio';
      readonly model: PlcExchangeModel;
      readonly warnings: readonly PlcImportProblem[];
    }
  | {
      readonly ok: true;
      readonly profile: 'arApc';
      readonly model: PlcApcModel;
      readonly warnings: readonly PlcImportProblem[];
    };

export function readPlcResponse(response: PlcImportResponse): PlcReadFile {
  if (response.format === 'csv') {
    const { outcome } = response;
    return outcome.ok ? { ok: true, profile: 'csv', ...outcome.value } : outcome;
  }
  const { outcome } = response;
  if (!outcome.ok) return outcome;
  const { value } = outcome;
  return value.profile === 'arApc'
    ? { ok: true, profile: value.profile, ...value.result }
    : { ok: true, profile: value.profile, ...value.result };
}

/**
 * Bezüge (wie in der Vorschau) der Baugruppen, deren Kennzeichen nicht in der Datei steht: `resolvePlcApc` hat
 * es neu vergeben (oder über den Platz gefunden; dann ist die Baugruppe nicht neu). Die Baugruppen beider
 * Modelle stehen je Station in derselben Reihenfolge; ohne gültigen Platz übernimmt core sie nicht.
 */
export function newDesignationLabels(
  file: PlcApcModel,
  resolved: PlcExchangeModel,
  style: DesignationStyle,
): ReadonlySet<string> {
  const labels = new Set<string>();
  file.devices.forEach((device, i) => {
    const taken = device.modules.filter(
      (m) => m.slot !== null && m.slot <= PlcLimits.maxSlot && m.rack <= PlcLimits.maxRack,
    );
    resolved.stations[i]?.modules.forEach((module, j) => {
      const source = taken[j];
      if (source === undefined) return;
      const { functionCodes, locationCodes, productCode } = module.designation;
      const name = source.name.trim();
      const inFile =
        source.productDesignation?.trim().replace(/^-/, '') === productCode ||
        (/^[=+-]/.test(name) && name.endsWith(`-${productCode}`));
      if (inFile) return;
      const chain = [
        ...functionCodes.map((code) => ({ aspect: 'function' as const, code })),
        ...locationCodes.map((code) => ({ aspect: 'location' as const, code })),
      ];
      labels.add(`${formatDesignation(chain, style)}-${productCode}`);
    });
  });
  return labels;
}
