import { describe, expect, it } from 'vitest';
import { canonicalJson } from '@ecad/core';
import type { ArticleData } from '@ecad/core/contracts';
import {
  articleToForm,
  EmptyArticleForm,
  formatScaled,
  formToArticle,
  normalizeEclassInput,
  parseScaled,
  sameData,
  toArticleData,
} from './articleForm';

describe('parseScaled', () => {
  it('Dezimalkomma und -punkt, Tausendertrennzeichen', () => {
    expect(parseScaled('12,5', 4)).toBe(125_000);
    expect(parseScaled('12.50', 4)).toBe(125_000);
    expect(parseScaled('1.234,56', 4)).toBe(12_345_600);
    expect(parseScaled('1,234.56', 4)).toBe(12_345_600);
    expect(parseScaled(' 7 ', 2)).toBe(700);
    expect(parseScaled('0,0315', 4)).toBe(315);
    expect(parseScaled('3', 3)).toBe(3_000);
  });
  it('lehnt Ungültiges ab', () => {
    for (const t of ['', 'abc', '-1', '1e3', '1,2,3', '1.234.567', '0,12345', '1,', ',']) {
      expect(parseScaled(t, 4)).toBeNull();
    }
    expect(parseScaled('99999999999999999999', 4)).toBeNull();
  });
});

describe('formatScaled', () => {
  it('formatiert ohne überflüssige Nullen', () => {
    expect(formatScaled(125_000, 4, ',', 2)).toBe('12,50');
    expect(formatScaled(315, 4, ',', 2)).toBe('0,0315');
    expect(formatScaled(1_000, 3, ',')).toBe('1');
    expect(formatScaled(2_500, 3, '.')).toBe('2.5');
    expect(formatScaled(1_050, 2, ',')).toBe('10,5');
  });
});

describe('normalizeEclassInput', () => {
  it('acht Ziffern werden zu NN-NN-NN-NN', () => {
    expect(normalizeEclassInput('27371401')).toBe('27-37-14-01');
    expect(normalizeEclassInput('27-37-14-01')).toBe('27-37-14-01');
    expect(normalizeEclassInput('abc')).toBe('abc');
  });
});

const data: ArticleData = {
  manufacturer: 'Beispiel AG',
  orderNumber: 'A-100',
  typeDesignation: 'T',
  description: 'Schütz',
  category: 'Schütze',
  unit: 'piece',
  price: { amount: 125_000, currency: 'EUR' },
  dimensions: { width: 4_500, height: null, depth: 9_000 },
  datasheetUrl: 'https://example.com/a.pdf',
  eclassCode: '27-37-14-01',
  eclassVersion: '14.0',
  accessories: [{ manufacturer: '', orderNumber: 'Z-1', quantity: 2_000 }],
  properties: { ratedCurrent: '25 A' },
};

const coil = {
  kind: 'contactorCoil',
  contactKind: null,
  circuit: null,
  poles: [['A1', 'A2']],
} as const;

/** Öffnen, etwas anderes ändern, speichern. */
function saved(article: ArticleData): ArticleData {
  const result = formToArticle({ ...articleToForm(article, ','), description: data.description });
  if (!result.ok) throw new Error(result.reason);
  return result.data;
}

describe('Formular ⇄ Artikel', () => {
  it('Hin- und Rückweg ist verlustfrei', () => {
    for (const sep of [',', '.'] as const) {
      const result = formToArticle(articleToForm(data, sep));
      expect(result).toEqual({ ok: true, data });
    }
    expect(articleToForm(data, ',').width).toBe('45');
    expect(articleToForm(data, ',').price).toBe('12,50');
  });
  it('Funktionen bleiben beim Bearbeiten erhalten: fehlend, leer und gefüllt', () => {
    expect('functions' in saved(data)).toBe(false);
    for (const functions of [[], [coil]]) {
      expect(saved({ ...data, functions })).toEqual({ ...data, functions });
    }
  });
  it('Fehler: ungültige Zahl, ungültiger Artikel', () => {
    expect(formToArticle({ ...articleToForm(data, ','), price: 'zwölf' })).toMatchObject({
      ok: false,
      field: 'price',
      reason: 'invalidNumber',
    });
    expect(formToArticle({ ...articleToForm(data, ','), width: '1,234' })).toMatchObject({
      ok: false,
      field: 'width',
    });
    expect(formToArticle({ ...articleToForm(data, ','), orderNumber: '' })).toMatchObject({
      ok: false,
      reason: 'invalidArticle',
    });
    expect(
      formToArticle({ ...articleToForm(data, ','), datasheetUrl: 'javascript:alert(1)' }),
    ).toMatchObject({ ok: false, reason: 'invalidArticle' });
    expect(formToArticle(EmptyArticleForm)).toMatchObject({ ok: false });
  });
  it('Leere Merkmalzeilen werden ignoriert; ECLASS wird normalisiert', () => {
    const form = {
      ...articleToForm(data, ','),
      eclassCode: '27371401',
      properties: [
        { key: '', value: '' },
        { key: 'a', value: 'b' },
      ],
    };
    expect(formToArticle(form)).toMatchObject({
      ok: true,
      data: { eclassCode: '27-37-14-01', properties: { a: 'b' } },
    });
  });
  it('toArticleData entfernt Stamm-Metadaten', () => {
    const record = { ...data, libraryId: 'x', modifiedAt: 'y' } as ArticleData;
    expect(toArticleData(record)).toEqual(data);
  });
  it('sameData: Schlüsselreihenfolge zählt nicht, jede Angabe zu Funktionen schon', () => {
    const withCoil = { ...data, functions: [coil] };
    // So kommt derselbe Artikel aus der Projektdatei: verschachtelte Schlüssel sortiert.
    const fromProject = JSON.parse(canonicalJson(withCoil)) as ArticleData;
    expect(sameData(fromProject, withCoil)).toBe(true);
    expect(sameData({ ...data, functions: undefined }, data)).toBe(true);
    expect(sameData({ ...data, functions: [] }, data)).toBe(false);
    expect(sameData(withCoil, data)).toBe(false);
  });
});
