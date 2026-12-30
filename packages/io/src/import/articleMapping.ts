import type {
  ArticleAccessoryRef,
  ArticleData,
  ArticleFunction,
  ArticleImportField,
  ArticleImportMapping,
  ArticleImportPreview,
  ArticleImportRowError,
  ArticleImportRowErrorReason,
  ArticleUnit,
  EcadResult,
  FunctionNotationError,
  Language,
  TabularCell,
  TabularSheet,
} from '@ecad/core';
import {
  ArticleImportFields,
  ArticleImportLimits,
  ArticleImportModes,
  ArticleLimits as AL,
  ArticleUnits,
  MoneyScale,
  QuantityScale,
  TabularImportLimits as TL,
  err,
  ok,
  parseFunctionNotation,
  validateArticleData,
} from '@ecad/core';
import { normalizeDecimalText, scaleDecimal } from './decimal';
import { fail, guarded, toValidationError } from './failure';

// ---------------------------------------------------------------------------
// Vorschlag
// ---------------------------------------------------------------------------

/** Kopftext normalisieren: ohne Klammerzusätze, klein, Umlaute vereinfacht, nur a–z0–9. */
function normalizeHeader(text: string): string {
  // Gekürzt: viele offene Klammern wären sonst quadratisch.
  return text
    .slice(0, 200)
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .toLowerCase()
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]/g, '');
}

/** Eigene Synonymliste (de/en); keine Nachbildung herstellerspezifischer Exportformate. */
const Synonyms: Readonly<Record<ArticleImportField, readonly string[]>> = {
  manufacturer: [
    'hersteller',
    'manufacturer',
    'fabrikat',
    'marke',
    'brand',
    'vendor',
    'herstellername',
  ],
  orderNumber: [
    'bestellnummer',
    'bestellnr',
    'bestellno',
    'artikelnummer',
    'artikelnr',
    'artnr',
    'artikelno',
    'ordernumber',
    'orderno',
    'ordernr',
    'orderingcode',
    'partnumber',
    'partno',
    'mpn',
    'sku',
    'materialnummer',
    'bestellnummerhersteller',
  ],
  typeDesignation: [
    'typ',
    'typbezeichnung',
    'typenbezeichnung',
    'type',
    'typedesignation',
    'modell',
    'model',
  ],
  description: [
    'bezeichnung',
    'beschreibung',
    'description',
    'artikelbezeichnung',
    'kurztext',
    'langtext',
    'name',
    'benennung',
  ],
  category: ['warengruppe', 'kategorie', 'category', 'gruppe', 'productgroup', 'produktgruppe'],
  unit: ['einheit', 'mengeneinheit', 'me', 'unit', 'uom'],
  price: [
    'preis',
    'listenpreis',
    'einzelpreis',
    'stueckpreis',
    'nettopreis',
    'price',
    'unitprice',
    'listprice',
  ],
  currency: ['waehrung', 'wahrung', 'currency', 'whr'],
  width: ['breite', 'width'],
  height: ['hohe', 'hoehe', 'height'],
  depth: ['tiefe', 'depth'],
  datasheetUrl: [
    'datenblatt',
    'datenblattlink',
    'datenblatturl',
    'datasheet',
    'datasheeturl',
    'link',
    'url',
  ],
  eclassCode: ['eclass', 'eclasscode', 'eclassklasse'],
  eclassVersion: ['eclassversion', 'eclassrelease'],
  accessories: ['zubehor', 'zubehoer', 'accessories', 'accessory', 'mehrfachartikel'],
  functions: ['funktionen', 'kontakte', 'functions', 'contacts'],
};

const SynonymIndex: ReadonlyMap<string, ArticleImportField> = (() => {
  const m = new Map<string, ArticleImportField>();
  for (const f of ArticleImportFields) for (const s of Synonyms[f]) if (!m.has(s)) m.set(s, f);
  return m;
})();

function cellText(cell: TabularCell | null | undefined): string {
  if (cell === null || cell === undefined || cell.kind === 'error') return '';
  return cell.value.trim();
}

