import {
  ArticleAssignmentPurposes,
  ArticleLimits,
  ArticleOwnerKinds,
  ArticleQuantityModes,
  DefaultArticleSettings,
  type ArticleSettings,
} from '../contracts/articles';
import { ArticleReportColumnKeys } from '../contracts/articleModel';
import { ArticleReportKinds } from '../contracts/bom';
import { DeviceLimits } from '../contracts/device';
import { PageFormatIds, PageOrientations } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import { ReportColumnKeys, ReportKinds } from '../contracts/reports';
import {
  ReportDefinitionLimits,
  ReportFilterOperators,
  ReportSections,
  ReportSortDirections,
  ReportTemplateLimits,
  type ReportTemplate,
} from '../contracts/reportTemplates';
import { readArticleData } from '../articles/validateArticle';
import type { NormalizedSettings } from './crossReferenceSettings';
import {
  asRec,
  bool,
  checkKeys,
  fail,
  id,
  idOrNull,
  int,
  isRec,
  length,
  oneOf,
  str,
  validationResult,
} from './primitives';
import { normalizeGroup } from './terminalCableValidate';

/**
 * Entitätsvalidatoren M6 (ADR 0034–0036, 0038): Artikel, Zuordnung, Berichtsvorlage, Berichtsdefinition und
 * `ProjectSettings.articles`. Nur die Entität selbst (Wertebereiche, Muster, Enums, Grenzen); Referenzen,
 * Eindeutigkeiten und Zuordnungs-Invarianten prüft `articleReferences.ts` gegen den (End-)Zustand.
 */

const VariantPattern = new RegExp(ArticleLimits.variantPattern);
const TemplateNamePattern = new RegExp(ReportTemplateLimits.namePattern);
const DesignationPrefixPattern = new RegExp(ReportDefinitionLimits.designationPrefixPattern);
const OptionKeyPattern = new RegExp(ArticleLimits.propertyKeyPattern);

/** Höchster Wert von `ArticleAssignment.sortIndex` (Lücken erlaubt, wie `TerminalLimits.maxSortIndex`). */
export const ArticleAssignmentMaxSortIndex = 1_000_000_000;
/** Höchster Wert von `ReportDefinition.sortIndex`. */
export const ReportDefinitionMaxSortIndex = 1_000_000;
/** Höchstzahl Einträge in `ReportTemplateBody.options`. */
export const ReportTemplateMaxOptions = 50;

// --- Berichtsarten und Spaltenschlüssel (unabhängig davon, ob reports.ts schon integriert ist) -----

/** Alle bekannten Berichtsarten (M5 + M6, ohne Doppelte). */
export const KnownReportKinds: readonly string[] = [
  ...new Set<string>([...ReportKinds, ...ArticleReportKinds]),
];

/** Spaltenschlüssel je Berichtsart (M5 `ReportColumnKeys` + M6 `ArticleReportColumnKeys`). */
export function reportColumnKeysOf(kind: string): readonly string[] | undefined {
  const m5 = (ReportColumnKeys as Readonly<Record<string, readonly string[]>>)[kind];
  if (m5 !== undefined) return m5;
  return (ArticleReportColumnKeys as Readonly<Record<string, readonly string[]>>)[kind];
}

// --- Artikel -------------------------------------------------------------------------------------

export function checkArticle(value: unknown, field = 'article'): void {
  const r = asRec(value, field);
  id(r['id'], `${field}.id`);
  readArticleData(r, field, 'exact', ['id']);
}

// --- Zuordnung -----------------------------------------------------------------------------------

export function checkArticleAssignment(value: unknown, field = 'articleAssignment'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    ['id', 'articleId', 'owner', 'sortIndex', 'quantity', 'quantityMode', 'purpose', 'variant'],
    field,
  );
  id(r['id'], `${field}.id`);
  id(r['articleId'], `${field}.articleId`);
  const owner = asRec(r['owner'], `${field}.owner`);
  checkKeys(owner, ['kind', 'id'], `${field}.owner`);
  const ownerKind = oneOf(owner['kind'], ArticleOwnerKinds, `${field}.owner.kind`);
  id(owner['id'], `${field}.owner.id`);
  int(r['sortIndex'], `${field}.sortIndex`, 0, ArticleAssignmentMaxSortIndex);
  int(r['quantity'], `${field}.quantity`, 1, ArticleLimits.maxQuantity);
  const mode = oneOf(r['quantityMode'], ArticleQuantityModes, `${field}.quantityMode`);
  const purpose = oneOf(r['purpose'], ArticleAssignmentPurposes, `${field}.purpose`);
  const variant = r['variant'];
  if (typeof variant !== 'string') fail('notString', `${field}.variant`);
  if (variant !== '' && !VariantPattern.test(variant)) fail('invalidVariant', `${field}.variant`);
  if (purpose === 'endPlate' && ownerKind !== 'terminalType') {
    fail('purposeNotAllowed', `${field}.purpose`);
  }
  if (mode === 'perCableLength' && ownerKind !== 'device' && ownerKind !== 'cableType') {
    fail('quantityModeNotAllowed', `${field}.quantityMode`);
  }
}

