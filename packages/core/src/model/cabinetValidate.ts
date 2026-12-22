import {
  CabinetDimensionSets,
  CabinetLimits,
  CabinetOrientations,
  CabinetPotentialWirings,
  CabinetSurfaceKinds,
  DefaultCabinetSettings,
  type CabinetSettings,
} from '../contracts/cabinet';
import { SymbolRotations } from '../contracts/symbol';
import { WireLimits } from '../contracts/wiring';
import type { NormalizedSettings } from './crossReferenceSettings';
import {
  ValidationFailure,
  asRec,
  checkKeys,
  fail,
  id,
  idOrNull,
  int,
  isRec,
  oneOf,
  point,
  str,
} from './primitives';

/**
 * Entitätsvalidatoren M8 (ADR 0045–0050): Schrank, Fläche, Schiene, Kanal, Platzierung, die Felder der
 * Ansicht und `ProjectSettings.cabinet`. Nur die Entität selbst; Referenzen und Eindeutigkeiten prüft
 * `cabinetReferences.ts`.
 */

const NamePattern = new RegExp(CabinetLimits.namePattern);
/** Höchster Wert von `CabinetSurface.sortIndex` (Lücken erlaubt). */
export const CabinetMaxSortIndex = 1_000_000_000;

function name(v: unknown, field: string): void {
  if (typeof v !== 'string') fail('notString', field);
  if (!NamePattern.test(v)) fail('invalidFormat', field);
}

function extent(v: unknown, field: string): void {
  int(v, field, CabinetLimits.minExtent, CabinetLimits.maxExtent);
}

function extentOrNull(v: unknown, field: string): void {
  if (v !== null) extent(v, field);
}

export function checkCabinet(value: unknown, field = 'cabinet'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    ['id', 'name', 'description', 'locationNodeId', 'outerWidth', 'outerHeight', 'outerDepth'],
    field,
  );
  id(r['id'], `${field}.id`);
  name(r['name'], `${field}.name`);
  str(r['description'], `${field}.description`, CabinetLimits.descriptionMaxLength);
  idOrNull(r['locationNodeId'], `${field}.locationNodeId`);
  extentOrNull(r['outerWidth'], `${field}.outerWidth`);
  extentOrNull(r['outerHeight'], `${field}.outerHeight`);
  extentOrNull(r['outerDepth'], `${field}.outerDepth`);
}

export function checkCabinetSurface(value: unknown, field = 'cabinetSurface'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    [
      'id',
      'cabinetId',
      'kind',
      'name',
      'width',
      'height',
      'availableDepth',
      'wireTransition',
      'sortIndex',
    ],
    field,
  );
  id(r['id'], `${field}.id`);
  id(r['cabinetId'], `${field}.cabinetId`);
  oneOf(r['kind'], CabinetSurfaceKinds, `${field}.kind`);
  name(r['name'], `${field}.name`);
  extent(r['width'], `${field}.width`);
  extent(r['height'], `${field}.height`);
  extentOrNull(r['availableDepth'], `${field}.availableDepth`);
  point(r['wireTransition'], `${field}.wireTransition`);
  int(r['sortIndex'], `${field}.sortIndex`, 0, CabinetMaxSortIndex);
}

export function checkCabinetRail(value: unknown, field = 'cabinetRail'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    ['id', 'surfaceId', 'name', 'orientation', 'position', 'length', 'profileWidth'],
    field,
  );
  id(r['id'], `${field}.id`);
  id(r['surfaceId'], `${field}.surfaceId`);
  name(r['name'], `${field}.name`);
  oneOf(r['orientation'], CabinetOrientations, `${field}.orientation`);
  point(r['position'], `${field}.position`);
  extent(r['length'], `${field}.length`);
  extent(r['profileWidth'], `${field}.profileWidth`);
}

export function checkCabinetDuct(value: unknown, field = 'cabinetDuct'): void {
  const r = asRec(value, field);
  checkKeys(
    r,
    [
      'id',
      'surfaceId',
      'name',
      'orientation',
      'position',
      'length',
      'faceWidth',
      'depth',
      'maxFillPercent',
    ],
    field,
  );
  id(r['id'], `${field}.id`);
  id(r['surfaceId'], `${field}.surfaceId`);
  name(r['name'], `${field}.name`);
  oneOf(r['orientation'], CabinetOrientations, `${field}.orientation`);
  point(r['position'], `${field}.position`);
  extent(r['length'], `${field}.length`);
  extent(r['faceWidth'], `${field}.faceWidth`);
  extent(r['depth'], `${field}.depth`);
  if (r['maxFillPercent'] !== null) int(r['maxFillPercent'], `${field}.maxFillPercent`, 1, 100);
}

function clearance(v: unknown, field: string): void {
  const r = asRec(v, field);
  checkKeys(r, ['top', 'right', 'bottom', 'left'], field);
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    int(r[side], `${field}.${side}`, 0, CabinetLimits.maxClearance);
  }
}

function mount(v: unknown, field: string): void {
  const r = asRec(v, field);
  const type = oneOf(r['type'], ['rail', 'surface', 'notMounted'] as const, `${field}.type`);
  if (type === 'rail') {
    checkKeys(r, ['type', 'railId', 'offset', 'axisOffset'], field);
    id(r['railId'], `${field}.railId`);
    const max = CabinetLimits.maxExtent;
    int(r['offset'], `${field}.offset`, -max, max);
    int(r['axisOffset'], `${field}.axisOffset`, -max, max);
  } else if (type === 'surface') {
    checkKeys(r, ['type', 'surfaceId', 'position', 'rotation'], field);
    id(r['surfaceId'], `${field}.surfaceId`);
    point(r['position'], `${field}.position`);
    if (!(SymbolRotations as readonly unknown[]).includes(r['rotation'])) {
      fail('invalidEnum', `${field}.rotation`);
    }
  } else {
    checkKeys(r, ['type'], field);
  }
}

