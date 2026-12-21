import type { ArticleData, EcadResult } from '@ecad/core';
import { ArticleLimits as AL, ArticleUnits, ecadError, err, ok } from '@ecad/core';

/**
 * Lokale Prüfung der Artikeldaten (Spiegel der Regeln aus `ArticleLimits`, Contract `articles.ts`).
 * ÜBERGANG: Bis die core-Funktion `validateArticleData` (M6 T1) gemergt ist, nutzt `mapArticleRows`
 * diese Datei. Nach dem Merge in `articleMapping.ts` `validateArticleData` aus `@ecad/core` übergeben und
 * diese Datei löschen (siehe Übergabe T3).
 */

const keyRe = new RegExp(AL.keyPattern);
const currencyRe = new RegExp(AL.currencyPattern);
const eclassRe = new RegExp(AL.eclassCodePattern);
const eclassVersionRe = new RegExp(AL.eclassVersionPattern);
const propertyKeyRe = new RegExp(AL.propertyKeyPattern);

function bad(field: string, reason: string): EcadResult<never> {
  return err(ecadError('VALIDATION_FAILED', { field, reason }, `${field}: ${reason}`));
}

function checkUrl(url: string): boolean {
  if (url === '') return true;
  if (url.length > AL.datasheetUrlMaxLength) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\s\x00-\x1f\x7f]/.test(url)) return false;
  const m = /^https?:\/\/([^/?#]*)/i.exec(url);
  if (m === null) return false;
  const authority = m[1] ?? '';
  return authority !== '' && !authority.includes('@');
}

export function validateArticleDataFallback(data: unknown): EcadResult<ArticleData> {
  if (typeof data !== 'object' || data === null) return bad('', 'notObject');
  const d = data as ArticleData;
  if (
    typeof d.manufacturer !== 'string' ||
    d.manufacturer.length > AL.manufacturerMaxLength ||
    !keyRe.test(d.manufacturer)
  ) {
    return bad('manufacturer', 'invalid');
  }
  if (
    typeof d.orderNumber !== 'string' ||
    d.orderNumber.length > AL.orderNumberMaxLength ||
    !keyRe.test(d.orderNumber)
  ) {
    return bad('orderNumber', 'invalid');
  }
  if (
    typeof d.typeDesignation !== 'string' ||
    d.typeDesignation.length > AL.typeDesignationMaxLength
  )
    return bad('typeDesignation', 'tooLong');
  if (typeof d.description !== 'string' || d.description.length > AL.descriptionMaxLength)
    return bad('description', 'tooLong');
  if (typeof d.category !== 'string' || d.category.length > AL.categoryMaxLength)
    return bad('category', 'tooLong');
  if (!ArticleUnits.includes(d.unit)) return bad('unit', 'invalid');
  if (d.price !== null) {
    if (
      !Number.isSafeInteger(d.price.amount) ||
      d.price.amount < 0 ||
      d.price.amount > AL.maxPriceAmount
    )
      return bad('price', 'invalid');
    if (!currencyRe.test(d.price.currency)) return bad('currency', 'invalid');
  }
  for (const k of ['width', 'height', 'depth'] as const) {
    const v = d.dimensions[k];
    if (v !== null && (!Number.isSafeInteger(v) || v < 0 || v > AL.maxDimension))
      return bad(k, 'invalid');
  }
  if (typeof d.datasheetUrl !== 'string' || !checkUrl(d.datasheetUrl))
    return bad('datasheetUrl', 'invalid');
  if (d.eclassCode !== '' && !eclassRe.test(d.eclassCode)) return bad('eclassCode', 'invalid');
  if (d.eclassVersion !== '' && !eclassVersionRe.test(d.eclassVersion))
    return bad('eclassVersion', 'invalid');
  if (d.accessories.length > AL.maxAccessories) return bad('accessories', 'tooMany');
  const seen = new Set<string>();
  for (const a of d.accessories) {
    const key = `${a.manufacturer}\u0000${a.orderNumber}`;
    if (
      seen.has(key) ||
      key === `${d.manufacturer}\u0000${d.orderNumber}` ||
      !keyRe.test(a.orderNumber) ||
      !keyRe.test(a.manufacturer) ||
      !Number.isSafeInteger(a.quantity) ||
      a.quantity < 1 ||
      a.quantity > AL.maxQuantity
    ) {
      return bad('accessories', 'invalid');
    }
    seen.add(key);
  }
  const keys = Object.keys(d.properties);
  if (keys.length > AL.maxProperties) return bad('properties', 'tooMany');
  for (const k of keys) {
    if (!propertyKeyRe.test(k)) return bad('properties', 'invalidKey');
    if ((d.properties[k] ?? '').length > AL.propertyValueMaxLength)
      return bad('properties', 'tooLong');
  }
  return ok(d);
}