// --- Berichtsvorlage -----------------------------------------------------------------------------

function knownKind(v: unknown, field: string): string {
  if (typeof v !== 'string' || !KnownReportKinds.includes(v)) fail('invalidEnum', field);
  return v;
}

function columnKey(v: unknown, keys: readonly string[], field: string): string {
  if (typeof v !== 'string' || !keys.includes(v)) fail('unknownColumn', field);
  return v;
}

function checkCoverSheet(value: unknown, field: string): void {
  const r = asRec(value, field);
  checkKeys(r, ['fields', 'topPermille'], field);
  const fields = r['fields'];
  if (!Array.isArray(fields)) fail('notArray', `${field}.fields`);
  if (fields.length > ReportTemplateLimits.maxCoverFields) fail('tooMany', `${field}.fields`);
  fields.forEach((f: unknown, i) => {
    const at = `${field}.fields[${String(i)}]`;
    const fr = asRec(f, at);
    checkKeys(fr, ['source', 'label', 'emphasis'], at);
    str(fr['source'], `${at}.source`, 100, 1);
    str(fr['label'], `${at}.label`, ReportTemplateLimits.coverLabelMaxLength);
    oneOf(fr['emphasis'], ['title', 'normal'] as const, `${at}.emphasis`);
  });
  int(r['topPermille'], `${field}.topPermille`, 0, 1_000);
}

/** Rumpf einer Vorlage (ohne `id`/`name`/`description`): Datei und Entität teilen sich diese Prüfung. */
export function checkReportTemplateBody(r: Readonly<Record<string, unknown>>, field: string): void {
  const kind = knownKind(r['reportKind'], `${field}.reportKind`);
  const keys = reportColumnKeysOf(kind) ?? [];

  const columns = r['columns'];
  if (!Array.isArray(columns)) fail('notArray', `${field}.columns`);
  if (columns.length > ReportTemplateLimits.maxColumns) fail('tooMany', `${field}.columns`);
  const seen = new Set<string>();
  columns.forEach((c: unknown, i) => {
    const at = `${field}.columns[${String(i)}]`;
    const cr = asRec(c, at);
    checkKeys(cr, ['key', 'visible', 'width', 'header'], at);
    const key = columnKey(cr['key'], keys, `${at}.key`);
    if (seen.has(key)) fail('duplicateColumn', `${at}.key`);
    seen.add(key);
    bool(cr['visible'], `${at}.visible`);
    if (cr['width'] !== null) length(cr['width'], `${at}.width`);
    str(cr['header'], `${at}.header`, ReportTemplateLimits.headerMaxLength);
  });

  const sort = r['sort'];
  if (!Array.isArray(sort)) fail('notArray', `${field}.sort`);
  if (sort.length > ReportTemplateLimits.maxSortKeys) fail('tooMany', `${field}.sort`);
  sort.forEach((s: unknown, i) => {
    const at = `${field}.sort[${String(i)}]`;
    const sr = asRec(s, at);
    checkKeys(sr, ['column', 'direction'], at);
    columnKey(sr['column'], keys, `${at}.column`);
    oneOf(sr['direction'], ReportSortDirections, `${at}.direction`);
  });

  if (r['groupBy'] !== null) columnKey(r['groupBy'], keys, `${field}.groupBy`);

  const filters = r['filters'];
  if (!Array.isArray(filters)) fail('notArray', `${field}.filters`);
  if (filters.length > ReportTemplateLimits.maxFilters) fail('tooMany', `${field}.filters`);
  filters.forEach((f: unknown, i) => {
    const at = `${field}.filters[${String(i)}]`;
    const fr = asRec(f, at);
    checkKeys(fr, ['column', 'operator', 'value'], at);
    columnKey(fr['column'], keys, `${at}.column`);
    oneOf(fr['operator'], ReportFilterOperators, `${at}.operator`);
    str(fr['value'], `${at}.value`, ReportTemplateLimits.filterValueMaxLength);
  });

  const sums = r['sums'];
  if (!Array.isArray(sums)) fail('notArray', `${field}.sums`);
  if (sums.length > ReportTemplateLimits.maxColumns) fail('tooMany', `${field}.sums`);
  const seenSums = new Set<string>();
  sums.forEach((s: unknown, i) => {
    const at = `${field}.sums[${String(i)}]`;
    const key = columnKey(s, keys, at);
    if (seenSums.has(key)) fail('duplicateColumn', at);
    seenSums.add(key);
  });

  bool(r['newPagePerGroup'], `${field}.newPagePerGroup`);

  const options = asRec(r['options'], `${field}.options`);
  const optionKeys = Object.keys(options);
  if (optionKeys.length > ReportTemplateMaxOptions) fail('tooMany', `${field}.options`);
  for (const k of optionKeys) {
    const at = `${field}.options.${k}`;
    if (!OptionKeyPattern.test(k)) fail('invalidKey', at);
    const v = options[k];
    if (typeof v === 'string') str(v, at, ReportTemplateLimits.filterValueMaxLength);
    else if (typeof v === 'number') {
      if (!Number.isFinite(v)) fail('notInteger', at);
    } else if (typeof v !== 'boolean') fail('invalidOption', at);
  }

  if (kind === 'coverSheet') {
    if (r['coverSheet'] === null) fail('missingCoverSheet', `${field}.coverSheet`);
    checkCoverSheet(r['coverSheet'], `${field}.coverSheet`);
  } else if (r['coverSheet'] !== null) {
    fail('coverSheetNotAllowed', `${field}.coverSheet`);
  }
}

