/** Welche Symbole Browser und Suche auf einer Seite anbieten (M11). */
import {
  AllowedRepresentations,
  type PageDiscipline,
  type PageKind,
  type SymbolDefinition,
} from '@ecad/core/contracts';

/**
 * Wie `AllowedRepresentations`, mit einer Ausnahme: Einpolige Symbole fehlen auf elektrischen Seiten, weil eine
 * Linie dort als EINE Leitung in die Netzliste zählt (Review M11 N5). Die Seitenart „Übersicht“ (`overview`)
 * bleibt wie bisher: Sie ist die Seite für Übersichtsdarstellungen, und vorhandene Projekte zeichnen dort so.
 * Gespeicherte Seiten bleiben unberührt; das Modell erlaubt die Symbole weiterhin.
 */
export function offeredOnPage(
  definition: Pick<SymbolDefinition, 'representation'>,
  discipline: PageDiscipline,
  pageKind: PageKind | null,
): boolean {
  if (
    discipline === 'electrical' &&
    pageKind !== 'overview' &&
    definition.representation === 'singleLine'
  ) {
    return false;
  }
  return AllowedRepresentations[discipline].includes(definition.representation);
}
