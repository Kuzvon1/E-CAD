import {
  ArticleLimits,
  ArticleUnits,
  DatasheetUrlRules,
  type ArticleAccessoryRef,
  type ArticleData,
  type ArticleDimensions,
  type ArticleKey,
  type ArticlePrice,
} from '../contracts/articles';
import type { EcadResult } from '../contracts/errors';
import {
  ValidationFailure,
  asRec,
  checkKeys,
  fail,
  int,
  oneOf,
  str,
  type Rec,
} from '../model/primitives';
import { ecadError, err, ok } from '../result';
import { readArticleFunctions } from './validateFunctions';

/**
 * Prüfung und Normalisierung von Artikeldaten (M6, ADR 0034/0035). Eine Quelle für Schreiben (ChangeSet),
 * Laden (Projekt und Stamm) und Import. Rein, ohne `URL`-Klasse (core hat keine DOM-/Node-Typen).
 */

const KeyPattern = new RegExp(ArticleLimits.keyPattern);
const CurrencyPattern = new RegExp(ArticleLimits.currencyPattern);
const EclassCodePattern = new RegExp(ArticleLimits.eclassCodePattern);
const EclassVersionPattern = new RegExp(ArticleLimits.eclassVersionPattern);
const PropertyKeyPattern = new RegExp(ArticleLimits.propertyKeyPattern);

// ---------------------------------------------------------------------------
// Schlüssel
// ---------------------------------------------------------------------------

