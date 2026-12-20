import type { CrossSection, ReportTarget } from '@ecad/core';

/**
 * Ganzzahl mit festem Teiler (Zehnerpotenz) als Dezimalzahl ohne abschließende Nullen, z. B. (1500, 1000) → `1,5`,
 * (750, 1000) → `0,75`, (12000, 1000) → `12`. Rein ganzzahlig gerechnet (bitgenau).
 */
export function formatScaled(value: number, divisor: number, decimalSeparator: ',' | '.'): string {
  if (!Number.isSafeInteger(value) || !/^10*$/.test(String(divisor))) {
    throw new RangeError(`formatScaled: ungültige Werte (${value}, ${divisor})`);
  }
  const negative = value < 0;
  const abs = Math.abs(value);
  const whole = Math.floor(abs / divisor);
  const digits = String(divisor).length - 1;
  let fraction = String(abs % divisor).padStart(digits, '0');
  fraction = fraction.replace(/0+$/, '');
  const text = fraction === '' ? String(whole) : `${whole}${decimalSeparator}${fraction}`;
  return negative ? `-${text}` : text;
}

/** Querschnitt (1/1000 mm²) ohne Einheit, z. B. `1,5`; `null` → ''. */
export function formatCrossSection(
  value: CrossSection | null,
  decimalSeparator: ',' | '.',
): string {
  return value === null ? '' : formatScaled(value, 1000, decimalSeparator);
}

/** Werte mit `, ` verbinden, leere auslassen. */
export function joinList(values: readonly string[]): string {
  return values.filter((v) => v !== '').join(', ');
}

/** Wie `joinList`, Duplikate (erste Fundstelle bleibt) entfernt. */
export function joinUnique(values: readonly string[]): string {
  return joinList([...new Set(values)]);
}

export const targetTexts = (targets: readonly ReportTarget[]): string =>
  joinList(targets.map((t) => t.text));
export const targetCables = (targets: readonly ReportTarget[]): string =>
  joinUnique(targets.map((t) => t.cable ?? ''));
export const targetCores = (targets: readonly ReportTarget[]): string =>
  joinList(targets.map((t) => t.core ?? ''));
export const targetNumbers = (targets: readonly ReportTarget[]): string =>
  joinUnique(targets.map((t) => t.connectionNumber));
