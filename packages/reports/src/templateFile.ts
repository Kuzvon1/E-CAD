import {
  ecadError,
  err,
  ok,
  parseRevisionLineSource,
  ReportFilterOperators,
  ReportSortDirections,
  ReportTemplateFileFormat,
  ReportTemplateFileVersion,
  ReportTemplateLimits,
  TitleBlockFieldSources,
} from '@ecad/core';
import type {
  AnyReportKind,
  CoverSheetFieldDefinition,
  CoverSheetLayout,
  ReportFilterOperator,
  ReportFilterRule,
  ReportSortDirection,
  ReportSortKey,
  ReportTemplateBody,
  ReportTemplateColumn,
  ReportTemplateFile,
  TitleBlockFieldSource,
  ValidateReportTemplateFile,
} from '@ecad/core';
import { getBuiltinReportTemplate } from './builtinTemplates';
import { ReportTemplateCapabilities } from './capabilities';
import { reportColumnKeysOf } from './templateTypes';

const allKinds = Object.keys(ReportTemplateCapabilities) as AnyReportKind[];
const maxColumnWidth = 100_000;

class Invalid extends Error {
  constructor(
    readonly reason: string,
    readonly field: string,
  ) {
    super(`${reason} (${field})`);
  }
}

type Rec = Readonly<Record<string, unknown>>;

const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

function record(v: unknown, field: string): Rec {
  if (!isRecord(v)) throw new Invalid('notAnObject', field);
  return v;
}

function text(v: unknown, field: string, maxLength: number): string {
  if (typeof v !== 'string') throw new Invalid('notAString', field);
  if (v.length > maxLength) throw new Invalid('tooLong', field);
  return v;
}

function array(v: unknown, field: string, maxLength: number): readonly unknown[] {
  if (!Array.isArray(v)) throw new Invalid('notAnArray', field);
  if (v.length > maxLength) throw new Invalid('tooMany', field);
  return v as readonly unknown[];
}

/** Entfernt unbekannte Felder (ADR 0023: beim Import entfernen und melden). */
function known(r: Rec, allowed: readonly string[], field: string, warnings: string[]): void {
  for (const key of Object.keys(r)) {
    if (!allowed.includes(key)) warnings.push(`Unbekanntes Feld „${field}.${key}“ entfernt.`);
  }
}

function isFieldSource(source: string): source is TitleBlockFieldSource {
  if ((TitleBlockFieldSources as readonly string[]).includes(source)) return true;
  if (parseRevisionLineSource(source) !== null) return true;
  return /^(?:project\.property|page\.field)\.[^\s.][^\s]{0,99}$/.test(source);
}

function parseColumns(
  raw: unknown,
  kind: AnyReportKind,
  warnings: string[],
): ReportTemplateColumn[] {
  const keys = reportColumnKeysOf(kind);
  const out: ReportTemplateColumn[] = [];
  const seen = new Set<string>();
  array(raw, 'template.columns', ReportTemplateLimits.maxColumns).forEach((item, i) => {
    const field = `template.columns[${i}]`;
    const r = record(item, field);
    known(r, ['key', 'visible', 'width', 'header'], field, warnings);
    const key = text(r['key'], `${field}.key`, 100);
    if (!keys.includes(key)) {
      warnings.push(`Unbekannte Spalte „${key}“ entfernt.`);
      return;
    }
    if (seen.has(key)) {
      warnings.push(`Spalte „${key}“ mehrfach angegeben, Wiederholung entfernt.`);
      return;
    }
    seen.add(key);
    if (typeof r['visible'] !== 'boolean') throw new Invalid('notABoolean', `${field}.visible`);
    const width = r['width'] ?? null;
    if (
      width !== null &&
      (typeof width !== 'number' || !Number.isInteger(width) || width < 1 || width > maxColumnWidth)
    ) {
      throw new Invalid('invalidWidth', `${field}.width`);
    }
    const header =
      r['header'] === undefined
        ? ''
        : text(r['header'], `${field}.header`, ReportTemplateLimits.headerMaxLength);
    out.push({ key, visible: r['visible'], width, header });
  });
  return out;
}