const TemplateBodyKeys = [
  'reportKind',
  'columns',
  'sort',
  'groupBy',
  'filters',
  'sums',
  'newPagePerGroup',
  'options',
  'coverSheet',
] as const;

export function checkReportTemplate(value: unknown, field = 'reportTemplate'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'name', 'description', ...TemplateBodyKeys], field);
  id(r['id'], `${field}.id`);
  const name = str(r['name'], `${field}.name`, 64, 1);
  if (!TemplateNamePattern.test(name)) fail('invalidName', `${field}.name`);
  str(r['description'], `${field}.description`, ReportTemplateLimits.descriptionMaxLength);
  checkReportTemplateBody(r, field);
}

/**
 * Ladetolerante Bereinigung einer gelesenen Vorlage (ADR 0038, ADR 0023): Spalten-, Sortier-, Filter-,
 * Gruppen- und Summenschlüssel, die die Art nicht kennt, werden entfernt (Warnung je Pfad). Alles andere
 * bleibt unverändert und wird danach streng geprüft. Keine Vorlage/unbekannte Art → unverändert.
 */
export function normalizeLoadedReportTemplate(
  raw: ReportTemplate,
  field = 'reportTemplate',
): NormalizedSettings<ReportTemplate> {
  const kind = raw.reportKind as string;
  const keys = reportColumnKeysOf(kind);
  if (keys === undefined) return { value: raw, warnings: [] };
  const warnings: string[] = [];
  const known = (k: unknown): boolean => typeof k === 'string' && keys.includes(k);
  const columns = Array.isArray(raw.columns)
    ? raw.columns.filter((c, i) => {
        const ok = isRec(c) && known(c['key']);
        if (!ok) warnings.push(`${field}.columns[${String(i)}]: unknownColumn`);
        return ok;
      })
    : raw.columns;
  const sort = Array.isArray(raw.sort)
    ? raw.sort.filter((s, i) => {
        const ok = isRec(s) && known(s['column']);
        if (!ok) warnings.push(`${field}.sort[${String(i)}]: unknownColumn`);
        return ok;
      })
    : raw.sort;
  const filters = Array.isArray(raw.filters)
    ? raw.filters.filter((f, i) => {
        const ok = isRec(f) && known(f['column']);
        if (!ok) warnings.push(`${field}.filters[${String(i)}]: unknownColumn`);
        return ok;
      })
    : raw.filters;
  const sums = Array.isArray(raw.sums)
    ? raw.sums.filter((s, i) => {
        const ok = known(s);
        if (!ok) warnings.push(`${field}.sums[${String(i)}]: unknownColumn`);
        return ok;
      })
    : raw.sums;
  let groupBy = raw.groupBy;
  if (groupBy !== null && !known(groupBy)) {
    warnings.push(`${field}.groupBy: unknownColumn`);
    groupBy = null;
  }
  if (warnings.length === 0) return { value: raw, warnings };
  return { value: { ...raw, columns, sort, filters, sums, groupBy }, warnings };
}

