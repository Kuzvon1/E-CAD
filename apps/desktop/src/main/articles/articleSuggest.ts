import { articleKeyString, ok, suggestArticles } from '@ecad/core';
import {
  ArticleIpcLimits,
  ArticleSuggestLimits,
  type ArticleCandidateFilter,
  type ArticleData,
  type ArticleKey,
  type ArticleLibrarySession,
  type ArticleSuggestResponse,
  type DrawnPole,
  type EcadResult,
} from '@ecad/core/contracts';

/** Mehr fehlendes Zubehör nennt die Oberfläche ohnehin nicht. */
const MaxMissingAccessories = 200;

/** Mindestzahlen für die Vorauswahl; ob ein Artikel wirklich passt, entscheidet core `suggestArticles`. */
export function candidateFilter(required: readonly DrawnPole[]): ArticleCandidateFilter {
  const count = (kind: DrawnPole['contactKind']): number =>
    required.filter((p) => p.contactKind === kind).length;
  return { changeovers: count('CO'), normallyOpen: count('NO'), normallyClosed: count('NC') };
}

/** Schlüssel des Zubehörs; leerer Hersteller = der des Artikels. */
function accessoryKeys(article: ArticleData): readonly ArticleKey[] {
  return article.accessories.map((a) => ({
    manufacturer: a.manufacturer === '' ? article.manufacturer : a.manufacturer,
    orderNumber: a.orderNumber,
  }));
}

/** Artikel des Stamms, die den Bedarf abdecken (ADR 0089). Verglichen werden nur Kontakte und Anschlüsse. */
export function suggestFromLibrary(
  session: Pick<ArticleLibrarySession, 'listCandidates' | 'getByKeys'>,
  required: readonly DrawnPole[],
): EcadResult<ArticleSuggestResponse> {
  if (required.length === 0) {
    return ok({ suggestions: [], total: 0, truncated: false, missingAccessories: [] });
  }
  const listed = session.listCandidates(candidateFilter(required));
  if (!listed.ok) return listed;
  // Mit Zubehör kommen auch Artikel ohne Angabe; die erscheinen nie im Vorschlag.
  const articles = listed.value.articles.filter((a) => a.functions !== undefined);

  const wanted = new Map<string, ArticleKey>();
  for (const a of articles) {
    for (const key of accessoryKeys(a)) wanted.set(articleKeyString(key), key);
  }
  const accessories = new Map<string, ArticleData>();
  const keys = [...wanted.values()];
  for (let i = 0; i < keys.length; i += ArticleIpcLimits.maxKeysPerRequest) {
    const found = session.getByKeys(keys.slice(i, i + ArticleIpcLimits.maxKeysPerRequest));
    if (!found.ok) return found;
    for (const { libraryId: _id, modifiedAt: _at, ...data } of found.value) {
      accessories.set(articleKeyString(data), data);
    }
  }

  const all = suggestArticles(
    required,
    articles.map((article) => ({
      article,
      accessories: accessoryKeys(article).flatMap(
        (k) => accessories.get(articleKeyString(k)) ?? [],
      ),
    })),
  );
  const top = all.slice(0, ArticleSuggestLimits.maxSuggestions);
  // Nur die gezeigten nachschlagen; ein Verzeichnis aller Kandidaten kostete bei 20 000 Artikeln spürbar Zeit.
  const makers = new Set(top.map((s) => s.key.manufacturer));
  const orders = new Set(top.map((s) => s.key.orderNumber));
  const byKey = new Map(
    articles
      .filter((a) => orders.has(a.orderNumber) && makers.has(a.manufacturer))
      .map((a) => [articleKeyString(a), a]),
  );
  return ok({
    suggestions: top.flatMap((s) => {
      const article = byKey.get(articleKeyString(s.key));
      return article === undefined ? [] : [{ ...s, article }];
    }),
    total: all.length,
    truncated: listed.value.truncated,
    missingAccessories: [...wanted]
      .filter(([id]) => !accessories.has(id))
      .slice(0, MaxMissingAccessories)
      .map(([, key]) => key),
  });
}