export function checkCabinetPlacement(value: unknown, field = 'cabinetPlacement'): void {
  const r = asRec(value, field);
  checkKeys(r, ['id', 'deviceId', 'mount', 'clearance'], field);
  id(r['id'], `${field}.id`);
  id(r['deviceId'], `${field}.deviceId`);
  mount(r['mount'], `${field}.mount`);
  if (r['clearance'] !== null) clearance(r['clearance'], `${field}.clearance`);
}

/** Art-spezifische Felder des Seitenobjekts `cabinetView` (Basisfelder prüft `checkPageObject`). */
export function checkCabinetViewFields(r: Readonly<Record<string, unknown>>, field: string): void {
  id(r['surfaceId'], `${field}.surfaceId`);
  point(r['position'], `${field}.position`);
  int(r['scale'], `${field}.scale`, 1, CabinetLimits.maxScale);
  const sets = r['dimensions'];
  if (!Array.isArray(sets)) fail('notArray', `${field}.dimensions`);
  let previous = -1;
  sets.forEach((s, i) => {
    const at = `${field}.dimensions[${String(i)}]`;
    const order = CabinetDimensionSets.indexOf(oneOf(s, CabinetDimensionSets, at));
    if (order === previous) fail('duplicateEntry', at);
    if (order < previous) fail('invalidOrder', at);
    previous = order;
  });
}

// --- Projekteinstellung --------------------------------------------------------------------------

type SettingsKey = keyof CabinetSettings;

function wireDiameters(v: unknown, field: string): void {
  if (!Array.isArray(v)) fail('notArray', field);
  if (v.length > CabinetLimits.maxWireDiameters) fail('tooMany', field);
  let previous = 0;
  v.forEach((entry, i) => {
    const at = `${field}[${String(i)}]`;
    const r = asRec(entry, at);
    checkKeys(r, ['crossSection', 'diameter'], at);
    const crossSection = int(
      r['crossSection'],
      `${at}.crossSection`,
      1,
      WireLimits.maxCrossSection,
    );
    int(r['diameter'], `${at}.diameter`, 1, CabinetLimits.maxWireDiameter);
    if (crossSection <= previous) fail('notAscending', `${at}.crossSection`);
    previous = crossSection;
  });
}

const amount =
  (min: number, max: number) =>
  (v: unknown, field: string): void => {
    int(v, field, min, max);
  };

const SettingsChecks: Readonly<Record<SettingsKey, (v: unknown, field: string) => void>> = {
  fallbackWidth: amount(1, CabinetLimits.maxExtent),
  fallbackHeight: amount(1, CabinetLimits.maxExtent),
  fallbackTerminalWidth: amount(1, CabinetLimits.maxExtent),
  fallbackAccessoryWidth: amount(1, CabinetLimits.maxExtent),
  defaultClearance: clearance,
  collisionTolerance: amount(0, CabinetLimits.maxClearance),
  ductMaxFillPercent: amount(1, 100),
  wireDiameters,
  lengthEndAllowance: amount(0, CabinetLimits.maxExtent),
  lengthTransitionAllowance: amount(0, CabinetLimits.maxExtent),
  lengthReservePercent: amount(0, 100),
  potentialWiring: (v, field) => {
    oneOf(v, CabinetPotentialWirings, field);
  },
};
const SettingsKeys = Object.keys(SettingsChecks) as SettingsKey[];

/** `ProjectSettings.cabinet` streng (Schreiben). */
export function checkCabinetSettings(value: unknown, field = 'cabinet'): void {
  const r = asRec(value, field);
  checkKeys(r, SettingsKeys, field);
  for (const k of SettingsKeys) SettingsChecks[k](r[k], `${field}.${k}`);
}

/**
 * Ladetolerant je Feld (ADR 0050): fehlend oder ungültig → Standard, mit Warnung; unbekannte Felder
 * entfallen.
 */
export function normalizeCabinetSettings(
  value: unknown,
  field = 'cabinet',
): NormalizedSettings<CabinetSettings> {
  if (!isRec(value)) {
    return {
      value: { ...DefaultCabinetSettings },
      warnings: [`${field}: ${value === undefined ? 'missing' : 'invalid'}`],
    };
  }
  const warnings = Object.keys(value)
    .filter((k) => !(SettingsKeys as string[]).includes(k))
    .sort()
    .map((k) => `${field}.${k}: unknownField`);
  const out: Record<string, unknown> = {};
  for (const k of SettingsKeys) {
    const raw = value[k];
    let valid = raw !== undefined;
    if (valid) {
      try {
        // Kopie: die Prüfung darf die Eingabe nicht verändern
        SettingsChecks[k](structuredCloneJson(raw), `${field}.${k}`);
      } catch (e) {
        if (!(e instanceof ValidationFailure)) throw e;
        valid = false;
      }
    }
    if (!valid) warnings.push(`${field}.${k}: ${raw === undefined ? 'missing' : 'invalid'}`);
    out[k] = valid ? raw : DefaultCabinetSettings[k];
  }
  return { value: out as unknown as CabinetSettings, warnings };
}

function structuredCloneJson(v: unknown): unknown {
  return JSON.parse(JSON.stringify(v)) as unknown;
}
