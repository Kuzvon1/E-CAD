import type { ArticleData, DocumentState } from '@ecad/core/contracts';
import { accessoryKeys, keyText } from './articleForm';
import { decideCopy, type CopyChoice, type CopyDecision } from './projectCopy';

/** Was der Stamm zum gewählten Artikel hergibt. */
export interface AssignLibraryData {
  /** `null`: nicht im Stamm oder Stamm nicht lesbar. */
  readonly article: ArticleData | null;
  readonly accessories: readonly ArticleData[];
}

export interface AssignPlan extends CopyDecision {
  readonly accessories: readonly ArticleData[];
  /** Zubehör im Projekt, das nur die fehlende Angabe zu den Funktionen bekommt. */
  readonly filled: readonly ArticleData[];
}

const functionsOnly = (copy: ArticleData, library: ArticleData | null): ArticleData | null =>
  library === null ? null : { ...copy, functions: library.functions };

/**
 * „Artikel zuordnen“: Welche Daten kommen ins Projekt? Vorhandene Kopien bleiben, außer der Anwender will es anders;
 * fehlende Funktionen werden immer ergänzt (ADR 0088). Aus der Quelle „Projektartikel“ zählt vom Stamm nur die Angabe
 * zu den Funktionen.
 */
export function planAssign(
  state: DocumentState,
  selected: ArticleData,
  source: 'library' | 'project',
  library: AssignLibraryData,
  choice: CopyChoice,
): AssignPlan | null {
  const copy = state.findArticleByKey(selected);
  const main =
    source === 'library' || copy === undefined ? selected : functionsOnly(copy, library.article);
  const decision = decideCopy(main, copy, choice);
  if (decision === null) return null;
  const accessories: ArticleData[] = [];
  const filled: ArticleData[] = [];
  for (const key of accessoryKeys(decision.article)) {
    const own = state.findArticleByKey(key);
    const stored = library.accessories.find((a) => keyText(a) === keyText(key)) ?? null;
    // Aus der Quelle „Projektartikel“ kommt kein neues Zubehör dazu.
    if (source === 'project' && own === undefined) continue;
    const part = decideCopy(stored, own, 'keepProject');
    if (part === null) continue;
    accessories.push(part.article);
    if (part.addsFunctions) filled.push(part.article);
  }
  return { ...decision, accessories, filled };
}
