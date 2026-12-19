import type { DocumentState, Page, ProjectInfo } from '@ecad/core';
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
): FieldResolver {
  return {
    resolve: (source) =>
      resolveTitleBlockField(source, {
        state,
        page,
        projectInfo,
        // Nicht übersetzte Schlüssel (leer oder unverändert) → Rohwert (wie bisher).
        translate: (key) => {
          const t = translate(key);
          return t === '' || t === key ? page.kind : t;
        },
      }),
  };
}
