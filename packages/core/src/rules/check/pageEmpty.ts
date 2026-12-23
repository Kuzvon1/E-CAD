import type { CheckContext, Finding } from './context';

/** `page.empty` (M10): Schaltplanseite ohne ein einziges Objekt. Deckblätter und Übersichten zählen nicht. */
export function checkPageEmpty(ctx: CheckContext): Finding[] {
  return ctx.checkedPages
    .filter((p) => p.kind === 'schematic' && ctx.state.getPageObjectIds(p.id).length === 0)
    .map((p) => ({
      params: {},
      targets: [{ type: 'page', pageId: p.id }],
      pageIds: [p.id],
    }));
}
