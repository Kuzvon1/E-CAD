import type { ArticleUsageModel, ArticleUsageWarning } from '../../contracts/articles';
import type { EntityId } from '../../contracts/document';
import { resolveArticleUsages } from '../../articles/resolve';
import { type CheckContext, type Finding, devicePageIds } from './context';

/**
 * Gemeinsame Hilfen der Artikelregeln (M6, ADR 0035). Alle Regeln stützen sich auf dieselbe Auflösung
 * (`resolveArticleUsages`, aktive Variante der Projekteinstellung); sie wird je Prüflauf einmal berechnet.
 */
const cache = new WeakMap<CheckContext, ArticleUsageModel>();

export function articleUsages(ctx: CheckContext): ArticleUsageModel {
  let model = cache.get(ctx);
  if (model === undefined) {
    model = resolveArticleUsages(ctx.state);
    cache.set(ctx, model);
  }
  return model;
}

/** Warnungen eines Codes aus der Auflösung. */
export function warningsOf(
  ctx: CheckContext,
  code: ArticleUsageWarning['code'],
): ArticleUsageWarning[] {
  return articleUsages(ctx).warnings.filter((w) => w.code === code);
}

/** Ziel Betriebsmittel samt Seitenbezug (ohne Darstellung: projektweit). */
export function deviceTargetFields(
  ctx: CheckContext,
  deviceId: EntityId,
): Pick<Finding, 'targets' | 'pageIds'> {
  const pages = devicePageIds(ctx, deviceId);
  return {
    targets: [{ type: 'device', deviceId }],
    ...(pages.length === 0 ? {} : { pageIds: pages }),
  };
}
