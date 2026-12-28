import type { ArticleData, ArticleLibraryDiff, DiffProjectArticles } from '../contracts/articles';
import { CabinetMaterialPropertyKey } from '../contracts/cabinetMaterial';
import { canonicalEquals } from '../model/canonical';
import { ArticleDataKeys, articleKeyString } from './validateArticle';

/**
 * Abgleich Projektartikel ↔ Stammdaten (Contract `DiffProjectArticles`, rein). Zuordnung nur über den
 * normalisierten Schlüssel (Hersteller, Bestellnummer). Ergebnis nach Projektartikel-ID sortiert.
 */
export const diffProjectArticles: DiffProjectArticles = (state, library) => {
  const byKey = new Map<string, ArticleData>();
  for (const a of library) byKey.set(articleKeyString(a), a);
  const out: ArticleLibraryDiff[] = [];
  for (const article of state.articles.values()) {
    const key = { manufacturer: article.manufacturer, orderNumber: article.orderNumber };
    const lib = byKey.get(articleKeyString(key));
    if (lib === undefined) {
      out.push({ articleId: article.id, key, status: 'missing', changedFields: [] });
      continue;
    }
    // Das Merkmal der Schienen und Kanäle gehört zum Projekt, nicht zum Stamm (ADR 0078).
    const master = (data: ArticleData, k: (typeof ArticleDataKeys)[number]): unknown => {
      if (k !== 'properties') return data[k];
      const { [CabinetMaterialPropertyKey]: _mark, ...rest } = data.properties;
      return rest;
    };
    const changedFields = ArticleDataKeys.filter(
      (k) => !canonicalEquals(master(article, k), master(lib, k)),
    );
    out.push({
      articleId: article.id,
      key,
      status: changedFields.length === 0 ? 'equal' : 'changed',
      changedFields,
    });
  }
  return out.sort((a, b) => (a.articleId < b.articleId ? -1 : a.articleId > b.articleId ? 1 : 0));
};
