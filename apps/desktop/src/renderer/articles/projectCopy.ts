import type { ArticleData } from '@ecad/core/contracts';
import { sameData, toArticleData } from '../articles/articleForm';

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
  const addsFunctions = copy.functions === undefined && library.functions !== undefined;
  const filled = addsFunctions ? { ...copy, functions: library.functions } : copy;
  const differs = !sameData(filled, library);
  const update = differs && choice === 'updateProject';
  return {
    article: toArticleData(update ? library : filled),
    onDifferentProjectArticle: update || addsFunctions ? 'updateProject' : 'keepProject',
    differs,
    addsFunctions,
  };
}
