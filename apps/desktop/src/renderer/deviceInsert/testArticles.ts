import { getArticleFunctionTemplate, parseFunctionNotation } from '@ecad/core';
import type { ArticleData, ArticleFunctionTemplateId } from '@ecad/core/contracts';

/** Erfundene Artikel für die Tests zu „Gerät einfügen“. */
export function testArticle(orderNumber: string, over: Partial<ArticleData> = {}): ArticleData {
  return {
    manufacturer: 'Beispiel AG',
    orderNumber,
    typeDesignation: '',
    description: `Prüfling ${orderNumber}`,
    category: '',
    unit: 'piece',
    price: null,
    dimensions: { width: null, height: null, depth: null },
    datasheetUrl: '',
    eclassCode: '',
    eclassVersion: '',
    accessories: [],
    properties: {},
    ...over,
  };
}

export const templateArticle = (
  orderNumber: string,
  template: ArticleFunctionTemplateId,
  over: Partial<ArticleData> = {},
): ArticleData =>
  testArticle(orderNumber, { functions: getArticleFunctionTemplate(template), ...over });

export function notationArticle(orderNumber: string, notation: string): ArticleData {
  const parsed = parseFunctionNotation(notation);
  if (!parsed.ok || parsed.functions === null) throw new Error(notation);
  return testArticle(orderNumber, { functions: parsed.functions });
}
