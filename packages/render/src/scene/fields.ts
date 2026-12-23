import type { DocumentState, Page, ProjectInfo, ProjectPageNumbering } from '@ecad/core';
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
): FieldResolver {
  return {
    resolve: (source) =>
      resolveTitleBlockField(source, {
        state,
        page,
        projectInfo,
        pageNumbering,
        // Nicht übersetzte Schlüssel (leer oder unverändert) → Rohwert (wie bisher).
        translate: (key) => {
          const t = translate(key);
          const missing = t === '' || t === key;
          return missing && key.startsWith('pageKinds.') ? page.kind : t;
        },
      }),
  };
}
