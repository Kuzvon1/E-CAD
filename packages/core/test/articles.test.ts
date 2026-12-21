import { describe, expect, it } from 'vitest';
import type { ArticleData } from '../src/index';
import {
  ArticleLimits,
  articleKeyString,
  computeLineTotal,
  formatMoneyAmount,
  normalizeArticleKey,
  validateArticleData,
  validateDatasheetUrl,
} from '../src/index';

const valid: ArticleData = {
  manufacturer: 'Beispielwerk Nord',
  orderNumber: 'BWN-SC-9-24',
  typeDesignation: '',
  description: 'Schütz 4 kW, Spule 24 V DC',
  category: 'Schütze',
  unit: 'piece',
  price: { amount: 620_000, currency: 'EUR' },
  dimensions: { width: 4_500, height: 7_800, depth: 9_000 },
  datasheetUrl: 'https://example.invalid/datenblatt/BWN-SC-9-24.pdf',
  eclassCode: '99-01-01-01',
  eclassVersion: '14.0',
  accessories: [{ manufacturer: 'Beispielwerk Nord', orderNumber: 'BWN-HB-11', quantity: 1_000 }],
  properties: { ratedCurrent: '9 A' },
};

function fails(data: unknown, field: string, reason?: string): void {
  const r = validateArticleData(data);
  expect(r.ok).toBe(false);
  if (!r.ok) {
    expect(r.error.code).toBe('VALIDATION_FAILED');
    expect(r.error.params?.['field']).toBe(field);
    if (reason !== undefined) expect(r.error.params?.['reason']).toBe(reason);
  }
}

describe('computeLineTotal', () => {
  it('Grenze: größte sichere Summe exakt, darüber RangeError statt falschem Betrag', () => {
    const max = Number.MAX_SAFE_INTEGER;
    expect(computeLineTotal(1_000, max)).toBe(max);
    expect(computeLineTotal(1_000, -max)).toBe(-max);
    expect(() => computeLineTotal(1_001, max)).toThrow(RangeError);
    expect(computeLineTotal(9_007_199, ArticleLimits.maxPriceAmount)).toBe(9_007_199_000_000_000);
    expect(() => computeLineTotal(9_007_200, ArticleLimits.maxPriceAmount)).toThrow(RangeError);
  });

  it('rechnet Menge × Preis kaufmännisch gerundet (halb auf)', () => {
    expect(computeLineTotal(8_500, 18_500)).toBe(157_250);
    expect(computeLineTotal(2_000, 4_000)).toBe(8_000);
    // 0,001 × 0,0005 -> 0,5 Einheiten der Skala: halb auf
    expect(computeLineTotal(1, 500)).toBe(1);
    expect(computeLineTotal(1, 499)).toBe(0);
    expect(computeLineTotal(0, 489_000)).toBe(0);
  });

  it('rechnet mit Zwischenwerten über 2^53 hinaus exakt (BigInt)', () => {
    const q = ArticleLimits.maxQuantity;
    const p = 10_000_001;
    expect(q * p).toBeGreaterThan(Number.MAX_SAFE_INTEGER);
    expect(computeLineTotal(q, p)).toBe(Number((BigInt(q) * BigInt(p) + 500n) / 1000n));
    // Ergebnis selbst nicht mehr sicher darstellbar -> Fehler statt falscher Zahl
    expect(() => computeLineTotal(q, ArticleLimits.maxPriceAmount)).toThrow(RangeError);
  });

  it('weist unsichere Eingaben ab', () => {
    expect(() => computeLineTotal(1.5, 100)).toThrow(RangeError);
    expect(() => computeLineTotal(1, Number.NaN)).toThrow(RangeError);
  });

  it('Gesamtsumme des Förderbands 835,855 € zeigt 835,86', () => {
    expect(formatMoneyAmount(8_358_550, ',')).toBe('835,86');
    expect(formatMoneyAmount(157_250)).toBe('15.73');
    expect(formatMoneyAmount(0, ',')).toBe('0,00');
    expect(formatMoneyAmount(-157_250)).toBe('-15.73');
  });
});

describe('normalizeArticleKey / articleKeyString', () => {
  it('kürzt Ränder und faltet innere Leerzeichenfolgen', () => {
    expect(
      normalizeArticleKey({ manufacturer: '  Beispielwerk \t Nord ', orderNumber: ' A  B ' }),
    ).toEqual({ manufacturer: 'Beispielwerk Nord', orderNumber: 'A B' });
  });
  it('Groß-/Kleinschreibung bleibt; Schlüsseltext trennt mit NUL', () => {
    expect(articleKeyString({ manufacturer: ' X ', orderNumber: 'ab' })).toBe('X\u0000ab');
    expect(articleKeyString({ manufacturer: 'X', orderNumber: 'AB' })).not.toBe(
      articleKeyString({ manufacturer: 'X', orderNumber: 'ab' }),
    );
  });
});