function isBlankRow(row: readonly (TabularCell | null)[]): boolean {
  for (const c of row) if (cellText(c) !== '') return false;
  return true;
}

const SymbolCurrency: Readonly<Record<string, string>> = { '€': 'EUR', $: 'USD' };

/** Währungszeichen/-code am Rand eines Preistexts abtrennen. */
function splitCurrency(text: string): { number: string; currency: string | null } {
  const t = text.trim();
  const lead = /^([€$]|[A-Za-z]{3})\s*(?=[\d.,\s'])/.exec(t);
  const trail = lead === null ? /(?<=[\d.,])\s*([€$]|[A-Za-z]{3})$/.exec(t) : null;
  const edge = (lead ?? trail)?.[1];
  if (edge === undefined) return { number: t, currency: null };
  return {
    number: lead !== null ? t.slice(lead[0].length) : t.slice(0, trail?.index),
    currency: SymbolCurrency[edge] ?? edge.toUpperCase(),
  };
}

/** Datenzeilen, die für den Vorschlag des Dezimalzeichens gelesen werden. */
const DecimalSampleRows = 200;

/**
 * Eine Textzelle stimmt für ein Dezimalzeichen, wenn sie nur mit diesem eine gültige Zahl ist. Mehrdeutige
 * (`1.500`) und ganze Zahlen zählen nicht; bei Gleichstand gilt `fallback`.
 */
function proposeDecimalSeparator(
  sheet: TabularSheet,
  firstRow: number,
  columns: Readonly<Partial<Record<ArticleImportField, number>>>,
  fallback: ',' | '.',
): ',' | '.' {
  let comma = 0;
  let point = 0;
  const end = Math.min(sheet.rows.length, firstRow + DecimalSampleRows);
  for (const field of ['price', 'width', 'height', 'depth'] as const) {
    const column = columns[field];
    if (column === undefined) continue;
    for (let r = firstRow; r < end; r++) {
      const cell = (sheet.rows[r] as readonly (TabularCell | null)[])[column];
      if (cell?.kind !== 'text') continue;
      const text = field === 'price' ? splitCurrency(cell.value).number : cell.value;
      const asComma = normalizeDecimalText(text, ',') !== null;
      const asPoint = normalizeDecimalText(text, '.') !== null;
      if (asComma && !asPoint) comma++;
      if (asPoint && !asComma) point++;
    }
  }
  if (comma === point) return fallback;
  return comma > point ? ',' : '.';
}

/**
 * Zuordnung aus den Spaltenköpfen vorschlagen. Kopfzeile = erste nichtleere Zeile; keine Kopfzeile
 * (leeres Blatt) → `headerRow` 0. `sheetIndex` bleibt 0 (der Aufrufer kennt das Blatt). Das Dezimalzeichen
 * folgt der Mehrheit der eindeutigen Preis- und Maßzellen, sonst der Sprache.
 */
export function proposeArticleImportMapping(
  sheet: TabularSheet,
  language: Language,
): ArticleImportMapping {
  let headerIdx = sheet.rows.findIndex((r) => !isBlankRow(r));
  const hasHeader = headerIdx >= 0;
  if (!hasHeader) headerIdx = -1;
  const columns: Partial<Record<ArticleImportField, number>> = {};
  let dimensionUnit: 'mm' | 'cm' | 'm' = 'mm';
  if (hasHeader) {
    const header = sheet.rows[headerIdx] as readonly (TabularCell | null)[];
    for (let c = 0; c < header.length; c++) {
      const text = cellText(header[c]);
      if (text === '') continue;
      const field = SynonymIndex.get(normalizeHeader(text));
      if (field === undefined || columns[field] !== undefined) continue;
      columns[field] = c;
      if (field === 'width' || field === 'height' || field === 'depth') {
        const u = /[([]\s*(mm|cm|m)\s*[)\]]/i.exec(text);
        if (u !== null && dimensionUnit === 'mm')
          dimensionUnit = (u[1] ?? 'mm').toLowerCase() as 'mm' | 'cm' | 'm';
      }
    }
  }
  const decimalSeparator = proposeDecimalSeparator(
    sheet,
    headerIdx + 1,
    columns,
    language === 'de' ? ',' : '.',
  );
  return {
    sheetIndex: 0,
    headerRow: hasHeader ? headerIdx + 1 : 0,
    firstDataRow: hasHeader ? headerIdx + 2 : 1,
    columns,
    propertyColumns: [],
    defaults: { manufacturer: '', currency: 'EUR', unit: 'piece' },
    decimalSeparator,
    dimensionUnit,
    mode: 'addNew',
  };
}

// ---------------------------------------------------------------------------
// Prüfung der Zuordnung
// ---------------------------------------------------------------------------

const MappingKeys = [
  'sheetIndex',
  'headerRow',
  'firstDataRow',
  'columns',
  'propertyColumns',
  'defaults',
  'decimalSeparator',
  'dimensionUnit',
  'mode',
] as const;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function intIn(v: unknown, min: number, max: number, path: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    fail('invalidMapping', `${path} must be an integer in ${min}..${max}`, { path });
  }
  return v;
}

function onlyKeys(o: Record<string, unknown>, allowed: readonly string[], path: string): void {
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k))
      fail('invalidMapping', `unknown field ${path}.${k}`, { path: `${path}.${k}` });
  }
}

