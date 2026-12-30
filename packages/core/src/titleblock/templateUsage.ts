/** Wo eine Schriftfeldvorlage wirkt und ob sie passt (M15, ADR 0096). */
import type { DocumentState } from '../contracts/commands';
import {
  BuiltinIds,
  PageFormats,
  type EntityId,
  type PageFormatId,
  type PageOrientation,
} from '../contracts/document';
import type { TemplateEditorFunctions, TemplateFitProblem } from '../contracts/templateEditor';
import type { TitleBlockDefinition } from '../contracts/titleBlock';
import { findFrameFitProblem, type FrameZone } from '../rules/frameLayout';
import { computePageFrameLayout } from '../rules/pagePaths';
import { getOrderedPages } from './pageOrder';

const pathKey = (columns: readonly FrameZone[] | undefined): string =>
  (columns ?? []).map((c) => `${c.label}:${String(c.start)}:${String(c.end)}`).join(' ');

/**
 * `next` = Entwurf, verglichen mit der gespeicherten Fassung. `reports`: Berichtsseiten benutzen die Vorlage,
 * über die Projektvorgabe oder eine Berichtsdefinition. `numberedWires`: Leitungen mit Nummer auf den Seiten mit
 * geänderten Pfaden, wenn die Nummernvorlage `{column}` enthält.
 */
export const getTemplateUsage: TemplateEditorFunctions['getUsage'] = (state, templateId, next) => {
  const pages = getOrderedPages(state).filter((p) => p.templateId === templateId);
  const { defaultTemplateId, reports } = state.settings;
  const reportTemplate =
    reports.templateId ?? defaultTemplateId ?? BuiltinIds.defaultTitleBlockTemplate;
  const stored = state.titleBlockTemplates.get(templateId);
  const changed: EntityId[] = [];
  if (stored !== undefined) {
    const after = {
      pages: state.pages,
      titleBlockTemplates: new Map([[templateId, { ...stored, definition: next }]]),
    };
    for (const p of pages) {
      const before = computePageFrameLayout(state, p.id)?.zones?.columns;
      if (pathKey(before) !== pathKey(computePageFrameLayout(after, p.id)?.zones?.columns)) {
        changed.push(p.id);
      }
    }
  }
  let numberedWires = 0;
  if (state.settings.wires.numbering.template.includes('{column}')) {
    for (const pageId of changed) {
      for (const id of state.getPageObjectIds(pageId)) {
        const o = state.pageObjects.get(id);
        if (o?.kind === 'wire' && o.attributes.number !== '') numberedWires++;
      }
    }
  }
  return {
    pageIds: pages.map((p) => p.id),
    projectDefault: defaultTemplateId === templateId,
    reports:
      reportTemplate === templateId ||
      [...state.reportDefinitions.values()].some((d) => d.frameTemplateId === templateId),
    changedPathPageIds: changed,
    numberedWires,
  };
};

const Formats: readonly PageFormatId[] = ['A4', 'A3', 'A2', 'A1', 'A0'];
const Orientations: readonly PageOrientation[] = ['portrait', 'landscape'];

/** Blattgrößen der Seiten, der Berichtseinstellung und der Berichtsdefinitionen. */
function usedSheets(
  state: DocumentState,
): { format: PageFormatId; orientation: PageOrientation }[] {
  const { reports } = state.settings;
  const used = new Set<string>([`${reports.pageFormat} ${reports.orientation}`]);
  for (const p of state.pages.values()) used.add(`${p.format} ${p.orientation}`);
  for (const d of state.reportDefinitions.values()) {
    used.add(`${d.pageFormat ?? reports.pageFormat} ${d.orientation ?? reports.orientation}`);
  }
  return Formats.flatMap((format) =>
    Orientations.filter((o) => used.has(`${format} ${o}`)).map((orientation) => ({
      format,
      orientation,
    })),
  );
}

export const checkTemplateFit: TemplateEditorFunctions['checkFit'] = (
  state,
  _templateId,
  next: TitleBlockDefinition,
) =>
  usedSheets(state).flatMap(({ format, orientation }): TemplateFitProblem[] => {
    const { width, height } = PageFormats[format];
    const landscape = orientation === 'landscape';
    const reason = findFrameFitProblem(
      landscape ? height : width,
      landscape ? width : height,
      next.frame,
      next.titleBlock,
    );
    return reason === null ? [] : [{ format, orientation, reason }];
  });
