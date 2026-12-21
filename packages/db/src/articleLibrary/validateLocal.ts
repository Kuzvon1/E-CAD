import {
  ArticleLimits,
  ArticleUnits,
  ecadError,
  err,
  ok,
  type ArticleAccessoryRef,
  type ArticleData,
  type ArticleUnit,
  type EcadResult,
} from '@ecad/core';
import { normalizeKeyPart } from './articleCodec';

/**
 * Lokale Prüfung der Artikeldaten (Übergangslösung, bis core `validateArticleData` aus M6 T1 vorliegt).
 * Nach dem T1-Merge in `store.ts` durch `validateArticleData` aus `@ecad/core` ersetzen (Typ `ArticleValidator`).
 */
export type ArticleValidator = (data: unknown) => EcadResult<ArticleData>;

const keyRe = new RegExp(ArticleLimits.keyPattern);
const currencyRe = new RegExp(ArticleLimits.currencyPattern);
const eclassRe = new RegExp(ArticleLimits.eclassCodePattern);
const eclassVersionRe = new RegExp(ArticleLimits.eclassVersionPattern);
const propertyKeyRe = new RegExp(ArticleLimits.propertyKeyPattern);
// eslint-disable-next-line no-control-regex -- Steuerzeichen sind im Link verboten
const badUrlChars = /[\s\x00-\x1f\x7f]/;

const FIELDS = new Set([
  'manufacturer',
  'orderNumber',
  'typeDesignation',
  'description',
  'category',
  'unit',
  'price',
  'dimensions',
  'datasheetUrl',
  'eclassCode',
  'eclassVersion',
  'accessories',
  'properties',
]);

