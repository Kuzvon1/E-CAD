import { formatPageDesignation, getOrderedPages, structureChain } from '@ecad/core';
import type {
  BuildProjectPageOrder,
  DocumentState,
  EntityId,
  Language,
  ProjectPageOrder,
  ProjectPageOrderEntry,
  ReportDefinition,
} from '@ecad/core';
import { reportText } from './catalog';

/** Kennungskürzel einer Definition (`STL`): eigenes Kürzel, sonst Katalogkürzel der Berichtssprache. */
export function definitionPrefix(definition: ReportDefinition, language: Language): string {
  return definition.designationPrefix !== ''
    ? definition.designationPrefix
    : reportText(language, `abbreviations.${definition.reportKind}`);
}

/** Titel einer Definition: eigener Titel, sonst Katalogtitel. */
export function definitionTitle(definition: ReportDefinition, language: Language): string {
  return definition.title !== ''
    ? definition.title
    : reportText(language, `titles.${definition.reportKind}`);
}

/**
 * Reihenfolge aller Blätter (`BuildProjectPageOrder`): Berichte vorn (nach `sortIndex`, je Bericht alle
 * Seiten), Projektseiten in Seitenbaum-Reihenfolge, Berichte hinten. `reportPageCounts`: Seitenzahl je
 * Definition (fehlt = 0). `language` (Standard `de`) bestimmt Kürzel und Titel der Berichtsseiten; die
 * Seitentitel der Berichtsseiten setzt `buildReportPageSet` nachträglich aus den berechneten Seiten ein.
 */
export function buildProjectPageOrder(
  state: DocumentState,
  reportPageCounts: ReadonlyMap<EntityId, number>,
  language: Language = 'de',
): ProjectPageOrder {
  const entries: Omit<ProjectPageOrderEntry, 'sheet'>[] = [];
  const addReports = (ids: readonly EntityId[]): void => {
    for (const id of ids) {
      const def = state.reportDefinitions.get(id);
      if (def === undefined) continue;
      const count = Math.max(0, Math.trunc(reportPageCounts.get(id) ?? 0));
      const prefix = definitionPrefix(def, language);
      const title = definitionTitle(def, language);
      for (let index = 1; index <= count; index++) {
        entries.push({
          ref: { type: 'report', definitionId: id, index },
          designation: `${prefix}/${String(index)}`,
          title,
        });
      }
    }
  };
  addReports(state.getReportDefinitionIds('front'));
  const style = state.settings.designationStyle;
  for (const page of getOrderedPages(state)) {
    entries.push({
      ref: { type: 'page', pageId: page.id },
      designation: formatPageDesignation(
        structureChain(state, page.functionNodeId).map((n) => n.code),
        structureChain(state, page.locationNodeId).map((n) => n.code),
        page.number,
        style,
      ),
      title: page.title,
    });
  }
  addReports(state.getReportDefinitionIds('back'));
  return { entries: entries.map((e, i) => ({ ...e, sheet: i + 1 })) };
}

// Prüfung gegen den Contract (der Contract-Typ kennt `language` nicht).
export const _contract: BuildProjectPageOrder = buildProjectPageOrder;
