import { diffProjectArticles } from '@ecad/core';
import type {
  Article,
  ArticleData,
  ArticleKey,
  ArticleLibraryDiff,
  DocumentState,
  EntityId,
} from '@ecad/core/contracts';
import { keyText, toArticleData } from './articleForm';
import { keepRecorded } from './projectCopy';

export interface ProjectArticleRow {
  readonly article: Article;
  readonly used: boolean;
  readonly diff: ArticleLibraryDiff | null;
}

/**
 * Verwendete Projektartikel: mit Zuordnung, sowie das Zubehör verwendeter Artikel (wie der Befehl
 * `deleteProjectArticles` ohne Auswahl, der genau die übrigen entfernt).
 */
export function usedArticleIds(state: DocumentState): ReadonlySet<EntityId> {
  const assigned = new Set<EntityId>();
  for (const a of state.articleAssignments.values()) assigned.add(a.articleId);
  const used = new Set<EntityId>();
  for (const article of state.articles.values()) {
    if (!assigned.has(article.id)) continue;
    used.add(article.id);
    for (const acc of article.accessories) {
      const target = state.findArticleByKey({
        manufacturer: acc.manufacturer === '' ? article.manufacturer : acc.manufacturer,
        orderNumber: acc.orderNumber,
      });
      if (target !== undefined) used.add(target.id);
    }
  }
  return used;
}

/**
 * Stammdaten für den Abgleich: Macht der Stamm keine Angabe zu den Funktionen, gelten die des Projekts und zählen nicht
 * als Abweichung. So löscht „Aus Stamm aktualisieren“ sie nie ohne Absicht (ADR 0088).
 */
function comparable(state: DocumentState, library: readonly ArticleData[]): readonly ArticleData[] {
  return library.map((a) => keepRecorded(a, state.findArticleByKey(a)));
}

/** Zeilen des Fensters „Projektartikel“, nach Hersteller und Bestellnummer sortiert. `library` null = nicht abgeglichen. */
export function buildProjectArticleRows(
  state: DocumentState,
  library: readonly ArticleData[] | null,
): readonly ProjectArticleRow[] {
  const used = usedArticleIds(state);
  const diffs = library === null ? null : diffProjectArticles(state, comparable(state, library));
  const byId = new Map(diffs?.map((d) => [d.articleId, d]));
  return [...state.articles.values()]
    .sort(
      (a, b) =>
        a.manufacturer.localeCompare(b.manufacturer) ||
        a.orderNumber.localeCompare(b.orderNumber, undefined, { numeric: true }),
    )
    .map((article) => ({
      article,
      used: used.has(article.id),
      diff: byId.get(article.id) ?? null,
    }));
}

/** Stammdaten zu den geänderten Projektartikeln (für „Aus Stamm aktualisieren“). */
export function updatesFromLibrary(
  rows: readonly ProjectArticleRow[],
  library: readonly ArticleData[],
  only?: ReadonlySet<EntityId>,
): readonly ArticleData[] {
  const wanted = new Set(
    rows
      .filter((r) => r.diff?.status === 'changed' && (only === undefined || only.has(r.article.id)))
      .map((r) => keyText(r.article)),
  );
  const copies = new Map(rows.map((r) => [keyText(r.article), r.article]));
  return library
    .filter((a) => wanted.has(keyText(a)))
    .map((a) => toArticleData(keepRecorded(a, copies.get(keyText(a)))));
}

export function projectKeys(state: DocumentState): readonly ArticleKey[] {
  return [...state.articles.values()].map((a) => ({
    manufacturer: a.manufacturer,
    orderNumber: a.orderNumber,
  }));
}
