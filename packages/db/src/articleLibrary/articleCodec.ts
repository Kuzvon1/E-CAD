import type {
  ArticleAccessoryRef,
  ArticleData,
  ArticleKey,
  ArticleLibraryRecord,
} from '@ecad/core';

/** Normalisiert einen Schlüssel (wie core `normalizeArticleKey`): Ränder weg, innere Leerzeichen zusammen. */
export function normalizeKeyPart(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export function normalizeKey(key: ArticleKey): ArticleKey {
  return {
    manufacturer: normalizeKeyPart(key.manufacturer),
    orderNumber: normalizeKeyPart(key.orderNumber),
  };
}

/**
 * Sortierschlüssel für „natürliche“ Reihenfolge bei binärem Vergleich: Ziffernfolgen werden um ihre Länge
 * ergänzt (ohne führende Nullen), sodass `A2` vor `A10` kommt. Steuerzeichen sind in Schlüsseln verboten,
 * deshalb eindeutige Marker. Vergleich in SQLite ist codepunktbasiert (UTF-8 binär).
 */
export function naturalSortKey(value: string): string {
  return value.replace(/\d+/g, (run) => {
    const digits = run.replace(/^0+(?=\d)/, '');
    return `\u0003${String.fromCharCode(0x30 + Math.min(digits.length, 0x1000))}${digits}`;
  });
}

export function sortKeyFor(key: ArticleKey): string {
  return `${naturalSortKey(key.manufacturer)}\u0002${naturalSortKey(key.orderNumber)}`;
}

/** Text für die Wortsuche (klein geschrieben). */
export function searchTextFor(data: ArticleData): string {
  return [
    data.manufacturer,
    data.orderNumber,
    data.typeDesignation,
    data.description,
    data.category,
    data.eclassCode,
  ]
    .join('\n')
    .toLowerCase();
}

/** Kanonische JSON-Form (feste Feldreihenfolge, sortierte Merkmale) → gleiche Daten ergeben gleichen Text. */
export function serializeArticle(data: ArticleData): string {
  const properties: Record<string, string> = {};
  for (const key of Object.keys(data.properties).sort()) {
    properties[key] = data.properties[key] ?? '';
  }
  return JSON.stringify({
    manufacturer: data.manufacturer,
    orderNumber: data.orderNumber,
    typeDesignation: data.typeDesignation,
    description: data.description,
    category: data.category,
    unit: data.unit,
    price:
      data.price === null ? null : { amount: data.price.amount, currency: data.price.currency },
    dimensions: {
      width: data.dimensions.width,
      height: data.dimensions.height,
      depth: data.dimensions.depth,
    },
    datasheetUrl: data.datasheetUrl,
    eclassCode: data.eclassCode,
    eclassVersion: data.eclassVersion,
    accessories: data.accessories.map((a): ArticleAccessoryRef => ({
      manufacturer: a.manufacturer,
      orderNumber: a.orderNumber,
      quantity: a.quantity,
    })),
    properties,
  });
}

export function recordFromRow(
  libraryId: string,
  modifiedAt: string,
  json: string,
): ArticleLibraryRecord {
  const data = JSON.parse(json) as ArticleData;
  return { ...data, libraryId, modifiedAt };
}