describe('validateDatasheetUrl', () => {
  it.each([
    ['', ''],
    ['https://example.invalid/datenblatt/a.pdf', 'https://example.invalid/datenblatt/a.pdf'],
    ['HTTP://Example.invalid:8080/x?y=1#z', 'http://Example.invalid:8080/x?y=1#z'],
    ['https://[::1]/x', 'https://[::1]/x'],
  ])('gültig: %s', (input, output) => {
    const r = validateDatasheetUrl(input);
    expect(r.ok && r.value).toBe(output);
  });

  it.each([
    'file:///etc/passwd',
    'javascript:alert(1)',
    'ftp://example.invalid/a',
    'https://user:pw@example.invalid/',
    'https://@example.invalid/',
    'https:///nohost',
    'https://',
    'https://exa mple.invalid/',
    'https://example.invalid/\u0000',
    'https://example.invalid\\@evil.invalid/',
    'https://example.invalid:abc/',
    'https://[::1/x',
    '//example.invalid/x',
    'example.invalid',
    `https://example.invalid/${'a'.repeat(ArticleLimits.datasheetUrlMaxLength)}`,
  ])('ungültig: %s', (input) => {
    const r = validateDatasheetUrl(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('validateArticleData', () => {
  it('akzeptiert gültige Daten und liefert normalisierte Kopie', () => {
    const r = validateArticleData({
      ...valid,
      manufacturer: '  Beispielwerk   Nord ',
      datasheetUrl: 'HTTPS://example.invalid/a.pdf',
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.manufacturer).toBe('Beispielwerk Nord');
      expect(r.value.datasheetUrl).toBe('https://example.invalid/a.pdf');
    }
  });

  it('Preis, Maße und ECLASS sind optional (null bzw. leer)', () => {
    const r = validateArticleData({
      ...valid,
      price: null,
      dimensions: { width: null, height: null, depth: null },
      datasheetUrl: '',
      eclassCode: '',
      eclassVersion: '',
      accessories: [],
      properties: {},
    });
    expect(r.ok).toBe(true);
  });

  it('lehnt Verstöße je Feld mit Pfad ab', () => {
    fails({ ...valid, manufacturer: '' }, 'article.manufacturer', 'invalidKey');
    fails({ ...valid, manufacturer: 'a\u0001b' }, 'article.manufacturer', 'invalidKey');
    fails({ ...valid, orderNumber: 'x'.repeat(65) }, 'article.orderNumber', 'tooLong');
    fails({ ...valid, description: 'x'.repeat(501) }, 'article.description', 'tooLong');
    fails({ ...valid, unit: 'kg' }, 'article.unit', 'invalidEnum');
    fails({ ...valid, price: { amount: -1, currency: 'EUR' } }, 'article.price.amount');
    fails({ ...valid, price: { amount: 1, currency: 'eur' } }, 'article.price.currency');
    fails(
      { ...valid, price: { amount: ArticleLimits.maxPriceAmount + 1, currency: 'EUR' } },
      'article.price.amount',
    );
    fails(
      {
        ...valid,
        dimensions: { width: ArticleLimits.maxDimension + 1, height: null, depth: null },
      },
      'article.dimensions.width',
    );
    fails({ ...valid, datasheetUrl: 'file:///x' }, 'article.datasheetUrl', 'invalidUrl');
    fails({ ...valid, eclassCode: '99010101' }, 'article.eclassCode', 'invalidEclassCode');
    fails({ ...valid, eclassVersion: '14' }, 'article.eclassVersion', 'invalidEclassVersion');
    fails({ ...valid, extra: 1 }, 'article.extra', 'unknownField');
    fails({ ...valid, properties: { '1bad': 'x' } }, 'article.properties.1bad', 'invalidKey');
    fails({ ...valid, properties: { k: 'x'.repeat(501) } }, 'article.properties.k', 'tooLong');
    fails(null, 'article', 'notObject');
  });

  it('Zubehör: kein Selbstbezug, keine Doppelten, Menge > 0, Höchstzahl', () => {
    const acc = (orderNumber: string, quantity = 1_000, manufacturer = valid.manufacturer) => ({
      manufacturer,
      orderNumber,
      quantity,
    });
    fails(
      { ...valid, accessories: [acc(valid.orderNumber)] },
      'article.accessories[0]',
      'selfReference',
    );
    // Hersteller '' = derselbe wie beim Hauptartikel
    fails(
      { ...valid, accessories: [acc(valid.orderNumber, 1_000, '')] },
      'article.accessories[0]',
      'selfReference',
    );
    fails(
      { ...valid, accessories: [acc('A'), acc('A', 2_000, '')] },
      'article.accessories[1]',
      'duplicateAccessory',
    );
    fails({ ...valid, accessories: [acc('A', 0)] }, 'article.accessories[0].quantity');
    fails(
      { ...valid, accessories: Array.from({ length: 51 }, (_, i) => acc(`A${String(i)}`)) },
      'article.accessories',
      'tooMany',
    );
    expect(
      validateArticleData({ ...valid, accessories: [acc('A'), acc('A', 1, 'Anderer')] }).ok,
    ).toBe(true);
  });
});
