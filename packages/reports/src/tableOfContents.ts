import { structureChain } from '@ecad/core';
import type {
  ArticleReportBuildContext,
  BuildCoverSheet,
  BuildTableOfContents,
  CoverSheetField,
  TableOfContentsModel,
  TableOfContentsRow,
} from '@ecad/core';
import { formatDesignation } from '@ecad/core';

/**
 * Inhaltsverzeichnis (`BuildTableOfContents`): eine Zeile je Blatt aus `ctx.pageOrder` (Berichtsseiten und
 * Projektseiten, auch das Inhaltsverzeichnis selbst). Funktion/Ort der Projektseiten als Kennzeichenkette.
 */
export const buildTableOfContents: BuildTableOfContents = (
  ctx: ArticleReportBuildContext,
): TableOfContentsModel => {
  const { state } = ctx;
  const style = state.settings.designationStyle;
  const text = (aspect: 'function' | 'location', nodeId: string | null): string =>
    formatDesignation(
      structureChain(state, nodeId).map((n) => ({ aspect, code: n.code })),
      style,
    );
  const target = (pageId: string): { targetPageId?: string } =>
    ctx.links === true ? { targetPageId: pageId } : {};
  const rows: TableOfContentsRow[] = ctx.pageOrder.entries.map((entry): TableOfContentsRow => {
    if (entry.ref.type === 'page') {
      const page = state.pages.get(entry.ref.pageId);
      return {
        sheet: entry.sheet,
        designation: entry.designation,
        title: entry.title,
        pageKind: page?.kind ?? 'schematic',
        reportKind: null,
        functionDesignation: text('function', page?.functionNodeId ?? null),
        locationDesignation: text('location', page?.locationNodeId ?? null),
        ...target(entry.ref.pageId),
      };
    }
    return {
      sheet: entry.sheet,
      designation: entry.designation,
      title: entry.title,
      pageKind: 'report',
      reportKind: state.reportDefinitions.get(entry.ref.definitionId)?.reportKind ?? null,
      functionDesignation: '',
      locationDesignation: '',
      // gleiche Form wie render `reportPageId`
      ...target(`report:${entry.ref.definitionId}:${String(entry.ref.index)}`),
    };
  });
  return { kind: 'tableOfContents', rows, warnings: [] };
};

/** Felder des Deckblatts (Quellen wie Schriftfeld, soweit ohne Seite auflösbar); leere Werte entfallen. */
export const buildCoverSheet: BuildCoverSheet = (ctx, layout) => {
  const { state, projectInfo } = ctx;
  const resolve = (source: string): string => {
    if (source === 'project.name') return projectInfo.name;
    if (source === 'project.description') return projectInfo.description;
    if (source.startsWith('project.property.')) {
      return state.properties.get(source.slice('project.property.'.length))?.value ?? '';
    }
    return '';
  };
  const fields: CoverSheetField[] = [];
  for (const f of layout.fields) {
    const value = resolve(f.source);
    if (value === '') continue;
    fields.push({ label: f.label, value, emphasis: f.emphasis });
  }
  return { kind: 'coverSheet', fields };
};
