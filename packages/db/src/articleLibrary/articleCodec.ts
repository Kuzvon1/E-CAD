import type { ArticleAccessoryRef, ArticleData, ArticleFunction, ArticleKey } from '@ecad/core';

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

/**
 * Kanonische JSON-Form (feste Feldreihenfolge, sortierte Merkmale) → gleiche Daten ergeben gleichen Text.
 * Die Form ist über `Required<ArticleData>` geprüft: Ein neues Feld, das hier fehlt, ist ein Übersetzungsfehler.
 * `functions` fehlt im Text, wenn es im Artikel fehlt (`undefined`); alte Artikel bleiben dadurch bytegleich.
 */
export function serializeArticle(data: ArticleData): string {
  const properties: Record<string, string> = {};
  for (const key of Object.keys(data.properties).sort()) {
    properties[key] = data.properties[key] ?? '';
  }
  const out: { readonly [K in keyof Required<ArticleData>]: ArticleData[K] } = {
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
    functions: data.functions?.map(serializableFunction),
  };
  return JSON.stringify(out);
}

function serializableFunction(f: ArticleFunction): ArticleFunction {
  const out: { readonly [K in keyof Required<ArticleFunction>]: ArticleFunction[K] } = {
    kind: f.kind,
    contactKind: f.contactKind,
    circuit: f.circuit,
    poles: f.poles,
    symbol:
      f.symbol === undefined ? undefined : { libraryId: f.symbol.libraryId, key: f.symbol.key },
    text: f.text,
  };
  return out;
}

/** Zählspalten des Stamms (Stand 2), Reihenfolge wie in `CountColumns`. */
export const CountColumns = [
  'has_functions',
  'contacts_no',
  'contacts_nc',
  'contacts_co',
  'has_accessories',
] as const;

/** Pole je Kontaktart über alle Funktionen, dazu die beiden Merker. Nur zur Vorauswahl. */
export function countsFor(data: ArticleData): number[] {
  const poles = { NO: 0, NC: 0, CO: 0 };
  for (const f of data.functions ?? []) {
    if (f.contactKind !== null) poles[f.contactKind] += f.poles.length;
  }
  // Die leere Liste zählt nicht: Ein Artikel ohne elektrische Funktion deckt nie etwas ab.
  const hasFunctions = (data.functions?.length ?? 0) > 0 ? 1 : 0;
  return [hasFunctions, poles.NO, poles.NC, poles.CO, data.accessories.length > 0 ? 1 : 0];
}

/** Gespeichertes JSON lesen; die Prüfung der Form übernimmt der Aufrufer (fremde Datei). */
export function parseArticleJson(json: string): unknown {
  return JSON.parse(json) as unknown;
}