const propertyKeyRe = new RegExp(AL.propertyKeyPattern);
const currencyRe = new RegExp(AL.currencyPattern);
const keyRe = new RegExp(AL.keyPattern);

function checkMapping(payload: unknown): ArticleImportMapping {
  if (!isPlainObject(payload)) fail('invalidMapping', 'mapping must be an object', { path: '' });
  onlyKeys(payload, MappingKeys, 'mapping');
  const sheetIndex = intIn(payload['sheetIndex'], 0, TL.maxSheets - 1, 'sheetIndex');
  const headerRow = intIn(payload['headerRow'], 0, TL.maxRows, 'headerRow');
  const firstDataRow = intIn(payload['firstDataRow'], 1, TL.maxRows + 1, 'firstDataRow');
  if (firstDataRow <= headerRow) {
    fail('invalidMapping', 'firstDataRow must be greater than headerRow', { path: 'firstDataRow' });
  }
  const colsIn = payload['columns'];
  if (!isPlainObject(colsIn))
    fail('invalidMapping', 'columns must be an object', { path: 'columns' });
  onlyKeys(colsIn, ArticleImportFields, 'columns');
  const columns: Partial<Record<ArticleImportField, number>> = {};
  for (const f of ArticleImportFields) {
    const v = colsIn[f];
    if (v !== undefined) columns[f] = intIn(v, 0, TL.maxColumns - 1, `columns.${f}`);
  }
  const propsIn = payload['propertyColumns'];
  if (!Array.isArray(propsIn) || propsIn.length > AL.maxProperties) {
    fail('invalidMapping', 'propertyColumns must be an array', { path: 'propertyColumns' });
  }
  const propertyColumns: { column: number; key: string }[] = [];
  const seenKeys = new Set<string>();
  propsIn.forEach((p: unknown, i: number) => {
    if (!isPlainObject(p))
      fail('invalidMapping', 'property column must be an object', {
        path: `propertyColumns[${i}]`,
      });
    onlyKeys(p, ['column', 'key'], `propertyColumns[${i}]`);
    const column = intIn(p['column'], 0, TL.maxColumns - 1, `propertyColumns[${i}].column`);
    const key = p['key'];
    if (typeof key !== 'string' || !propertyKeyRe.test(key) || seenKeys.has(key)) {
      fail('invalidMapping', 'invalid or duplicate property key', {
        path: `propertyColumns[${i}].key`,
      });
    }
    seenKeys.add(key);
    propertyColumns.push({ column, key });
  });
  const defIn = payload['defaults'];
  if (!isPlainObject(defIn))
    fail('invalidMapping', 'defaults must be an object', { path: 'defaults' });
  onlyKeys(defIn, ['manufacturer', 'currency', 'unit'], 'defaults');
  const dm = defIn['manufacturer'];
  if (
    typeof dm !== 'string' ||
    dm.length > AL.manufacturerMaxLength ||
    (dm !== '' && !keyRe.test(dm))
  ) {
    fail('invalidMapping', 'invalid default manufacturer', { path: 'defaults.manufacturer' });
  }
  const dc = defIn['currency'];
  if (typeof dc !== 'string' || !currencyRe.test(dc)) {
    fail('invalidMapping', 'invalid default currency', { path: 'defaults.currency' });
  }
  const du = defIn['unit'];
  if (typeof du !== 'string' || !(ArticleUnits as readonly string[]).includes(du)) {
    fail('invalidMapping', 'invalid default unit', { path: 'defaults.unit' });
  }
  const dec = payload['decimalSeparator'];
  if (dec !== ',' && dec !== '.')
    fail('invalidMapping', 'invalid decimal separator', { path: 'decimalSeparator' });
  const dim = payload['dimensionUnit'];
  if (dim !== 'mm' && dim !== 'cm' && dim !== 'm')
    fail('invalidMapping', 'invalid dimension unit', { path: 'dimensionUnit' });
  const mode = payload['mode'];
  if (typeof mode !== 'string' || !(ArticleImportModes as readonly string[]).includes(mode)) {
    fail('invalidMapping', 'invalid import mode', { path: 'mode' });
  }
  if (columns.orderNumber === undefined) {
    fail('missingOrderNumberColumn', 'the order number column is required', {
      path: 'columns.orderNumber',
    });
  }
  if (columns.manufacturer === undefined && dm === '') {
    fail('missingManufacturer', 'a manufacturer column or default is required', {
      path: 'defaults.manufacturer',
    });
  }
  return {
    sheetIndex,
    headerRow,
    firstDataRow,
    columns,
    propertyColumns,
    defaults: { manufacturer: dm, currency: dc, unit: du as ArticleUnit },
    decimalSeparator: dec,
    dimensionUnit: dim,
    mode: mode as ArticleImportMapping['mode'],
  };
}

