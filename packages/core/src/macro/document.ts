import type { DocumentSnapshot, Page, PageKind } from '../contracts/document';
import type { PageDiscipline } from '../contracts/disciplines';
import type { ClipboardPayload } from '../contracts/editing';
import { buildEmptySnapshot } from '../test-support/snapshot';

/**
 * Makroinhalt als kleines Projekt mit einer Seite (ADR 0065): Grundlage der Prüfung fremder Dateien und der
 * Vorschau.
 */

const PageKindOfDiscipline: Readonly<Record<PageDiscipline, PageKind>> = {
  electrical: 'schematic',
  singleLine: 'singleLine',
  fluid: 'fluid',
  process: 'process',
};

const byId = <T extends { readonly id: string }>(list: readonly T[] | undefined): T[] =>
  [...(list ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** `pageId`: die gemeinsame Seiten-ID der Objekte. Objekte, die nicht passen, fallen bei der Prüfung auf. */
export function macroSnapshot(
  content: ClipboardPayload,
  discipline: PageDiscipline,
  pageId: string,
): DocumentSnapshot {
  const page: Page = {
    id: pageId,
    kind: PageKindOfDiscipline[discipline],
    functionNodeId: null,
    locationNodeId: null,
    number: 1,
    title: '',
    format: 'A0',
    orientation: 'landscape',
    templateId: null,
    gridSize: null,
    fieldValues: {},
  };
  return {
    ...buildEmptySnapshot({ sessionId: 'macro' }),
    pages: [page],
    pageObjects: byId(content.objects),
    devices: byId(content.devices),
    projectSymbols: byId(content.projectSymbols),
    potentials: byId(content.potentials),
    terminalTypes: byId(content.terminalTypes),
    terminalStrips: byId(content.terminalStrips),
    stripEntries: byId(content.stripEntries),
    terminalBridges: byId(content.terminalBridges),
    cableTypes: byId(content.cableTypes),
    cables: byId(content.cables),
    cableCores: byId(content.cableCores),
    articles: byId(content.articles),
    articleAssignments: byId(content.articleAssignments),
  };
}
