import { type CheckContext, type Finding } from './context';
import { articleUsages } from './articleCommon';

/**
 * `article.unusedProjectArticle` (M6, ADR 0035): Projektartikel ohne Zuordnung und ohne Verwendung als
 * Zubehör eines verwendeten Artikels (gleiche Definition wie `buildArticleTree(...).unused`). Aufräumbar im
 * Fenster „Projektartikel“. Hinweis (`info`); projektweit (ohne Seitenbezug).
 *
 * ZIEL-HINWEIS: `RuleTarget` kennt keine Artikel; das Ziel trägt die Artikel-ID als `deviceId`. Die
 * Navigation findet dazu keine Darstellung und springt nicht (meldet „Ziel existiert nicht“); ein eigener
 * Zieltyp `article` ist Sache des architect. Parameter `name` (`Hersteller Bestellnummer`), `description`
 * (Bezeichnung).
 */
export function checkArticleUnusedProjectArticle(ctx: CheckContext): Finding[] {
  const { state } = ctx;
  const used = new Set(articleUsages(ctx).usages.map((u) => u.articleId));
  const out: Finding[] = [];
  for (const a of state.articles.values()) {
    if (used.has(a.id) || state.getArticleAssignmentIds(a.id).length > 0) continue;
    out.push({
      params: { name: `${a.manufacturer} ${a.orderNumber}`, description: a.description },
      targets: [{ type: 'device', deviceId: a.id }],
    });
  }
  return out;
}