/** io: Zuordnung aus dem Renderer streng prüfen (unbekannte Felder abgelehnt). */
export function validateArticleImportMapping(payload: unknown): EcadResult<ArticleImportMapping> {
  return guarded(() => checkMapping(payload));
}

// ---------------------------------------------------------------------------
// Zeilen abbilden
// ---------------------------------------------------------------------------

class RowError extends Error {
  readonly field: ArticleImportField | null;
  readonly reason: ArticleImportRowErrorReason;
  /** Nur Spalte „Funktionen“: Stelle in der Zelle und genauer Grund. */
  readonly notation: FunctionNotationError | null;
  constructor(
    field: ArticleImportField | null,
    reason: ArticleImportRowErrorReason,
    notation: FunctionNotationError | null = null,
  ) {
    super(reason);
    this.field = field;
    this.reason = reason;
    this.notation = notation;
  }
}
const rowFail = (field: ArticleImportField | null, reason: ArticleImportRowErrorReason): never => {
  throw new RowError(field, reason);
};

const PieceUnits = new Set([
  'stk',
  'st',
  'stck',
  'stuck',
  'stueck',
  'pcs',
  'pc',
  'piece',
  'pieces',
  'ea',
  'each',
]);
const MeterUnits = new Set(['m', 'meter', 'metre', 'mtr', 'lfm']);

function parseUnit(text: string): ArticleUnit | null {
  const t = text.toLowerCase().replace(/\.$/, '').replace(/ü/g, 'u').replace(/ä/g, 'a').trim();
  if (PieceUnits.has(t)) return 'piece';
  if (MeterUnits.has(t)) return 'meter';
  return null;
}

/** Zahl einer Zelle: Zahlzellen mit Punkt, Textzellen nach `decimal`. */
function numberText(cell: TabularCell, decimal: ',' | '.'): string | null {
  if (cell.kind === 'number') return cell.value.replace(/^\+/, '');
  if (cell.kind === 'error') return null;
  return normalizeDecimalText(cell.value, decimal);
}

