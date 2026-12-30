import { ArticleDataKeys, canonicalJson, validateArticleData } from '@ecad/core';
import {
  type ArticleAccessoryRef,
  type ArticleData,
  type ArticleKey,
  type ArticleUnit,
  type EcadError,
  type Language,
} from '@ecad/core/contracts';
import {
  EmptyFunctionsForm,
  formToFunctions,
  functionsToForm,
  type FunctionsForm,
  type FunctionsFormError,
} from './functionForm';

/**
 * Formularmodell des Artikels (Texte statt Zahlen) und die Umrechnung von/nach `ArticleData`. Rein und
 * ohne React, damit die Eingabelogik (Dezimalkomma, Skalierung, ECLASS-Schreibweise) testbar bleibt.
 *
 * Skalierungen: Preis 1/10 000, Maße 1/100 mm (Eingabe in mm), Zubehörmenge 1/1000.
 */

export interface AccessoryForm {
  readonly manufacturer: string;
  readonly orderNumber: string;
  readonly quantity: string;
}
export interface PropertyForm {
  readonly key: string;
  readonly value: string;
}
export interface ArticleForm {
  readonly manufacturer: string;
  readonly orderNumber: string;
  readonly typeDesignation: string;
  readonly description: string;
  readonly category: string;
  readonly unit: ArticleUnit;
  readonly price: string;
  readonly currency: string;
  readonly width: string;
  readonly height: string;
  readonly depth: string;
  readonly datasheetUrl: string;
  readonly eclassCode: string;
  readonly eclassVersion: string;
  readonly accessories: readonly AccessoryForm[];
  readonly properties: readonly PropertyForm[];
  readonly functions: FunctionsForm;
}

export const EmptyArticleForm: ArticleForm = {
  manufacturer: '',
  orderNumber: '',
  typeDesignation: '',
  description: '',
  category: '',
  unit: 'piece',
  price: '',
  currency: 'EUR',
  width: '',
  height: '',
  depth: '',
  datasheetUrl: '',
  eclassCode: '',
  eclassVersion: '',
  accessories: [],
  properties: [],
  functions: EmptyFunctionsForm,
};

const PriceDigits = 4;
const DimensionDigits = 2;
const QuantityDigits = 3;

/**
 * Dezimaltext → ganzzahlig skalierter Wert (`digits` Nachkommastellen). Komma oder Punkt als Dezimalzeichen;
 * enthält der Text beide, gilt das letzte als Dezimalzeichen und das andere als Tausendertrennzeichen.
 * Mehr Nachkommastellen als `digits`, Vorzeichen, Exponent und Text → `null`.
 */
export function parseScaled(text: string, digits: number): number | null {
  const cleaned = text.trim().replace(/[\s\u202f]/g, '');
  if (cleaned === '') return null;
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  const decimalAt = Math.max(lastComma, lastDot);
  const integerPart = decimalAt < 0 ? cleaned : cleaned.slice(0, decimalAt);
  const fraction = decimalAt < 0 ? '' : cleaned.slice(decimalAt + 1);
  const hasBoth = lastComma >= 0 && lastDot >= 0;
  const grouped = hasBoth ? integerPart.replace(/[.,]/g, '') : integerPart;
  if (decimalAt >= 0 && fraction === '') return null;
  if (!/^\d+$/.test(grouped) || (fraction !== '' && !/^\d+$/.test(fraction))) return null;
  if (!hasBoth && /[.,]/.test(integerPart)) return null;
  if (fraction.length > digits) return null;
  const value = Number(grouped + fraction.padEnd(digits, '0'));
  return Number.isSafeInteger(value) ? value : null;
}

/** Skalierter Wert → Text mit Dezimalzeichen, ohne überflüssige Nullen (mindestens `minDigits` Stellen). */
export function formatScaled(
  value: number,
  digits: number,
  separator: ',' | '.',
  minDigits = 0,
): string {
  const negative = value < 0;
  const abs = String(Math.abs(Math.trunc(value))).padStart(digits + 1, '0');
  const integer = abs.slice(0, abs.length - digits);
  let fraction = abs.slice(abs.length - digits).replace(/0+$/, '');
  fraction = fraction.padEnd(minDigits, '0');
  return `${negative ? '-' : ''}${integer}${fraction === '' ? '' : separator + fraction}`;
}

/** ECLASS-Code: acht Ziffern (auch mit Trennzeichen) → `NN-NN-NN-NN`; sonst unverändert. */
export function normalizeEclassInput(text: string): string {
  const digits = text.replace(/[\s.-]/g, '');
  return /^\d{8}$/.test(digits) ? digits.replace(/(\d{2})(?=\d)/g, '$1-') : text.trim();
}

