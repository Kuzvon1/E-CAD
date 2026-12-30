import { CableCoreRoles, CableLimits } from '../contracts/cables';
import type { EcadResult } from '../contracts/errors';
import { PageFormatIds, PageOrientations } from '../contracts/document';
import { DefaultReportSettings, type ReportSettings } from '../contracts/reports';
import { SymbolLimits } from '../contracts/symbol';
import {
  DefaultTerminalSettings,
  StripAccessoryKinds,
  StripEntryKinds,
  StripEntryNumberings,
  StripKinds,
  TerminalBridgeKinds,
  TerminalFunctionKinds,
  TerminalLabelModes,
  TerminalLimits,
  type TerminalSettings,
} from '../contracts/terminals';
import type { NormalizedSettings } from './crossReferenceSettings';
import {
  asRec,
  bool,
  checkKeys,
  fail,
  id,
  idOrNull,
  int,
  length,
  oneOf,
  point,
  str,
  validationResult,
  type Rec,
} from './primitives';
import { crossSectionOrNull, labelPlacement, wireColorOrNull } from './wiringValidate';

/**
 * Entitätsvalidatoren für Klemmenleisten, Steckverbinder und Kabel (M5, ADR 0028/0029/0031). Nur die
 * Entität selbst (Wertebereiche, Muster, Enums, Grenzen); Referenzen, Eindeutigkeiten und die
 * Zuordnungs-Invarianten prüft `terminalCableReferences.ts` gegen den (End-)Zustand.
 */

const EntryNamePattern = new RegExp(TerminalLimits.entryNamePattern);
const TypeNamePattern = new RegExp(TerminalLimits.typeNamePattern);
const CoreDesignationPattern = new RegExp(CableLimits.coreDesignationPattern);
const CableTypeNamePattern = new RegExp(CableLimits.typeNamePattern);
const ConnectionIdPattern = new RegExp(SymbolLimits.connectionIdPattern);

function patternStr(v: unknown, field: string, max: number, pattern: RegExp): string {
  const s = str(v, field, max, 1);
  if (!pattern.test(s)) fail('invalidName', field);
  return s;
}

// --- Klemmentypen, Leisten, Einträge, Brücken ---------------------------------------------------

export function checkTerminalType(value: unknown, field = 'terminalType'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    [
      'id',
      'name',
      'description',
      'functionKind',
      'levelCount',
      'ratedCrossSection',
      'width',
      'color',
      'requiresEndPlate',
      ...(r['levelFunctions'] === undefined ? [] : ['levelFunctions']),
    ],
    field,
  );
  id(r['id'], `${field}.id`);
  patternStr(r['name'], `${field}.name`, TerminalLimits.typeNameMaxLength, TypeNamePattern);
  str(r['description'], `${field}.description`, TerminalLimits.descriptionMaxLength);
  oneOf(r['functionKind'], TerminalFunctionKinds, `${field}.functionKind`);
  int(r['levelCount'], `${field}.levelCount`, 1, TerminalLimits.maxLevels);
  crossSectionOrNull(r['ratedCrossSection'], `${field}.ratedCrossSection`);
  if (r['width'] !== null) length(r['width'], `${field}.width`);
  wireColorOrNull(r['color'], `${field}.color`);
  bool(r['requiresEndPlate'], `${field}.requiresEndPlate`);
  const levels = r['levelFunctions'];
  if (levels === undefined) return;
  if (!Array.isArray(levels)) fail('notArray', `${field}.levelFunctions`);
  if (levels.length !== r['levelCount']) fail('levelCountMismatch', `${field}.levelFunctions`);
  Array.from(levels as readonly unknown[]).forEach((kind, i) => {
    oneOf(kind, TerminalFunctionKinds, `${field}.levelFunctions[${String(i)}]`);
  });
}

export function checkTerminalStrip(value: unknown, field = 'terminalStrip'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'deviceId', 'kind'], field);
  id(r['id'], `${field}.id`);
  id(r['deviceId'], `${field}.deviceId`);
  oneOf(r['kind'], StripKinds, `${field}.kind`);
}

export function checkStripEntry(value: unknown, field = 'stripEntry'): void {
  const r = asRec(value, field);
  const kind = oneOf(r['kind'], StripEntryKinds, `${field}.kind`);
  const base = ['id', 'stripId', 'sortIndex', 'kind'];
  switch (kind) {
    case 'terminal':
      checkKeys(r, [...base, 'name', 'terminalTypeId', 'levelCount', 'description'], field);
      patternStr(r['name'], `${field}.name`, TerminalLimits.entryNameMaxLength, EntryNamePattern);
      idOrNull(r['terminalTypeId'], `${field}.terminalTypeId`);
      int(r['levelCount'], `${field}.levelCount`, 1, TerminalLimits.maxLevels);
      str(r['description'], `${field}.description`, TerminalLimits.descriptionMaxLength);
      break;
    case 'pin':
      checkKeys(r, [...base, 'name', 'description'], field);
      patternStr(r['name'], `${field}.name`, TerminalLimits.entryNameMaxLength, EntryNamePattern);
      str(r['description'], `${field}.description`, TerminalLimits.descriptionMaxLength);
      break;
    case 'accessory':
      checkKeys(r, [...base, 'accessory', 'label'], field);
      oneOf(r['accessory'], StripAccessoryKinds, `${field}.accessory`);
      str(r['label'], `${field}.label`, TerminalLimits.labelMaxLength);
      break;
  }
  id(r['id'], `${field}.id`);
  id(r['stripId'], `${field}.stripId`);
  int(r['sortIndex'], `${field}.sortIndex`, 0, TerminalLimits.maxSortIndex);
}

