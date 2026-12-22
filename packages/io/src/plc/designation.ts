import type { DesignationStyle, PlcExchangeDesignation } from '@ecad/core';
import { formatDesignation, parseDeviceDesignation } from '@ecad/core';

/** Vollständiges Kennzeichen, z. B. `=A1+S1-A2`; ohne Produktkennzeichen `-?` wie in core. */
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
  return `${text}-${d.productCode === '' ? '?' : d.productCode}`;
}

/** Liest beide Schreibweisen (`=A1=M2` und `=A1.M2`); ungültig → `null`. */
export function parseExchangeDesignation(text: string): PlcExchangeDesignation | null {
  const unnamed = text.endsWith('-?');
  const source = unnamed ? text.slice(0, -2) : text;
  if (unnamed && source === '') return { functionCodes: [], locationCodes: [], productCode: '' };
  for (const style of ['repeatPrefix', 'dotSeparated'] as const) {
    const parsed = parseDeviceDesignation(source, style);
    if (parsed.ok && !(unnamed && parsed.value.productCode !== '')) return parsed.value;
  }
  return null;
}
