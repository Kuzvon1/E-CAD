import {
  WireColorCodes,
  WireColorPattern,
  WireCrossSectionPresets,
  WireLimits,
} from '@ecad/core/contracts';

/**
 * Anzeige und Eingabe der Leitungsattribute: Querschnitt in mm² (Modell 1/1000 mm², ADR 0021) mit
 * Dezimalkomma im Deutschen, Aderfarben als IEC-60757-Kürzel.
 */

/** z. B. 1500 → „1,5 mm²“ (de) bzw. „1.5 mm²“ (en). */
export function formatCrossSection(value: number, language: string): string {
  const text = String(Math.round(value) / 1000);
  return `${language === 'de' ? text.replace('.', ',') : text} mm²`;
}

/**
 * Eingabe in mm² („1,5“, „1.5 mm²“, „2,5mm2“) → 1/1000 mm². `null` = leer (nicht festgelegt),
 * `undefined` = unlesbar oder außerhalb 1..`WireLimits.maxCrossSection`.
 */
export function parseCrossSection(text: string): number | null | undefined {
  const cleaned = text
    .trim()
    .replace(/\s*mm(?:²|2)?\s*$/iu, '')
    .replace(',', '.');
  if (cleaned === '') return null;
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return undefined;
  const value = Math.round(Number(cleaned) * 1000);
  if (!Number.isSafeInteger(value) || value < 1 || value > WireLimits.maxCrossSection) {
    return undefined;
  }
  return value;
}

/** Querschnitte zur Auswahl (Vorgaben plus ein abweichender aktueller Wert). */
export function crossSectionChoices(current: number | null): number[] {
  const list: number[] = [...WireCrossSectionPresets];
  if (current !== null && !list.includes(current)) list.push(current);
  return list.sort((a, b) => a - b);
}

/** Aderfarben zur Auswahl: Einzelkürzel und Grün-Gelb. */
export const WireColorChoices: readonly string[] = [...WireColorCodes, 'GNYE'];

const colorPattern = new RegExp(WireColorPattern);

/** Gültiges Kürzel (ein Kürzel oder zwei verschiedene, z. B. `GNYE`). */
export function isWireColor(value: string): boolean {
  if (!colorPattern.test(value)) return false;
  return value.length !== 4 || value.slice(0, 2) !== value.slice(2);
}
