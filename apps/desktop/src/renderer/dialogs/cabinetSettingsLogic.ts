import {
  CabinetLimits,
  type CabinetPotentialWiring,
  type CabinetSettings,
  WireLimits,
} from '@ecad/core/contracts';

/** Eingabetexte der Projekteinstellungen „Schaltschrank“ (mm, mm², %). */
export interface CabinetSettingsDraft {
  readonly fallbackWidth: string;
  readonly fallbackHeight: string;
  readonly fallbackTerminalWidth: string;
  readonly fallbackAccessoryWidth: string;
  readonly clearanceTop: string;
  readonly clearanceBottom: string;
  readonly clearanceLeft: string;
  readonly clearanceRight: string;
  readonly collisionTolerance: string;
  readonly ductMaxFillPercent: string;
  readonly lengthEndAllowance: string;
  readonly lengthTransitionAllowance: string;
  readonly lengthReservePercent: string;
  readonly potentialWiring: CabinetPotentialWiring;
  readonly wireDiameters: readonly { readonly crossSection: string; readonly diameter: string }[];
}

export function cabinetDraftOf(s: CabinetSettings, language: string): CabinetSettingsDraft {
  const text = (value: number): string =>
    language.startsWith('de') ? String(value).replace('.', ',') : String(value);
  const mm = (value: number): string => text(value / 100);
  return {
    fallbackWidth: mm(s.fallbackWidth),
    fallbackHeight: mm(s.fallbackHeight),
    fallbackTerminalWidth: mm(s.fallbackTerminalWidth),
    fallbackAccessoryWidth: mm(s.fallbackAccessoryWidth),
    clearanceTop: mm(s.defaultClearance.top),
    clearanceBottom: mm(s.defaultClearance.bottom),
    clearanceLeft: mm(s.defaultClearance.left),
    clearanceRight: mm(s.defaultClearance.right),
    collisionTolerance: mm(s.collisionTolerance),
    ductMaxFillPercent: text(s.ductMaxFillPercent),
    lengthEndAllowance: mm(s.lengthEndAllowance),
    lengthTransitionAllowance: mm(s.lengthTransitionAllowance),
    lengthReservePercent: text(s.lengthReservePercent),
    potentialWiring: s.potentialWiring,
    wireDiameters: s.wireDiameters.map((w) => ({
      crossSection: text(w.crossSection / 1_000),
      diameter: mm(w.diameter),
    })),
  };
}

function parse(text: string): number {
  const trimmed = text.trim().replace(',', '.');
  return /^(\d+(\.\d*)?|\.\d+)$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

/**
 * Einstellungen aus den Texten; `null` bei einer ungültigen Zahl, außerhalb der Grenzen oder doppeltem
 * Querschnitt. Die Durchmessertabelle wird nach Querschnitt sortiert.
 */
export function cabinetSettingsOfDraft(d: CabinetSettingsDraft): CabinetSettings | null {
  let valid = true;
  const within = (value: number, min: number, max: number): number => {
    if (!(value >= min && value <= max)) valid = false;
    return value;
  };
  // Grenzen wie in core `checkCabinetSettings`.
  const length = (text: string, min: number, max: number): number =>
    within(Math.round(parse(text) * 100), min, max);
  const fallback = (text: string): number => length(text, 1, CabinetLimits.maxExtent);
  const clearance = (text: string): number => length(text, 0, CabinetLimits.maxClearance);
  const allowance = (text: string): number => length(text, 0, CabinetLimits.maxExtent);
  const percent = (text: string, min: number): number => {
    const value = within(parse(text), min, 100);
    if (!Number.isInteger(value)) valid = false;
    return value;
  };
  const wireDiameters = d.wireDiameters
    .map((w) => ({
      crossSection: within(
        Math.round(parse(w.crossSection) * 1_000),
        1,
        WireLimits.maxCrossSection,
      ),
      diameter: length(w.diameter, 1, CabinetLimits.maxWireDiameter),
    }))
    .sort((a, b) => a.crossSection - b.crossSection);
  if (
    wireDiameters.length > CabinetLimits.maxWireDiameters ||
    new Set(wireDiameters.map((w) => w.crossSection)).size !== wireDiameters.length
  ) {
    valid = false;
  }
  const out: CabinetSettings = {
    fallbackWidth: fallback(d.fallbackWidth),
    fallbackHeight: fallback(d.fallbackHeight),
    fallbackTerminalWidth: fallback(d.fallbackTerminalWidth),
    fallbackAccessoryWidth: fallback(d.fallbackAccessoryWidth),
    defaultClearance: {
      top: clearance(d.clearanceTop),
      right: clearance(d.clearanceRight),
      bottom: clearance(d.clearanceBottom),
      left: clearance(d.clearanceLeft),
    },
    collisionTolerance: clearance(d.collisionTolerance),
    ductMaxFillPercent: percent(d.ductMaxFillPercent, 1),
    wireDiameters,
    lengthEndAllowance: allowance(d.lengthEndAllowance),
    lengthTransitionAllowance: allowance(d.lengthTransitionAllowance),
    lengthReservePercent: percent(d.lengthReservePercent, 0),
    potentialWiring: d.potentialWiring,
  };
  return valid ? out : null;
}