// --- Berichtsdefinition --------------------------------------------------------------------------

export function checkReportDefinition(value: unknown, field = 'reportDefinition'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    [
      'id',
      'reportKind',
      'section',
      'sortIndex',
      'title',
      'templateId',
      'filter',
      'pageFormat',
      'orientation',
      'frameTemplateId',
      'designationPrefix',
    ],
    field,
  );
  id(r['id'], `${field}.id`);
  knownKind(r['reportKind'], `${field}.reportKind`);
  oneOf(r['section'], ReportSections, `${field}.section`);
  int(r['sortIndex'], `${field}.sortIndex`, 0, ReportDefinitionMaxSortIndex);
  str(r['title'], `${field}.title`, ReportDefinitionLimits.titleMaxLength);
  idOrNull(r['templateId'], `${field}.templateId`);
  const filter = asRec(r['filter'], `${field}.filter`);
  for (const k of Object.keys(filter)) {
    if (k !== 'deviceIds' && filter[k] !== undefined) fail('unknownField', `${field}.filter.${k}`);
  }
  const ids = filter['deviceIds'];
  if (ids !== undefined) {
    if (!Array.isArray(ids)) fail('notArray', `${field}.filter.deviceIds`);
    if (ids.length > DeviceLimits.maxDevices) fail('tooMany', `${field}.filter.deviceIds`);
    let prev = '';
    ids.forEach((d: unknown, i) => {
      const at = `${field}.filter.deviceIds[${String(i)}]`;
      const v = id(d, at);
      // nach ID sortiert und ohne Doppelte gespeichert (deterministisch)
      if (i > 0 && !(prev < v)) fail('notSorted', at);
      prev = v;
    });
  }
  if (r['pageFormat'] !== null) oneOf(r['pageFormat'], PageFormatIds, `${field}.pageFormat`);
  if (r['orientation'] !== null) oneOf(r['orientation'], PageOrientations, `${field}.orientation`);
  idOrNull(r['frameTemplateId'], `${field}.frameTemplateId`);
  const prefix = r['designationPrefix'];
  if (typeof prefix !== 'string') fail('notString', `${field}.designationPrefix`);
  if (prefix !== '' && !DesignationPrefixPattern.test(prefix)) {
    fail('invalidName', `${field}.designationPrefix`);
  }
}

// --- Einstellungen -------------------------------------------------------------------------------

const ArticleSettingsKeys = [
  'activeVariant',
  'warnDevicesWithoutArticle',
] as const satisfies readonly (keyof ArticleSettings)[];

/** `ProjectSettings.articles` streng (Schreiben). */
export function checkArticleSettings(value: unknown, field = 'articles'): void {
  const r = asRec(value, field);
  checkKeys(r, ArticleSettingsKeys, field);
  const v = r['activeVariant'];
  if (typeof v !== 'string') fail('notString', `${field}.activeVariant`);
  if (v !== '' && !VariantPattern.test(v)) fail('invalidVariant', `${field}.activeVariant`);
  bool(r['warnDevicesWithoutArticle'], `${field}.warnDevicesWithoutArticle`);
}

export function validateArticleSettings(value: unknown): EcadResult<void> {
  return validationResult(() => {
    checkArticleSettings(value);
  });
}

/** Ladetolerante Normalisierung (ADR 0038): fehlend/ungültig → Standard, Warnung. */
export function normalizeArticleSettings(
  value: unknown,
  field = 'articles',
): NormalizedSettings<ArticleSettings> {
  return normalizeGroup<ArticleSettings>(value, field, DefaultArticleSettings, {
    activeVariant: (v) => typeof v === 'string' && (v === '' || VariantPattern.test(v)),
    warnDevicesWithoutArticle: (v) => typeof v === 'boolean',
  });
}
