import { type ArticleData, type EcadResult } from '@ecad/core';

/** Prüffunktion für Artikeldaten; Standard ist `validateArticleData` aus `@ecad/core` (Tests können eine eigene übergeben). */
export type ArticleValidator = (data: unknown) => EcadResult<ArticleData>;
