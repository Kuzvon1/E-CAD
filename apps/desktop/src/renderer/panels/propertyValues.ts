import type {
  MixedPropertyValue,
  PropertyField,
  PropertyFieldType,
  PropertyValue,
} from '@ecad/core/contracts';

export function isMixed(value: PropertyField['value']): value is MixedPropertyValue {
  return typeof value === 'object' && value !== null && 'mixed' in value;
}

/** Zahl ohne Gleitkommarauschen, Dezimalkomma in Deutsch. */
function formatNumber(value: number, language: string): string {
  const text = String(Math.round(value * 1000) / 1000);
  return language === 'de' ? text.replace('.', ',') : text;
}

/** Anzeigetext eines Feldwerts: Längen in mm (Modell: 1/100 mm), Winkel in Grad (Modell: 1/1000°). */
export function toDisplayText(
  type: PropertyFieldType,
  value: PropertyValue,
  language: string,
): string {
  if (value === null) return '';
  switch (type) {
    case 'length':
      return typeof value === 'number' ? formatNumber(value / 100, language) : String(value);
    case 'angle':
      return typeof value === 'number' ? formatNumber(value / 1000, language) : String(value);
    case 'integer':
      return String(value);
    default:
      return typeof value === 'string' ? value : String(value);
  }
}

/**
 * Wandelt die Eingabe in den Modellwert. `undefined` = unlesbar (Eingabe wird verworfen).
 * Leere Zahlenfelder bedeuten „kein Wert“ (`null`, z. B. Linienbreite vom Layer).
 */
export function parseInputText(type: PropertyFieldType, text: string): PropertyValue | undefined {
  const trimmed = text.trim();
  switch (type) {
    case 'length':
    case 'angle':
    case 'integer': {
      if (trimmed === '') return null;
      const parsed = Number(trimmed.replace(',', '.'));
      if (!Number.isFinite(parsed)) return undefined;
      if (type === 'length') return Math.round(parsed * 100);
      if (type === 'angle') return Math.round(parsed * 1000);
      return Math.round(parsed);
    }
    default:
      return text;
  }
}