function normalizeKeyPart(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/** Contract `NormalizeArticleKey`: Ränder kürzen, innere Leerzeichenfolgen zu einem Leerzeichen. */
export function normalizeArticleKey(key: ArticleKey): ArticleKey {
  return {
    manufacturer: normalizeKeyPart(key.manufacturer),
    orderNumber: normalizeKeyPart(key.orderNumber),
  };
}

/** Contract `ArticleKeyString`: `Hersteller + NUL + Bestellnummer` nach Normalisierung. */
export function articleKeyString(key: ArticleKey): string {
  const n = normalizeArticleKey(key);
  return `${n.manufacturer}\u0000${n.orderNumber}`;
}

// ---------------------------------------------------------------------------
// Datenblatt-Link
// ---------------------------------------------------------------------------

// eslint-disable-next-line no-control-regex
const ForbiddenUrlChars = /[\s\u0000-\u001f\u007f]/u;
const SchemeSplit = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/(.*)$/su;
// eslint-disable-next-line no-control-regex
const HostPattern = /^(?:\[[0-9A-Fa-f:.]+\]|[^\s\u0000-\u001f\u007f/\\?#@[\]:<>"'`{}|^]+)$/u;
const PortPattern = /^[0-9]{1,5}$/;

function urlFailure(reason: string): EcadResult<never> {
  return err(
    ecadError(
      'VALIDATION_FAILED',
      { reason, field: 'datasheetUrl' },
      `invalid datasheet url: ${reason}`,
    ),
  );
}

/**
 * Contract `ValidateDatasheetUrl`: nur `http`/`https`, Host nicht leer, keine Benutzerdaten (`@`), keine
 * Leer-/Steuerzeichen, keine Rückwärtsschrägstriche, Länge ≤ `datasheetUrlMaxLength`. '' = kein Link.
 * Ergebnis: Schema klein, Rest unverändert.
 */
export function validateDatasheetUrl(url: string): EcadResult<string> {
  if (typeof url !== 'string') return urlFailure('notString');
  if (url === '') return ok('');
  if (url.length > ArticleLimits.datasheetUrlMaxLength) return urlFailure('tooLong');
  if (ForbiddenUrlChars.test(url)) return urlFailure('forbiddenCharacter');
  if (url.includes('\\')) return urlFailure('forbiddenCharacter');
  const m = SchemeSplit.exec(url);
  if (m === null) return urlFailure('invalidScheme');
  const scheme = (m[1] ?? '').toLowerCase();
  if (!(DatasheetUrlRules.allowedSchemes as readonly string[]).includes(scheme)) {
    return urlFailure('invalidScheme');
  }
  const rest = m[2] ?? '';
  const end = rest.search(/[/?#]/);
  const authority = end < 0 ? rest : rest.slice(0, end);
  if (authority.includes('@')) return urlFailure('userInfo');
  if (authority === '') return urlFailure('emptyHost');
  // Host[:Port], IPv6 in eckigen Klammern
  let host = authority;
  let port: string | null = null;
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']');
    if (close < 0) return urlFailure('invalidHost');
    host = authority.slice(0, close + 1);
    const tail = authority.slice(close + 1);
    if (tail !== '') {
      if (!tail.startsWith(':')) return urlFailure('invalidHost');
      port = tail.slice(1);
    }
  } else {
    const colon = authority.indexOf(':');
    if (colon >= 0) {
      host = authority.slice(0, colon);
      port = authority.slice(colon + 1);
    }
  }
  if (host === '') return urlFailure('emptyHost');
  if (!HostPattern.test(host)) return urlFailure('invalidHost');
  if (port !== null && !PortPattern.test(port)) return urlFailure('invalidPort');
  return ok(`${scheme}://${rest}`);
}

// ---------------------------------------------------------------------------
// Artikeldaten
// ---------------------------------------------------------------------------

/**
 * `normalize`: Eingabe wird normalisiert (Schlüssel, Linkschema). `exact`: Eingabe muss bereits normalisiert
 * sein (Schreiben/Laden von Entitäten; sonst `notNormalized`), damit Eindeutigkeitsprüfungen gelten.
 */
export type ArticleDataMode = 'normalize' | 'exact';

export const ArticleDataKeys = [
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
  'functions',
] as const satisfies readonly (keyof ArticleData)[];

/** Übersetzungsfehler, sobald ein Feld von `ArticleData` in `ArticleDataKeys` fehlt (kein stiller Datenverlust). */
type MissingArticleDataKeys = Exclude<keyof ArticleData, (typeof ArticleDataKeys)[number]>;
export const ArticleDataKeysComplete: [MissingArticleDataKeys] extends [never] ? true : never =
  true;

function keyPart(
  v: unknown,
  field: string,
  maxLength: number,
  mode: ArticleDataMode,
  allowEmpty: boolean,
): string {
  if (typeof v !== 'string') fail('notString', field);
  const n = normalizeKeyPart(v);
  if (mode === 'exact' && n !== v) fail('notNormalized', field);
  if (n === '' && allowEmpty) return n;
  if (n.length > maxLength) fail('tooLong', field);
  if (!KeyPattern.test(n)) fail('invalidKey', field);
  return n;
}

function checkPrice(v: unknown, field: string): ArticlePrice | null {
  if (v === null) return null;
  const r = asRec(v, field);
  checkKeys(r, ['amount', 'currency'], field);
  const amount = int(r['amount'], `${field}.amount`, 0, ArticleLimits.maxPriceAmount);
  const currency = r['currency'];
  if (typeof currency !== 'string' || !CurrencyPattern.test(currency)) {
    fail('invalidCurrency', `${field}.currency`);
  }
  return { amount, currency };
}

function dimension(v: unknown, field: string): number | null {
  return v === null ? null : int(v, field, 0, ArticleLimits.maxDimension);
}

function checkDimensions(v: unknown, field: string): ArticleDimensions {
  const r = asRec(v, field);
  checkKeys(r, ['width', 'height', 'depth'], field);
  return {
    width: dimension(r['width'], `${field}.width`),
    height: dimension(r['height'], `${field}.height`),
    depth: dimension(r['depth'], `${field}.depth`),
  };
}

function checkAccessories(
  v: unknown,
  field: string,
  self: ArticleKey,
  mode: ArticleDataMode,
): ArticleAccessoryRef[] {
  if (!Array.isArray(v)) fail('notArray', field);
  if (v.length > ArticleLimits.maxAccessories) fail('tooMany', field);
  const seen = new Set<string>();
  const out: ArticleAccessoryRef[] = [];
  v.forEach((item: unknown, i) => {
    const at = `${field}[${String(i)}]`;
    const r = asRec(item, at);
    checkKeys(r, ['manufacturer', 'orderNumber', 'quantity'], at);
    // Hersteller '' = derselbe wie beim Hauptartikel (Contract `ArticleAccessoryRef`)
    const manufacturer = keyPart(
      r['manufacturer'],
      `${at}.manufacturer`,
      ArticleLimits.manufacturerMaxLength,
      mode,
      true,
    );
    const orderNumber = keyPart(
      r['orderNumber'],
      `${at}.orderNumber`,
      ArticleLimits.orderNumberMaxLength,
      mode,
      false,
    );
    const quantity = int(r['quantity'], `${at}.quantity`, 1, ArticleLimits.maxQuantity);
    const resolved = articleKeyString({
      manufacturer: manufacturer === '' ? self.manufacturer : manufacturer,
      orderNumber,
    });
    if (resolved === articleKeyString(self)) fail('selfReference', at);
    if (seen.has(resolved)) fail('duplicateAccessory', at);
    seen.add(resolved);
    out.push({ manufacturer, orderNumber, quantity });
  });
  return out;
}

function checkProperties(v: unknown, field: string): Record<string, string> {
  const r = asRec(v, field);
  const keys = Object.keys(r);
  if (keys.length > ArticleLimits.maxProperties) fail('tooMany', field);
  const out: Record<string, string> = {};
  for (const k of keys.sort()) {
    const at = `${field}.${k}`;
    if (!PropertyKeyPattern.test(k)) fail('invalidKey', at);
    out[k] = str(r[k], at, ArticleLimits.propertyValueMaxLength);
  }
  return out;
}

/**
 * Prüft die Felder von `ArticleData` in `r` (ohne zusätzliche Schlüssel außer `extraKeys`, z. B. `id`).
 * Wirft `ValidationFailure`. Gibt die normalisierten Daten zurück (feste Schlüsselreihenfolge).
 */
export function readArticleData(
  r: Rec,
  field: string,
  mode: ArticleDataMode,
  extraKeys: readonly string[] = [],
): ArticleData {
  // `functions` ist wahlfrei; `undefined` zählt wie „fehlt“ (ADR 0085).
  const hasFunctions = r['functions'] !== undefined;
  checkKeys(
    r,
    [...extraKeys, ...ArticleDataKeys.filter((k) => k !== 'functions' || hasFunctions)],
    field,
  );
  const manufacturer = keyPart(
    r['manufacturer'],
    `${field}.manufacturer`,
    ArticleLimits.manufacturerMaxLength,
    mode,
    false,
  );
  const orderNumber = keyPart(
    r['orderNumber'],
    `${field}.orderNumber`,
    ArticleLimits.orderNumberMaxLength,
    mode,
    false,
  );
  const typeDesignation = str(
    r['typeDesignation'],
    `${field}.typeDesignation`,
    ArticleLimits.typeDesignationMaxLength,
  );
  const description = str(
    r['description'],
    `${field}.description`,
    ArticleLimits.descriptionMaxLength,
  );
  const category = str(r['category'], `${field}.category`, ArticleLimits.categoryMaxLength);
  const unit = oneOf(r['unit'], ArticleUnits, `${field}.unit`);
  const price = checkPrice(r['price'], `${field}.price`);
  const dimensions = checkDimensions(r['dimensions'], `${field}.dimensions`);

  const rawUrl = r['datasheetUrl'];
  if (typeof rawUrl !== 'string') fail('notString', `${field}.datasheetUrl`);
  const url = validateDatasheetUrl(rawUrl);
  if (!url.ok) fail('invalidUrl', `${field}.datasheetUrl`);
  if (mode === 'exact' && url.value !== rawUrl) fail('notNormalized', `${field}.datasheetUrl`);

  const eclassCode = r['eclassCode'];
  if (typeof eclassCode !== 'string') fail('notString', `${field}.eclassCode`);
  if (eclassCode !== '' && !EclassCodePattern.test(eclassCode)) {
    fail('invalidEclassCode', `${field}.eclassCode`);
  }
  const eclassVersion = r['eclassVersion'];
  if (typeof eclassVersion !== 'string') fail('notString', `${field}.eclassVersion`);
  if (eclassVersion !== '' && !EclassVersionPattern.test(eclassVersion)) {
    fail('invalidEclassVersion', `${field}.eclassVersion`);
  }
  const accessories = checkAccessories(
    r['accessories'],
    `${field}.accessories`,
    { manufacturer, orderNumber },
    mode,
  );
  const properties = checkProperties(r['properties'], `${field}.properties`);
  return {
    manufacturer,
    orderNumber,
    typeDesignation,
    description,
    category,
    unit,
    price,
    dimensions,
    datasheetUrl: url.value,
    eclassCode,
    eclassVersion,
    accessories,
    properties,
    ...(hasFunctions
      ? { functions: readArticleFunctions(r['functions'], `${field}.functions`, mode) }
      : {}),
  };
}

/**
 * Contract `ValidateArticleData`: Grenzen, Muster, Link, ECLASS, Zubehör (kein Selbstbezug, keine Doppelten),
 * Merkmale. Gibt NORMALISIERTE Daten zurück (neues Objekt). Fehler → `VALIDATION_FAILED` mit `params.reason`
 * und `params.field`.
 */
export function validateArticleData(data: unknown): EcadResult<ArticleData> {
  try {
    return ok(readArticleData(asRec(data, 'article'), 'article', 'normalize'));
  } catch (e) {
    if (e instanceof ValidationFailure) {
      return err(
        ecadError(
          'VALIDATION_FAILED',
          { reason: e.reason, field: e.field },
          `invalid article data: ${e.reason} (${e.field})`,
        ),
      );
    }
    throw e;
  }
}
