import { BomGroupings } from '@ecad/core/contracts';
import type {
  AnyReportKind,
  Language,
  ReportFilterRule,
  ReportSortKey,
  ReportTemplateBody,
  ReportTemplateCapability,
  ReportTemplateColumn,
} from '@ecad/core/contracts';
import { ReportTemplateCapabilities, reportColumnKeysOf, reportText } from '@ecad/reports';
import { ReportTemplateLimits } from '@ecad/core/contracts';

/**
 * Reine Bearbeitungsschritte des Vorlagen-Editors (keine Oberfläche): jede Funktion liefert eine neue
 * Vorlage, die Grenzen aus `ReportTemplateLimits` bleiben gewahrt.
 */

/** Möglichkeiten der Art; bei der Stückliste ist die Gruppierung des Modells (Ort, Funktion) zusätzlich erlaubt. */
export function capabilityOf(kind: AnyReportKind): ReportTemplateCapability {
  const base = ReportTemplateCapabilities[kind];
  if (kind !== 'billOfMaterials') return base;
  const groupable = [...new Set([...BomGroupings.filter((g) => g !== 'none'), ...base.groupable])];
  return { ...base, groupable };
}

/** Vollständige Spaltenliste: vorhandene in Vorlagenreihenfolge, fehlende ausgeblendet am Ende. */
export function normalizeColumns(template: ReportTemplateBody): ReportTemplateBody {
  const known = reportColumnKeysOf(template.reportKind);
  const present = template.columns.filter((c) => known.includes(c.key));
  const missing = known
    .filter((k) => !present.some((c) => c.key === k))
    .map((key): ReportTemplateColumn => ({ key, visible: false, width: null, header: '' }));
  return { ...template, columns: [...present, ...missing] };
}

function mapColumn(
  template: ReportTemplateBody,
  key: string,
  fn: (column: ReportTemplateColumn) => ReportTemplateColumn,
): ReportTemplateBody {
  return { ...template, columns: template.columns.map((c) => (c.key === key ? fn(c) : c)) };
}

export function setColumnVisible(
  template: ReportTemplateBody,
  key: string,
  visible: boolean,
): ReportTemplateBody {
  return mapColumn(template, key, (c) => ({ ...c, visible }));
}

/** Spalte um `delta` Stellen verschieben (begrenzt auf die Liste). */
export function moveColumn(
  template: ReportTemplateBody,
  key: string,
  delta: number,
): ReportTemplateBody {
  const index = template.columns.findIndex((c) => c.key === key);
  const target = Math.max(0, Math.min(template.columns.length - 1, index + delta));
  if (index < 0 || target === index) return template;
  const columns = [...template.columns];
  const [column] = columns.splice(index, 1);
  if (column === undefined) return template;
  columns.splice(target, 0, column);
  return { ...template, columns };
}

/** Breite in mm (Eingabetext, Dezimalkomma erlaubt); '' = Vorgabe. `null` bei ungültiger Eingabe. */
export function widthFromMm(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed.replace(',', '.'));
  if (!Number.isFinite(value) || value < 5 || value > 1000) return undefined;
  return Math.round(value * 100);
}

export function widthToMm(width: number | null): string {
  return width === null ? '' : String(width / 100);
}

export function setColumnWidth(
  template: ReportTemplateBody,
  key: string,
  width: number | null,
): ReportTemplateBody {
  return mapColumn(template, key, (c) => ({ ...c, width }));
}

export function setColumnHeader(
  template: ReportTemplateBody,
  key: string,
  header: string,
): ReportTemplateBody {
  return mapColumn(template, key, (c) => ({
    ...c,
    header: header.slice(0, ReportTemplateLimits.headerMaxLength),
  }));
}

export function addSortKey(template: ReportTemplateBody, column: string): ReportTemplateBody {
  if (
    template.sort.some((s) => s.column === column) ||
    template.sort.length >= ReportTemplateLimits.maxSortKeys
  ) {
    return template;
  }
  return { ...template, sort: [...template.sort, { column, direction: 'asc' }] };
}