function parseSort(raw: unknown, kind: AnyReportKind, warnings: string[]): ReportSortKey[] {
  const sortable = ReportTemplateCapabilities[kind].sortable;
  const out: ReportSortKey[] = [];
  array(raw, 'template.sort', ReportTemplateLimits.maxSortKeys).forEach((item, i) => {
    const field = `template.sort[${i}]`;
    const r = record(item, field);
    known(r, ['column', 'direction'], field, warnings);
    const column = text(r['column'], `${field}.column`, 100);
    const direction = r['direction'];
    if (!(ReportSortDirections as readonly unknown[]).includes(direction)) {
      throw new Invalid('invalidDirection', `${field}.direction`);
    }
    if (!sortable.includes(column)) {
      warnings.push(
        `Sortierung nach „${column}“ ist für diesen Bericht nicht möglich und wurde entfernt.`,
      );
      return;
    }
    out.push({ column, direction: direction as ReportSortDirection });
  });
  return out;
}

function parseFilters(raw: unknown, kind: AnyReportKind, warnings: string[]): ReportFilterRule[] {
  const keys = reportColumnKeysOf(kind);
  const out: ReportFilterRule[] = [];
  array(raw, 'template.filters', ReportTemplateLimits.maxFilters).forEach((item, i) => {
    const field = `template.filters[${i}]`;
    const r = record(item, field);
    known(r, ['column', 'operator', 'value'], field, warnings);
    const column = text(r['column'], `${field}.column`, 100);
    const operator = r['operator'];
    if (!(ReportFilterOperators as readonly unknown[]).includes(operator)) {
      throw new Invalid('invalidOperator', `${field}.operator`);
    }
    const value = text(
      r['value'] ?? '',
      `${field}.value`,
      ReportTemplateLimits.filterValueMaxLength,
    );
    if (!keys.includes(column)) {
      warnings.push(`Filter auf unbekannte Spalte „${column}“ entfernt.`);
      return;
    }
    const op = operator as ReportFilterOperator;
    out.push({ column, operator: op, value: op === 'isEmpty' || op === 'isNotEmpty' ? '' : value });
  });
  return out;
}

function parseCoverSheet(raw: unknown, warnings: string[]): CoverSheetLayout {
  const r = record(raw, 'template.coverSheet');
  known(r, ['fields', 'topPermille'], 'template.coverSheet', warnings);
  const top = r['topPermille'];
  if (typeof top !== 'number' || !Number.isInteger(top) || top < 0 || top > 1000) {
    throw new Invalid('invalidPosition', 'template.coverSheet.topPermille');
  }
  const fields: CoverSheetFieldDefinition[] = [];
  array(r['fields'], 'template.coverSheet.fields', ReportTemplateLimits.maxCoverFields).forEach(
    (item, i) => {
      const field = `template.coverSheet.fields[${i}]`;
      const f = record(item, field);
      known(f, ['source', 'label', 'emphasis'], field, warnings);
      const source = text(f['source'], `${field}.source`, 200);
      const label = text(
        f['label'] ?? '',
        `${field}.label`,
        ReportTemplateLimits.coverLabelMaxLength,
      );
      const emphasis = f['emphasis'];
      if (emphasis !== 'title' && emphasis !== 'normal') {
        throw new Invalid('invalidEmphasis', `${field}.emphasis`);
      }
      if (!isFieldSource(source)) {
        warnings.push(`Deckblattfeld mit unbekannter Quelle „${source}“ entfernt.`);
        return;
      }
      fields.push({ source, label, emphasis });
    },
  );
  return { fields, topPermille: top };
}

