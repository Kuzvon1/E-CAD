import type { DocumentState, Language, Page, ProjectInfo, ProjectPageNumbering } from '@ecad/core';
import { resolveTitleBlockField } from '@ecad/core';

/** Schriftfeld-Feldauflösung einer Seite (Quelle: core `resolveTitleBlockField`). */
export interface FieldResolver {
  resolve(source: string): string;
}

export function createFieldResolver(
  state: DocumentState,
  page: Page,
  projectInfo: ProjectInfo,
  translate: (key: string) => string,
  /** M6: Blatt x von y im Projekt inkl. Berichtsseiten; fehlt → Seitenbaum-Reihenfolge. */
  pageNumbering?: ProjectPageNumbering,
  /** M10: Sprache von Revisionsdatum und -status; fehlt → Quellsprache des Projekts. */
  textLanguage?: Language,
): FieldResolver {
  return {
    resolve: (source) =>
      resolveTitleBlockField(source, {
        state,
        page,
        projectInfo,
        pageNumbering,
        textLanguage,
        // Nicht übersetzte Schlüssel (leer oder unverändert) → Rohwert (wie bisher).
        translate: (key) => {
          const t = translate(key);
          const missing = t === '' || t === key;
          return missing && key.startsWith('pageKinds.') ? page.kind : t;
        },
      }),
  };
}
