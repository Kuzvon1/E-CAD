import type { ArticleData } from '@ecad/core/contracts';
import { sameData, toArticleData } from './articleForm';

export type CopyChoice = 'keepProject' | 'updateProject';

export interface CopyDecision {
  /** Daten, mit denen das Gerät angelegt wird. */
  readonly article: ArticleData;
  readonly onDifferentProjectArticle: CopyChoice;
  /** Projektkopie und Stamm weichen in vorhandenen Angaben ab: Der Anwender entscheidet. */
  readonly differs: boolean;
  /** Die Projektkopie bekommt die bisher fehlende Angabe zu den Funktionen. */
  readonly addsFunctions: boolean;
}

/**
 * Stammdaten ohne Angabe zu den Funktionen lassen die der Projektkopie stehen, wie beim Import (ADR 0088). „Hat keine“
 * (leere Liste) ist eine Angabe und gilt.
 */
export function keepRecorded(library: ArticleData, copy: ArticleData | undefined): ArticleData {
  return library.functions === undefined && copy?.functions !== undefined
    ? { ...library, functions: copy.functions }
    : library;
}

/**
 * Artikel aus dem Stamm gegen die Kopie im Projekt (ADR 0089): Fehlende Funktionen werden ergänzt, alles andere nur
 * auf ausdrücklichen Wunsch überschrieben. `null`, wenn es den Artikel an beiden Stellen nicht gibt.
 */
export function decideCopy(
  library: ArticleData | null,
  copy: ArticleData | undefined,
  choice: CopyChoice,
): CopyDecision | null {
  const only = copy === undefined ? library : library === null ? copy : null;
  if (copy === undefined || library === null) {
    return only === null
      ? null
      : {
          article: toArticleData(only),
          onDifferentProjectArticle: 'keepProject',
          differs: false,
          addsFunctions: false,
        };
  }
  const master = keepRecorded(library, copy);
  const addsFunctions = copy.functions === undefined && master.functions !== undefined;
  const filled = addsFunctions ? { ...copy, functions: master.functions } : copy;
  const differs = !sameData(filled, master);
  const update = differs && choice === 'updateProject';
  return {
    article: toArticleData(update ? master : filled),
    onDifferentProjectArticle: update || addsFunctions ? 'updateProject' : 'keepProject',
    differs,
    addsFunctions,
  };
}
