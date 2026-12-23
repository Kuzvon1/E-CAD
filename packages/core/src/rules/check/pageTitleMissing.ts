import type { CheckContext, Finding } from './context';

/** `page.titleMissing` (M10): Seite ohne Titel; Schriftfeld und Inhaltsverzeichnis bleiben dort leer. */
export function checkPageTitleMissing(ctx: CheckContext): Finding[] {
  return ctx.checkedPages
    .filter((p) => p.title.trim() === '')
    .map((p) => ({
      params: {},
      targets: [{ type: 'page', pageId: p.id }],
      pageIds: [p.id],
    }));
}
