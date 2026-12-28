import { type CheckContext, type Finding } from './context';
import { articleUsages } from './articleCommon';
import { usedCabinetMaterialArticles } from '../../cabinet/material';

/**
 * `article.unusedProjectArticle` (M6, ADR 0035): Projektartikel ohne Zuordnung und ohne Verwendung als
 * Zubehör eines verwendeten Artikels (gleiche Definition wie `buildArticleTree(...).unused`). Aufräumbar im
 * Fenster „Projektartikel“. Hinweis (`info`); projektweit (ohne Seitenbezug).
 *
 * Parameter `name` (`Hersteller Bestellnummer`), `description` (Bezeichnung). Ziel ist der Artikel selbst.
 */
export function checkArticleUnusedProjectArticle(ctx: CheckContext): Finding[] {
  const { state } = ctx;
  const used = new Set(articleUsages(ctx).usages.map((u) => u.articleId));
  // Artikel für Schienen und Kanäle (ADR 0078) haben keine Zuordnung und werden trotzdem verwendet.
  for (const id of usedCabinetMaterialArticles(state)) used.add(id);
  const out: Finding[] = [];
  for (const a of state.articles.values()) {
    if (used.has(a.id) || state.getArticleAssignmentIds(a.id).length > 0) continue;
    out.push({
      params: { name: `${a.manufacturer} ${a.orderNumber}`, description: a.description },
      targets: [{ type: 'article', articleId: a.id }],
    });
  }
  return out;
}
