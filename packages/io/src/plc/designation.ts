import type { DesignationStyle, PlcExchangeDesignation } from '@ecad/core';
import { formatDesignation, parseDeviceDesignation } from '@ecad/core';

/** Vollständiges Kennzeichen, z. B. `=A1+S1-A2`. */
export function formatExchangeDesignation(
  d: PlcExchangeDesignation,
  style: DesignationStyle = 'repeatPrefix',
): string {
  const text = formatDesignation(
    [
      ...d.functionCodes.map((code) => ({ aspect: 'function' as const, code })),
      ...d.locationCodes.map((code) => ({ aspect: 'location' as const, code })),
    ],
    style,
  );
  return `${text}-${d.productCode}`;
}

/**
 * Liest beide Schreibweisen (`=A1=M2` und `=A1.M2`). Ungültig oder ohne Produktkennzeichen → `null`
 * (ohne dieses lässt sich keine Baugruppe zuordnen, wie in `validatePlcExchange`).
 */
export function parseExchangeDesignation(text: string): PlcExchangeDesignation | null {
  for (const style of ['repeatPrefix', 'dotSeparated'] as const) {
    const parsed = parseDeviceDesignation(text, style);
    if (parsed.ok && parsed.value.productCode !== '') return parsed.value;
  }
  return null;
}