export function updateSortKey(
  template: ReportTemplateBody,
  index: number,
  patch: Partial<ReportSortKey>,
): ReportTemplateBody {
  return { ...template, sort: template.sort.map((s, i) => (i === index ? { ...s, ...patch } : s)) };
}

export function removeSortKey(template: ReportTemplateBody, index: number): ReportTemplateBody {
  return { ...template, sort: template.sort.filter((_, i) => i !== index) };
}

/**
 * Gruppierung wählen. Die Stückliste gruppiert im Modell (`options.grouping`, auch Ort/Funktion); bei den
 * übrigen Arten gilt `groupBy`.
 */
export function setGroupBy(
  template: ReportTemplateBody,
  groupBy: string | null,
): ReportTemplateBody {
  if (template.reportKind !== 'billOfMaterials') return { ...template, groupBy };
  return {
    ...template,
    groupBy: null,
    options: { ...template.options, grouping: groupBy ?? 'none' },
  };
}

/** Gewählte Gruppierung (Stückliste: `options.grouping`). */
export function groupingOf(template: ReportTemplateBody): string | null {
  if (template.reportKind !== 'billOfMaterials') return template.groupBy;
  const g = template.options['grouping'];
  if (typeof g === 'string' && g !== 'none') return g;
  return template.groupBy;
}

export function addFilter(template: ReportTemplateBody): ReportTemplateBody {
  if (template.filters.length >= ReportTemplateLimits.maxFilters) return template;
  const column = template.columns.find((c) => c.visible)?.key ?? template.columns[0]?.key ?? '';
  const rule: ReportFilterRule = { column, operator: 'equals', value: '' };
  return { ...template, filters: [...template.filters, rule] };
}

export function updateFilter(
  template: ReportTemplateBody,
  index: number,
  patch: Partial<ReportFilterRule>,
): ReportTemplateBody {
  return {
    ...template,
    filters: template.filters.map((f, i) => {
      if (i !== index) return f;
      const next = { ...f, ...patch };
      const noValue = next.operator === 'isEmpty' || next.operator === 'isNotEmpty';
      return {
        ...next,
        value: noValue ? '' : next.value.slice(0, ReportTemplateLimits.filterValueMaxLength),
      };
    }),
  };
}

export function removeFilter(template: ReportTemplateBody, index: number): ReportTemplateBody {
  return { ...template, filters: template.filters.filter((_, i) => i !== index) };
}

export function toggleSum(template: ReportTemplateBody, column: string): ReportTemplateBody {
  const sums = template.sums.includes(column)
    ? template.sums.filter((s) => s !== column)
    : [...template.sums, column];
  return { ...template, sums };
}

export function setOption(
  template: ReportTemplateBody,
  key: string,
  value: string | number | boolean,
): ReportTemplateBody {
  return { ...template, options: { ...template.options, [key]: value } };
}

/**
 * Stand der Vorlage prüfen; liefert die Schlüssel der Fehlertexte (`reportTemplates.errors.<key>`) oder
 * `null`, wenn gültig.
 */
export function templateError(template: ReportTemplateBody, name: string): string | null {
  if (!new RegExp(ReportTemplateLimits.namePattern).test(name)) return 'name';
  if (!template.columns.some((c) => c.visible) && template.reportKind !== 'coverSheet') {
    return 'noColumns';
  }
  return null;
}

/** Vorlagen sind gleich (für „geändert“-Anzeige). */
export function sameTemplate(a: ReportTemplateBody, b: ReportTemplateBody): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Spaltenname wie im Bericht (Katalog von `@ecad/reports`); ohne Eintrag der Schlüssel. */
export function reportColumnLabel(language: Language, kind: AnyReportKind, column: string): string {
  const key = `columns.${kind}.${column}`;
  const text = reportText(language, key);
  return text === key ? column : text;
}
