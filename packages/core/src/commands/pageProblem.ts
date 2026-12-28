import { AllowedRepresentations, type PageDiscipline } from '../contracts/disciplines';
import type { PageObject } from '../contracts/document';
import type { RepresentationKind } from '../contracts/symbol';

/**
 * Darf ein eingefügtes Objekt auf eine Seite dieser Fachrichtung? Gemeinsam für Makros und das gewöhnliche
 * Einfügen (M11, Review W1).
 */

/** Seiten, deren Linien und Unterbrechungsstellen dasselbe bedeuten. */
const WireMeaning: Readonly<Record<PageDiscipline, string>> = {
  electrical: 'electrical',
  singleLine: 'singleLine',
  fluid: 'flow',
  process: 'flow',
};

export type PageProblem = 'representationNotAllowed' | 'notOnThisPageKind';

/**
 * `null` = erlaubt. Neben den Invarianten der Zielseite gilt: Linien und Unterbrechungsstellen wechseln ihre
 * Bedeutung nicht (aus einer Übersichtslinie würde sonst unbemerkt eine Leitung). Grafik und Texte gehen überall.
 */
export function findObjectPageProblem(
  o: PageObject,
  representation: RepresentationKind | undefined,
  source: PageDiscipline,
  target: PageDiscipline,
): PageProblem | null {
  if (o.kind === 'symbol') {
    if (representation !== undefined && !AllowedRepresentations[target].includes(representation)) {
      return 'representationNotAllowed';
    }
    return target !== 'electrical' && o.stripAssignments !== undefined ? 'notOnThisPageKind' : null;
  }
  if (o.kind === 'potentialConnector' || o.kind === 'cableDefinition') {
    return target === 'electrical' ? null : 'notOnThisPageKind';
  }
  if (o.kind === 'wire' || o.kind === 'continuation') {
    return WireMeaning[source] === WireMeaning[target] ? null : 'notOnThisPageKind';
  }
  return null;
}