function parseScaled(
  cell: TabularCell,
  decimal: ',' | '.',
  scaleExp: number,
  field: ArticleImportField,
): number {
  const t = numberText(cell, decimal);
  if (t === null) return rowFail(field, 'invalidNumber');
  const v = scaleDecimal(t, scaleExp);
  if (v === null) return rowFail(field, 'invalidNumber');
  return v;
}

function checkUrl(url: string): void {
  if (url === '') return;
  if (url.length > AL.datasheetUrlMaxLength) rowFail('datasheetUrl', 'tooLong');
  // eslint-disable-next-line no-control-regex
  if (/[\s\x00-\x1f\x7f]/.test(url)) rowFail('datasheetUrl', 'invalidUrl');
  const m = /^https?:\/\/([^/?#]*)/i.exec(url);
  if (m?.[1] === undefined || m[1] === '' || m[1].includes('@'))
    rowFail('datasheetUrl', 'invalidUrl');
}

function normalizeEclass(text: string): string {
  const t = text.replace(/\s/g, '');
  if (t === '') return '';
  if (/^\d{8}$/.test(t)) return `${t.slice(0, 2)}-${t.slice(2, 4)}-${t.slice(4, 6)}-${t.slice(6)}`;
  if (/^\d{2}-\d{2}-\d{2}-\d{2}$/.test(t)) return t;
  return rowFail('eclassCode', 'invalidEclass');
}

function normalizeEclassVersion(cell: TabularCell | null | undefined): string {
  const t = cellText(cell).replace(',', '.');
  if (t === '') return '';
  if (/^\d{1,2}$/.test(t)) return `${t}.0`;
  if (/^\d{1,2}\.\d{1,2}$/.test(t)) return t;
  return rowFail('eclassVersion', 'invalidEclass');
}

function collapse(s: string): string {
  return s.trim().replace(/\s+/g, ' ');
}

function parseAccessories(
  text: string,
  manufacturer: string,
  ownOrderNumber: string,
): ArticleAccessoryRef[] {
  const result: ArticleAccessoryRef[] = [];
  const seen = new Set<string>();
  for (const part of text.split(';')) {
    const p = part.trim();
    if (p === '') continue;
    let quantity = QuantityScale;
    let order = p;
    const m = /^(\d+(?:[.,]\d+)?)\s*[xX×]\s+(\S.*)$/.exec(p);
    if (m !== null) {
      const q = scaleDecimal((m[1] ?? '').replace(',', '.'), 3);
      if (q === null || q < 1 || q > AL.maxQuantity)
        return rowFail('accessories', 'invalidAccessory');
      quantity = q;
      order = (m[2] ?? '').trim();
    }
    order = collapse(order);
    if (
      order.length > AL.orderNumberMaxLength ||
      !keyRe.test(order) ||
      order === ownOrderNumber ||
      seen.has(order)
    ) {
      return rowFail('accessories', 'invalidAccessory');
    }
    seen.add(order);
    result.push({ manufacturer, orderNumber: order, quantity });
  }
  if (result.length > AL.maxAccessories) return rowFail('accessories', 'invalidAccessory');
  return result;
}

/**
 * Spalte „Funktionen“ (Kurzschreibweise, ADR 0088). `null` = keine Angabe. Gelesen wird der ungekürzte Zelltext, damit
 * die gemeldete Stelle auch bei führenden Leerzeichen stimmt. Eine Zelle mit Fehlerwert ist hier keine leere Zelle:
 * Tabellenprogramme machen aus `@…` oder `-…` leicht eine Formel, und die Angabe fehlte dann ohne Meldung.
 */
function parseFunctions(cell: TabularCell | null | undefined): readonly ArticleFunction[] | null {
  if (cell === null || cell === undefined) return null;
  if (cell.kind === 'error') return rowFail('functions', 'invalidFunctions');
  const parsed = parseFunctionNotation(cell.value);
  if (!parsed.ok) throw new RowError('functions', 'invalidFunctions', parsed.error);
  return parsed.functions;
}

const DimensionExp = { mm: 2, cm: 3, m: 5 } as const;

function buildRecord(
  row: readonly (TabularCell | null)[],
  mapping: ArticleImportMapping,
): ArticleData {
  const col = (f: ArticleImportField): TabularCell | null | undefined => {
    const idx = mapping.columns[f];
    return idx === undefined ? undefined : row[idx];
  };
  const text = (f: ArticleImportField): string => cellText(col(f));
  const orderNumber = collapse(text('orderNumber'));
  if (orderNumber === '') return rowFail('orderNumber', 'missingOrderNumber');
  if (orderNumber.length > AL.orderNumberMaxLength) return rowFail('orderNumber', 'tooLong');
  if (!keyRe.test(orderNumber)) return rowFail('orderNumber', 'missingOrderNumber');
  const manufacturer = collapse(text('manufacturer') || mapping.defaults.manufacturer);
  if (manufacturer === '') return rowFail('manufacturer', 'missingManufacturer');
  if (manufacturer.length > AL.manufacturerMaxLength) return rowFail('manufacturer', 'tooLong');
  if (!keyRe.test(manufacturer)) return rowFail('manufacturer', 'missingManufacturer');

  const typeDesignation = text('typeDesignation');
  if (typeDesignation.length > AL.typeDesignationMaxLength)
    return rowFail('typeDesignation', 'tooLong');
  const description = text('description');
  if (description.length > AL.descriptionMaxLength) return rowFail('description', 'tooLong');
  const category = text('category');
  if (category.length > AL.categoryMaxLength) return rowFail('category', 'tooLong');

  const unitText = text('unit');
  let unit = mapping.defaults.unit;
  if (unitText !== '') {
    const u = parseUnit(unitText);
    if (u === null) return rowFail('unit', 'invalidUnit');
    unit = u;
  }

  // Preis und Währung
  let price: ArticleData['price'] = null;
  const priceCell = col('price');
  if (priceCell !== null && priceCell !== undefined && cellText(priceCell) !== '') {
    let currency = mapping.defaults.currency;
    let priceValue = priceCell;
    if (priceCell.kind === 'text') {
      const split = splitCurrency(priceCell.value);
      currency = split.currency ?? currency;
      priceValue = { kind: 'text', value: split.number };
    }
    const curText = text('currency');
    if (curText !== '') currency = SymbolCurrency[curText] ?? curText.toUpperCase();
    if (!currencyRe.test(currency)) return rowFail('currency', 'invalidCurrency');
    const amount = parseScaled(
      priceValue,
      mapping.decimalSeparator,
      Math.log10(MoneyScale),
      'price',
    );
    if (amount > AL.maxPriceAmount) return rowFail('price', 'invalidNumber');
    price = { amount, currency };
  }

  // Maße
  const dim = (f: 'width' | 'height' | 'depth'): number | null => {
    const c = col(f);
    if (c === null || c === undefined || cellText(c) === '') return null;
    const v = parseScaled(c, mapping.decimalSeparator, DimensionExp[mapping.dimensionUnit], f);
    if (v > AL.maxDimension) return rowFail(f, 'invalidNumber');
    return v;
  };
  const dimensions = { width: dim('width'), height: dim('height'), depth: dim('depth') };

  const datasheetUrl = text('datasheetUrl');
  checkUrl(datasheetUrl);
  const eclassCode = normalizeEclass(text('eclassCode'));
  const eclassVersion = normalizeEclassVersion(col('eclassVersion'));
  const accessories = parseAccessories(text('accessories'), manufacturer, orderNumber);

  const functions = parseFunctions(col('functions'));

  const properties: Record<string, string> = {};
  for (const p of mapping.propertyColumns) {
    const v = cellText(row[p.column]);
    if (v === '') continue;
    if (v.length > AL.propertyValueMaxLength) return rowFail(null, 'tooLong');
    properties[p.key] = v;
  }

  return {
    manufacturer,
    orderNumber,
    typeDesignation,
    description,
    category,
    unit,
    price,
    dimensions,
    datasheetUrl,
    eclassCode,
    eclassVersion,
    accessories,
    properties,
    ...(functions === null ? {} : { functions }),
  };
}

const FieldReasons: Readonly<Partial<Record<ArticleImportField, ArticleImportRowErrorReason>>> = {
  manufacturer: 'missingManufacturer',
  orderNumber: 'missingOrderNumber',
  unit: 'invalidUnit',
  currency: 'invalidCurrency',
  datasheetUrl: 'invalidUrl',
  eclassCode: 'invalidEclass',
  eclassVersion: 'invalidEclass',
  accessories: 'invalidAccessory',
  functions: 'invalidFunctions',
  price: 'invalidNumber',
  width: 'invalidNumber',
  height: 'invalidNumber',
  depth: 'invalidNumber',
};

/** Prüffunktion der Artikeldaten; Standard: lokale Fassung, nach dem T1-Merge core `validateArticleData`. */
export type ArticleDataValidator = (data: unknown) => EcadResult<ArticleData>;

/**
 * `mapArticleRows` mit austauschbarer Datenprüfung (Naht zu core `validateArticleData`, M6 T1).
 * Zeilenfehler werden gesammelt, nicht geworfen; eine ungültige Zuordnung → `VALIDATION_FAILED`.
 */
export function mapArticleRowsWith(
  sheet: TabularSheet,
  mapping: ArticleImportMapping,
  validate: ArticleDataValidator,
): EcadResult<ArticleImportPreview> {
  try {
    const m = checkMapping(mapping);
    for (const idx of [...Object.values(m.columns), ...m.propertyColumns.map((p) => p.column)]) {
      if (idx >= Math.max(sheet.columnCount, 1)) {
        fail('invalidMapping', 'column index lies outside the sheet', { path: 'columns' });
      }
    }
    const errors: ArticleImportRowError[] = [];
    let errorCount = 0;
    let emptyRows = 0;
    const addError = (e: ArticleImportRowError): void => {
      errorCount++;
      if (errors.length < ArticleImportLimits.maxReportedErrors) errors.push(e);
    };
    const accepted = new Map<string, { row: number; data: ArticleData }>();
    for (let r = m.firstDataRow - 1; r < sheet.rows.length; r++) {
      const row = sheet.rows[r] as readonly (TabularCell | null)[];
      if (isBlankRow(row)) {
        emptyRows++;
        continue;
      }
      try {
        const built = buildRecord(row, m);
        const checked = validate(built);
        if (!checked.ok) {
          // core meldet Pfade wie `article.price.amount` oder `article.accessories[0].quantity`.
          const f = String(checked.error.params?.['field'] ?? '')
            .replace(/^article\./, '')
            .split(/[.[]/)[0];
          const field = (ArticleImportFields as readonly string[]).includes(String(f))
            ? (f as ArticleImportField)
            : null;
          throw new RowError(
            field,
            (field !== null ? FieldReasons[field] : undefined) ?? 'tooLong',
          );
        }
        const data = checked.value;
        const key = `${data.manufacturer}\u0000${data.orderNumber}`;
        const earlier = accepted.get(key);
        if (earlier !== undefined) {
          addError({ row: earlier.row, field: 'orderNumber', reason: 'duplicateInFile' });
          accepted.delete(key);
        }
        accepted.set(key, { row: r + 1, data });
      } catch (e) {
        if (!(e instanceof RowError)) throw e;
        const at =
          e.notation === null
            ? {}
            : {
                position: e.notation.position,
                notation: e.notation.reason,
                found: e.notation.found,
              };
        addError({ row: r + 1, field: e.field, reason: e.reason, ...at });
      }
    }
    errors.sort((a, b) => a.row - b.row);
    const records = [...accepted.values()].sort((a, b) => a.row - b.row).map((x) => x.data);
    return ok({ records, errors, errorCount, emptyRows });
  } catch (e) {
    return err(toValidationError(e));
  }
}

/** io `mapArticleRows` (rein). Ungültige Zuordnung → `VALIDATION_FAILED`. */
export function mapArticleRows(
  sheet: TabularSheet,
  mapping: ArticleImportMapping,
): EcadResult<ArticleImportPreview> {
  return mapArticleRowsWith(sheet, mapping, validateArticleData);
}