function parseBody(raw: unknown, warnings: string[]): ReportTemplateBody {
  const r = record(raw, 'template');
  known(
    r,
    [
      'reportKind',
      'columns',
      'sort',
      'groupBy',
      'filters',
      'sums',
      'newPagePerGroup',
      'options',
      'coverSheet',
    ],
    'template',
    warnings,
  );
  const reportKind = r['reportKind'];
  if (typeof reportKind !== 'string' || !(allKinds as string[]).includes(reportKind)) {
    throw new Invalid('unknownReportKind', 'template.reportKind');
  }
  const kind = reportKind as AnyReportKind;
  const capability = ReportTemplateCapabilities[kind];
  const columns = parseColumns(r['columns'], kind, warnings);
  if (kind !== 'coverSheet' && !columns.some((c) => c.visible)) {
    throw new Invalid('noVisibleColumns', 'template.columns');
  }
  const sort = parseSort(r['sort'] ?? [], kind, warnings);
  let groupBy: string | null = null;
  const rawGroup = r['groupBy'] ?? null;
  if (rawGroup !== null) {
    const g = text(rawGroup, 'template.groupBy', 100);
    if (capability.groupable.includes(g)) groupBy = g;
    else
      warnings.push(
        `Gruppierung nach „${g}“ ist für diesen Bericht nicht möglich und wurde entfernt.`,
      );
  }
  const filters = parseFilters(r['filters'] ?? [], kind, warnings);
  const sums: string[] = [];
  array(r['sums'] ?? [], 'template.sums', ReportTemplateLimits.maxColumns).forEach((item, i) => {
    const key = text(item, `template.sums[${i}]`, 100);
    if (!capability.summable.includes(key)) {
      warnings.push(`Summe über „${key}“ ist für diesen Bericht nicht möglich und wurde entfernt.`);
    } else if (!sums.includes(key)) {
      sums.push(key);
    }
  });
  const newPagePerGroup = r['newPagePerGroup'] ?? false;
  if (typeof newPagePerGroup !== 'boolean')
    throw new Invalid('notABoolean', 'template.newPagePerGroup');
  const options: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(record(r['options'] ?? {}, 'template.options'))) {
    if (
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))
    ) {
      if (key.length > 100) throw new Invalid('tooLong', 'template.options');
      Object.defineProperty(options, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    } else {
      warnings.push(`Option „${key}“ mit ungültigem Wert entfernt.`);
    }
  }
  let coverSheet: CoverSheetLayout | null = null;
  if (kind === 'coverSheet') {
    if (r['coverSheet'] === null || r['coverSheet'] === undefined) {
      warnings.push('Deckblatt ohne Layout: Standardlayout eingesetzt.');
      coverSheet = getBuiltinReportTemplate('coverSheet', 'de').coverSheet;
    } else {
      coverSheet = parseCoverSheet(r['coverSheet'], warnings);
    }
  } else if (r['coverSheet'] !== null && r['coverSheet'] !== undefined) {
    warnings.push('Deckblatt-Layout in einem Bericht ohne Deckblatt entfernt.');
  }
  return {
    reportKind: kind,
    columns,
    sort,
    groupBy,
    filters,
    sums,
    newPagePerGroup,
    options,
    coverSheet,
  };
}

/**
 * `ValidateReportTemplateFile` (ADR 0036/0023): Format und Version streng, Grenzen aus
 * `ReportTemplateLimits`; unbekannte Felder und unbekannte bzw. unzulässige Spalten-, Sortier-, Filter-,
 * Gruppen- und Summenschlüssel werden mit Warnung entfernt. Fehler: `INVALID_TEMPLATE_FILE`
 * (`params.reason`, `params.field`, `detail` englisch). Wirft nur bei Programmfehlern.
 */
export const validateReportTemplateFile: ValidateReportTemplateFile = (payload) => {
  const warnings: string[] = [];
  try {
    const r = record(payload, 'file');
    if (r['format'] !== ReportTemplateFileFormat) throw new Invalid('invalidFormat', 'file.format');
    const version = r['version'];
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
      throw new Invalid('invalidVersion', 'file.version');
    }
    if (version > ReportTemplateFileVersion)
      throw new Invalid('unsupportedVersion', 'file.version');
    known(r, ['format', 'version', 'name', 'description', 'template'], 'file', warnings);
    const name = text(r['name'], 'file.name', 200);
    if (!new RegExp(ReportTemplateLimits.namePattern, 's').test(name)) {
      throw new Invalid('invalidName', 'file.name');
    }
    const description = text(
      r['description'] ?? '',
      'file.description',
      ReportTemplateLimits.descriptionMaxLength,
    );
    const template = parseBody(r['template'], warnings);
    const file: ReportTemplateFile = {
      format: ReportTemplateFileFormat,
      version: ReportTemplateFileVersion,
      name,
      description,
      template,
    };
    return ok({ file, warnings });
  } catch (e) {
    if (e instanceof Invalid) {
      return err(
        ecadError(
          'INVALID_TEMPLATE_FILE',
          { reason: e.reason, field: e.field },
          `invalid report template file: ${e.reason} (${e.field})`,
        ),
      );
    }
    throw e;
  }
};