export function checkTerminalBridge(value: unknown, field = 'terminalBridge'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'stripId', 'level', 'kind', 'entryIds'], field);
  id(r['id'], `${field}.id`);
  id(r['stripId'], `${field}.stripId`);
  int(r['level'], `${field}.level`, 1, TerminalLimits.maxLevels);
  oneOf(r['kind'], TerminalBridgeKinds, `${field}.kind`);
  const ids = r['entryIds'];
  if (!Array.isArray(ids)) fail('notArray', `${field}.entryIds`);
  if (ids.length < 2) fail('tooFew', `${field}.entryIds`);
  if (ids.length > TerminalLimits.maxEntriesPerStrip) fail('tooMany', `${field}.entryIds`);
  let prev = '';
  ids.forEach((e, i) => {
    const at = `${field}.entryIds[${String(i)}]`;
    const v = id(e, at);
    // nach ID sortiert und ohne Doppelte gespeichert (Reihenfolge ohne Bedeutung, deterministisch)
    if (i > 0 && !(prev < v)) fail('notSorted', at);
    prev = v;
  });
}

// --- Kabel ---------------------------------------------------------------------------------------

function checkCoreData(r: Rec, field: string): void {
  patternStr(
    r['designation'],
    `${field}.designation`,
    CableLimits.coreDesignationMaxLength,
    CoreDesignationPattern,
  );
  wireColorOrNull(r['color'], `${field}.color`);
  crossSectionOrNull(r['crossSection'], `${field}.crossSection`);
  oneOf(r['role'], CableCoreRoles, `${field}.role`);
}

export function checkCableType(value: unknown, field = 'cableType'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'name', 'description', 'cores', 'outerDiameter', 'voltageRating'], field);
  id(r['id'], `${field}.id`);
  patternStr(r['name'], `${field}.name`, CableLimits.typeNameMaxLength, CableTypeNamePattern);
  str(r['description'], `${field}.description`, CableLimits.descriptionMaxLength);
  const cores = r['cores'];
  if (!Array.isArray(cores)) fail('notArray', `${field}.cores`);
  if (cores.length < 1) fail('tooFew', `${field}.cores`);
  if (cores.length > CableLimits.maxCores) fail('tooMany', `${field}.cores`);
  const seen = new Set<string>();
  cores.forEach((c, i) => {
    const at = `${field}.cores[${String(i)}]`;
    const cr = asRec(c, at);
    checkKeys(cr, ['designation', 'color', 'crossSection', 'role'], at);
    checkCoreData(cr, at);
    const d = cr['designation'] as string;
    if (seen.has(d)) fail('duplicateName', `${at}.designation`);
    seen.add(d);
  });
  if (r['outerDiameter'] !== null) {
    int(r['outerDiameter'], `${field}.outerDiameter`, 1, CableLimits.maxOuterDiameter);
  }
  str(r['voltageRating'], `${field}.voltageRating`, CableLimits.voltageRatingMaxLength);
}

export function checkCable(value: unknown, field = 'cable'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'deviceId', 'cableTypeId', 'length'], field);
  id(r['id'], `${field}.id`);
  id(r['deviceId'], `${field}.deviceId`);
  idOrNull(r['cableTypeId'], `${field}.cableTypeId`);
  if (r['length'] !== null) int(r['length'], `${field}.length`, 1, CableLimits.maxLength);
}

export function checkCableCore(value: unknown, field = 'cableCore'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    ['id', 'cableId', 'sortIndex', 'designation', 'color', 'crossSection', 'role'],
    field,
  );
  id(r['id'], `${field}.id`);
  id(r['cableId'], `${field}.cableId`);
  int(r['sortIndex'], `${field}.sortIndex`, 0, CableLimits.maxSortIndex);
  checkCoreData(r, field);
}

// --- Felder an Seitenobjekten --------------------------------------------------------------------

/** Art-spezifische Felder einer Kabeldefinitionslinie (Basisfelder/Schlüssel bereits geprüft). */
export function checkCableDefinitionFields(r: Rec, field: string): void {
  id(r['deviceId'], `${field}.deviceId`);
  point(r['start'], `${field}.start`);
  point(r['end'], `${field}.end`);
  const s = r['start'] as { x: number; y: number };
  const e = r['end'] as { x: number; y: number };
  if (s.x === e.x && s.y === e.y) fail('degenerateLine', `${field}.end`);
  labelPlacement(r['label'], `${field}.label`);
}

