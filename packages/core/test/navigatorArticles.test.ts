import { describe, expect, it } from 'vitest';
import { buildArticleTree, createStateDesignationFormatter } from '../src/index';
import { articleEditor, goldenArticles } from './articlesHelpers';
import { def } from './helpers';

const ids = goldenArticles().ids;

describe('Navigator-Gruppe „Artikel“', () => {
  const s = articleEditor().getState();
  const tree = buildArticleTree(s, {
    filter: '',
    formatDesignation: createStateDesignationFormatter(s),
  });
  const node = (order: string) => def(tree.find((n) => n.orderNumber === order));

  it('listet alle Projektartikel natürlich sortiert, Süd nach Nord', () => {
    expect(tree).toHaveLength(31);
    const orders = tree.map((n) => n.orderNumber);
    expect(orders.indexOf('BWN-AP-2.5')).toBeLessThan(orders.indexOf('BWN-AP-4'));
    expect(orders.indexOf('BWN-SC-9-24')).toBeLessThan(orders.indexOf('BWS-BW-M12'));
  });
  it('Artikel → Verwendungen mit Kennzeichen und Klemmenname', () => {
    const dk = node('BWN-DK-2.5');
    expect(dk.totalQuantity).toBe(9_000);
    expect(dk.usages).toHaveLength(9);
    expect(dk.usages[0]?.label).toBe('=A1+S1-X2');
    expect(dk.usages[0]?.entryName).toBe('1');
    expect(node('BWS-HALT-3').usages.map((u) => u.label)).toEqual([
      '=A1+B1-S1',
      '=A1+B1-S2',
      '=A1+S1-P1',
    ]);
  });
  it('Zubehör mit Herkunft, unbenutzte Artikel, Variantenartikel nicht in Grundausführung', () => {
    expect(node('BWN-HB-11').usages[0]?.origin).toBe('accessory');
    expect(node('BWN-MOT-075-US').unused).toBe(false);
    expect(node('BWN-MOT-075-US').usages).toHaveLength(0);
    expect(node('BWN-HS-325').unused).toBe(false);
  });
  it('Filter und Variante', () => {
    const f = buildArticleTree(s, {
      filter: ' motor',
      formatDesignation: createStateDesignationFormatter(s),
    });
    expect(f.map((n) => n.orderNumber)).toEqual(['BWN-KAB-4G1.5', 'BWN-MOT-075', 'BWN-MOT-075-US']);
    const usa = buildArticleTree(s, {
      filter: 'mot',
      variant: 'USA',
      formatDesignation: createStateDesignationFormatter(s),
    });
    expect(usa.find((n) => n.orderNumber === 'BWN-MOT-075-US')?.usages).toHaveLength(1);
    expect(usa.find((n) => n.orderNumber === 'BWN-MOT-075')?.usages).toHaveLength(0);
    expect(ids.devices['M1']).toBeDefined();
  });
});