export function articleToForm(data: ArticleData | null, separator: ',' | '.'): ArticleForm {
  if (data === null) return EmptyArticleForm;
  return {
    manufacturer: data.manufacturer,
    orderNumber: data.orderNumber,
    typeDesignation: data.typeDesignation,
    description: data.description,
    category: data.category,
    unit: data.unit,
    price: data.price === null ? '' : formatScaled(data.price.amount, PriceDigits, separator, 2),
    currency: data.price?.currency ?? 'EUR',
    width: dimensionText(data.dimensions.width, separator),
    height: dimensionText(data.dimensions.height, separator),
    depth: dimensionText(data.dimensions.depth, separator),
    datasheetUrl: data.datasheetUrl,
    eclassCode: data.eclassCode,
    eclassVersion: data.eclassVersion,
    accessories: data.accessories.map((a) => ({
      manufacturer: a.manufacturer,
      orderNumber: a.orderNumber,
      quantity: formatScaled(a.quantity, QuantityDigits, separator),
    })),
    properties: Object.entries(data.properties).map(([key, value]) => ({ key, value })),
    functions: functionsToForm(data.functions),
  };
}

function dimensionText(value: number | null, separator: ',' | '.'): string {
  return value === null ? '' : formatScaled(value, DimensionDigits, separator);
}

export type ArticleFormResult =
  | { readonly ok: true; readonly data: ArticleData }
  | {
      readonly ok: false;
      /** Feldname des Formulars (für die Anzeige) und Grund. */
      readonly field: string;
      readonly reason: 'invalidNumber' | 'invalidArticle';
      readonly error?: EcadError;
    }
  | {
      readonly ok: false;
      readonly field: 'functions';
      readonly reason: 'invalidFunctions';
      readonly functions: FunctionsFormError;
    };

function numberField(
  text: string,
  field: string,
  digits: number,
): { ok: true; value: number | null } | { ok: false; field: string } {
  if (text.trim() === '') return { ok: true, value: null };
  const value = parseScaled(text, digits);
  return value === null ? { ok: false, field } : { ok: true, value };
}

/** `language`: Sprache der Kurzschreibweise, in der Fehlerstellen genannt werden. */
export function formToArticle(form: ArticleForm, language: Language = 'de'): ArticleFormResult {
  const price = numberField(form.price, 'price', PriceDigits);
  if (!price.ok) return { ok: false, field: price.field, reason: 'invalidNumber' };
  const width = numberField(form.width, 'width', DimensionDigits);
  if (!width.ok) return { ok: false, field: width.field, reason: 'invalidNumber' };
  const height = numberField(form.height, 'height', DimensionDigits);
  if (!height.ok) return { ok: false, field: height.field, reason: 'invalidNumber' };
  const depth = numberField(form.depth, 'depth', DimensionDigits);
  if (!depth.ok) return { ok: false, field: depth.field, reason: 'invalidNumber' };
  const accessories: ArticleAccessoryRef[] = [];
  for (const a of form.accessories) {
    const quantity = parseScaled(a.quantity, QuantityDigits);
    if (quantity === null || quantity <= 0) {
      return { ok: false, field: 'accessories', reason: 'invalidNumber' };
    }
    accessories.push({ manufacturer: a.manufacturer.trim(), orderNumber: a.orderNumber, quantity });
  }
  const properties: Record<string, string> = {};
  for (const p of form.properties) {
    if (p.key.trim() === '' && p.value.trim() === '') continue;
    properties[p.key.trim()] = p.value;
  }
  const functions = formToFunctions(form.functions, language);
  if (!functions.ok) {
    return {
      ok: false,
      field: 'functions',
      reason: 'invalidFunctions',
      functions: functions.error,
    };
  }
  const checked = validateArticleData({
    manufacturer: form.manufacturer,
    orderNumber: form.orderNumber,
    typeDesignation: form.typeDesignation,
    description: form.description,
    category: form.category,
    unit: form.unit,
    price: price.value === null ? null : { amount: price.value, currency: form.currency.trim() },
    dimensions: { width: width.value, height: height.value, depth: depth.value },
    datasheetUrl: form.datasheetUrl.trim(),
    eclassCode: normalizeEclassInput(form.eclassCode),
    eclassVersion: form.eclassVersion.trim(),
    accessories,
    properties,
    functions: functions.functions,
  });
  if (!checked.ok) {
    return { ok: false, field: 'article', reason: 'invalidArticle', error: checked.error };
  }
  return { ok: true, data: checked.value };
}

/** Nur die fachlichen Felder (ohne `libraryId`/`modifiedAt`/`id`), wie Main sie akzeptiert. */
export function toArticleData(source: ArticleData): ArticleData {
  const out: Record<string, unknown> = {};
  for (const key of ArticleDataKeys) out[key] = source[key];
  return out as unknown as ArticleData;
}

/** Unabhängig von der Schlüsselreihenfolge: Projektdatei und Stamm speichern verschachtelte Felder verschieden sortiert. */
export function sameData(a: ArticleData, b: ArticleData): boolean {
  return canonicalJson(toArticleData(a)) === canonicalJson(toArticleData(b));
}

/** Schlüssel des Zubehörs; leerer Hersteller = der des Artikels. */
export const accessoryKeys = (article: ArticleData): readonly ArticleKey[] =>
  article.accessories.map((a) => ({
    manufacturer: a.manufacturer === '' ? article.manufacturer : a.manufacturer,
    orderNumber: a.orderNumber,
  }));

/** Eindeutiger Text eines Schlüssels, z. B. für Auswahlmengen. */
export function keyText(key: {
  readonly manufacturer: string;
  readonly orderNumber: string;
}): string {
  return `${key.manufacturer}\u0000${key.orderNumber}`;
}