/** Form von `SymbolInstanceObject.stripAssignments` (nie leer). Invarianten: `terminalCableReferences`. */
export function checkStripAssignmentsShape(v: unknown, field: string): void {
  const r = asRec(v, field);
  const keys = Object.keys(r);
  if (keys.length === 0) fail('emptyObject', field);
  if (keys.length > SymbolLimits.maxConnections) fail('tooMany', field);
  for (const k of keys) {
    const at = `${field}.${k}`;
    if (!ConnectionIdPattern.test(k)) fail('invalidKey', at);
    const ref = asRec(r[k], at);
    checkKeys(ref, ['entryId', 'level'], at);
    id(ref['entryId'], `${at}.entryId`);
    int(ref['level'], `${at}.level`, 1, TerminalLimits.maxLevels);
  }
}

// --- Einstellungen -------------------------------------------------------------------------------

const TerminalSettingsKeys = [
  'entryNumbering',
  'labelMode',
  'insertEndBrackets',
] as const satisfies readonly (keyof TerminalSettings)[];

const ReportSettingsKeys = [
  'pageFormat',
  'orientation',
  'templateId',
] as const satisfies readonly (keyof ReportSettings)[];

/** `ProjectSettings.terminals` streng (Schreiben). */
export function checkTerminalSettings(value: unknown, field = 'terminals'): void {
  const r = asRec(value, field);
  checkKeys(r, TerminalSettingsKeys, field);
  oneOf(r['entryNumbering'], StripEntryNumberings, `${field}.entryNumbering`);
  oneOf(r['labelMode'], TerminalLabelModes, `${field}.labelMode`);
  bool(r['insertEndBrackets'], `${field}.insertEndBrackets`);
}

/** `ProjectSettings.reports` streng (Schreiben). Die Vorlagenreferenz prüft die Integrität. */
export function checkReportSettings(value: unknown, field = 'reports'): void {
  const r = asRec(value, field);
  checkKeys(r, ReportSettingsKeys, field);
  oneOf(r['pageFormat'], PageFormatIds, `${field}.pageFormat`);
  oneOf(r['orientation'], PageOrientations, `${field}.orientation`);
  idOrNull(r['templateId'], `${field}.templateId`);
}

export function validateTerminalSettings(value: unknown): EcadResult<void> {
  return validationResult(() => {
    checkTerminalSettings(value);
  });
}

export function validateReportSettings(value: unknown): EcadResult<void> {
  return validationResult(() => {
    checkReportSettings(value);
  });
}

function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Ladetolerante Normalisierung einer Einstellungsgruppe: fehlende/ungültige Felder → Standard,
 * unbekannte Felder entfallen; jede Abweichung als Warnung (`<pfad>: missing|invalid|unknownField`).
 */
export function normalizeGroup<T extends object>(
  value: unknown,
  field: string,
  defaults: T,
  validators: { readonly [K in keyof T]: (v: unknown) => boolean },
): NormalizedSettings<T> {
  if (!isRecord(value)) {
    return {
      value: { ...defaults },
      warnings: [`${field}: ${value === undefined ? 'missing' : 'invalid'}`],
    };
  }
  const warnings: string[] = [];
  const keys = Object.keys(validators);
  for (const k of Object.keys(value).sort()) {
    if (!keys.includes(k)) warnings.push(`${field}.${k}: unknownField`);
  }
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const raw = value[k];
    const valid = validators[k as keyof T];
    if (raw === undefined) {
      warnings.push(`${field}.${k}: missing`);
      out[k] = defaults[k as keyof T];
    } else if (!valid(raw)) {
      warnings.push(`${field}.${k}: invalid`);
      out[k] = defaults[k as keyof T];
    } else {
      out[k] = raw;
    }
  }
  return { value: out as T, warnings };
}

export const isOneOf =
  (allowed: readonly string[]) =>
  (v: unknown): boolean =>
    typeof v === 'string' && allowed.includes(v);

export function normalizeTerminalSettings(
  value: unknown,
  field = 'terminals',
): NormalizedSettings<TerminalSettings> {
  return normalizeGroup<TerminalSettings>(value, field, DefaultTerminalSettings, {
    entryNumbering: isOneOf(StripEntryNumberings),
    labelMode: isOneOf(TerminalLabelModes),
    insertEndBrackets: (v) => typeof v === 'boolean',
  });
}

export function normalizeReportSettings(
  value: unknown,
  field = 'reports',
): NormalizedSettings<ReportSettings> {
  return normalizeGroup<ReportSettings>(value, field, DefaultReportSettings, {
    pageFormat: isOneOf(PageFormatIds),
    orientation: isOneOf(PageOrientations),
    templateId: (v) =>
      v === null ||
      (typeof v === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)),
  });
}