function bad(field: string, reason: string): EcadResult<never> {
  return err(ecadError('VALIDATION_FAILED', { field, reason }, `${field}: ${reason}`));
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isInt(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
}

function text(v: unknown, field: string, max: number): EcadResult<string> {
  if (typeof v !== 'string') return bad(field, 'notString');
  if (v.length > max) return bad(field, 'tooLong');
  return ok(v);
}

function key(v: unknown, field: string, max: number): EcadResult<string> {
  if (typeof v !== 'string') return bad(field, 'notString');
  const n = normalizeKeyPart(v);
  if (n.length === 0 || n.length > max || !keyRe.test(n)) return bad(field, 'invalidKey');
  return ok(n);
}

function url(v: unknown): EcadResult<string> {
  if (typeof v !== 'string') return bad('datasheetUrl', 'notString');
  if (v === '') return ok('');
  if (v.length > ArticleLimits.datasheetUrlMaxLength) return bad('datasheetUrl', 'tooLong');
  if (badUrlChars.test(v)) return bad('datasheetUrl', 'invalidUrl');
  const m = /^(https?):\/\/([^/?#]*)(.*)$/i.exec(v);
  if (m === null) return bad('datasheetUrl', 'invalidUrl');
  const authority = m[2] ?? '';
  if (authority === '' || authority.includes('@')) return bad('datasheetUrl', 'invalidUrl');
  return ok(`${(m[1] ?? '').toLowerCase()}://${authority}${m[3] ?? ''}`);
}

export const validateArticleDataLocal: ArticleValidator = (input) => {
  if (!isRecord(input)) return bad('', 'notObject');
  for (const k of Object.keys(input)) if (!FIELDS.has(k)) return bad(k, 'unknownField');

  const manufacturer = key(
    input['manufacturer'],
    'manufacturer',
    ArticleLimits.manufacturerMaxLength,
  );
  if (!manufacturer.ok) return manufacturer;
  const orderNumber = key(input['orderNumber'], 'orderNumber', ArticleLimits.orderNumberMaxLength);
  if (!orderNumber.ok) return orderNumber;
  const typeDesignation = text(
    input['typeDesignation'],
    'typeDesignation',
    ArticleLimits.typeDesignationMaxLength,
  );
  if (!typeDesignation.ok) return typeDesignation;
  const description = text(input['description'], 'description', ArticleLimits.descriptionMaxLength);
  if (!description.ok) return description;
  const category = text(input['category'], 'category', ArticleLimits.categoryMaxLength);
  if (!category.ok) return category;

  const unit = input['unit'];
  if (typeof unit !== 'string' || !(ArticleUnits as readonly string[]).includes(unit)) {
    return bad('unit', 'invalidUnit');
  }

  let price: ArticleData['price'] = null;
  const rawPrice = input['price'];
  if (rawPrice !== null) {
    if (!isRecord(rawPrice)) return bad('price', 'notObject');
    const amount = rawPrice['amount'];
    const currency = rawPrice['currency'];
    if (!isInt(amount, 0, ArticleLimits.maxPriceAmount)) return bad('price', 'invalidAmount');
    if (typeof currency !== 'string' || !currencyRe.test(currency))
      return bad('price', 'invalidCurrency');
    price = { amount, currency };
  }

  const rawDim = input['dimensions'];
  if (!isRecord(rawDim)) return bad('dimensions', 'notObject');
  const dims: Record<'width' | 'height' | 'depth', number | null> = {
    width: null,
    height: null,
    depth: null,
  };
  for (const d of ['width', 'height', 'depth'] as const) {
    const v = rawDim[d];
    if (v === null) continue;
    if (!isInt(v, 0, ArticleLimits.maxDimension)) return bad('dimensions', `invalid.${d}`);
    dims[d] = v;
  }

  const datasheetUrl = url(input['datasheetUrl']);
  if (!datasheetUrl.ok) return datasheetUrl;

  const eclassCode = input['eclassCode'];
  if (typeof eclassCode !== 'string' || (eclassCode !== '' && !eclassRe.test(eclassCode))) {
    return bad('eclassCode', 'invalidEclass');
  }
  const eclassVersion = input['eclassVersion'];
  if (
    typeof eclassVersion !== 'string' ||
    (eclassVersion !== '' && !eclassVersionRe.test(eclassVersion))
  ) {
    return bad('eclassVersion', 'invalidEclassVersion');
  }

  const rawAcc = input['accessories'];
  if (!Array.isArray(rawAcc) || rawAcc.length > ArticleLimits.maxAccessories) {
    return bad('accessories', 'invalid');
  }
  const accessories: ArticleAccessoryRef[] = [];
  const seen = new Set<string>();
  for (const a of rawAcc as unknown[]) {
    if (!isRecord(a)) return bad('accessories', 'notObject');
    const m = key(a['manufacturer'], 'accessories', ArticleLimits.manufacturerMaxLength);
    if (!m.ok) return m;
    const o = key(a['orderNumber'], 'accessories', ArticleLimits.orderNumberMaxLength);
    if (!o.ok) return o;
    const q = a['quantity'];
    if (!isInt(q, 1, ArticleLimits.maxQuantity)) return bad('accessories', 'invalidQuantity');
    if (m.value === manufacturer.value && o.value === orderNumber.value) {
      return bad('accessories', 'selfReference');
    }
    const id = `${m.value}\u0000${o.value}`;
    if (seen.has(id)) return bad('accessories', 'duplicate');
    seen.add(id);
    accessories.push({ manufacturer: m.value, orderNumber: o.value, quantity: q });
  }

  const rawProps = input['properties'];
  if (!isRecord(rawProps)) return bad('properties', 'notObject');
  const propKeys = Object.keys(rawProps);
  if (propKeys.length > ArticleLimits.maxProperties) return bad('properties', 'tooMany');
  const properties: Record<string, string> = {};
  for (const k of propKeys) {
    const v = rawProps[k];
    if (!propertyKeyRe.test(k)) return bad('properties', 'invalidKey');
    if (typeof v !== 'string' || v.length > ArticleLimits.propertyValueMaxLength) {
      return bad('properties', 'invalidValue');
    }
    properties[k] = v;
  }

  return ok({
    manufacturer: manufacturer.value,
    orderNumber: orderNumber.value,
    typeDesignation: typeDesignation.value,
    description: description.value,
    category: category.value,
    unit: unit as ArticleUnit,
    price,
    dimensions: dims,
    datasheetUrl: datasheetUrl.value,
    eclassCode,
    eclassVersion,
    accessories,
    properties,
  });
};
