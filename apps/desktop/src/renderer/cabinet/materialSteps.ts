/** Artikel aus dem Stamm für ein Profil: vorhandene Projektkopie benutzen, sonst zuerst übernehmen. */
import { articleCommandFactories, createdEntityIds } from '@ecad/core';
import type {
  ArticleData,
  ChangeSet,
  Command,
  DocumentState,
  EntityId,
} from '@ecad/core/contracts';
import { keyText, toArticleData } from '../articles/articleForm';

export interface ArticleStep {
  /** Projektartikel mit demselben Hersteller und derselben Bestellnummer; er bleibt unverändert. */
  readonly existing: EntityId | null;
  readonly upsert: Command;
  readonly createdId: (previous: ChangeSet | null) => EntityId | null;
}

export function articleStep(state: DocumentState, data: ArticleData): ArticleStep {
  const found = [...state.articles.values()].find((a) => keyText(a) === keyText(data));
  return {
    existing: found?.id ?? null,
    upsert: articleCommandFactories.upsertProjectArticles([toArticleData(data)]),
    createdId: (previous) =>
      previous === null ? null : (createdEntityIds(previous, 'article')[0] ?? null),
  };
}
