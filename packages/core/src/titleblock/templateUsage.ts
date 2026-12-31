/** Wo eine Schriftfeldvorlage wirkt und ob sie passt (M15, ADR 0096). */
import type { DocumentState } from '../contracts/commands';
import {
  BuiltinIds,
  PageFormats,
  type EntityId,
  type Page,
  type PageFormatId,
  type PageOrientation,
  type ProjectSettings,
} from '../contracts/document';
import type {
  TemplateEditorFunctions,
  TemplateFitProblem,
  TemplateUsage,
} from '../contracts/templateEditor';
import type { ReportDefinition } from '../contracts/reportTemplates';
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
  let changed: EntityId[] = [];
  if (stored !== undefined) {
    const after = {
      pages: state.pages,
      titleBlockTemplates: new Map([[templateId, { ...stored, definition: next }]]),
    };
    changed = changedPathPages(state, after, pages);
  }
  return {
    pageIds: pages.map((p) => p.id),
    projectDefault: defaultTemplateId === templateId,
    reports:
      reportTemplate === templateId ||
      [...state.reportDefinitions.values()].some((d) => d.frameTemplateId === templateId),
    changedPathPageIds: changed,
    numberedWires: countNumberedWires(state, changed),
  };
};

/**
 * Wirkung von `assignTitleBlockTemplate`: nur die Seiten, die die Vorlage noch nicht benutzen, mit den Seiten
 * geänderter Strompfade und den Leitungsnummern darauf (wie `getTemplateUsage`).
 */
export function getAssignmentUsage(
  state: DocumentState,
  templateId: EntityId,
): Pick<TemplateUsage, 'pageIds' | 'changedPathPageIds' | 'numberedWires'> {
  const pages = getOrderedPages(state).filter(
    (p) => p.templateId !== null && p.templateId !== templateId,
  );
  const after = {
    pages: new Map(pages.map((p) => [p.id, { ...p, templateId }])),
    titleBlockTemplates: state.titleBlockTemplates,
  };
  const changed = changedPathPages(state, after, pages);
  return {
    pageIds: pages.map((p) => p.id),
    changedPathPageIds: changed,
    numberedWires: countNumberedWires(state, changed),
  };
}

function changedPathPages(
  before: DocumentState,
  after: Parameters<typeof computePageFrameLayout>[0],
  pages: readonly Page[],
): EntityId[] {
  const columns = (s: Parameters<typeof computePageFrameLayout>[0], id: EntityId): string =>
    pathKey(computePageFrameLayout(s, id)?.zones?.columns);
  return pages.filter((p) => columns(before, p.id) !== columns(after, p.id)).map((p) => p.id);
}

/** Leitungen mit Nummer auf diesen Seiten, wenn die Nummernvorlage `{column}` enthält. */
function countNumberedWires(state: DocumentState, pageIds: readonly EntityId[]): number {
  if (!state.settings.wires.numbering.template.includes('{column}')) return 0;
  let count = 0;
  for (const pageId of pageIds) {
    for (const id of state.getPageObjectIds(pageId)) {
      const o = state.pageObjects.get(id);
      if (o?.kind === 'wire' && o.attributes.number !== '') count++;
    }
  }
  return count;
}

const Formats: readonly PageFormatId[] = ['A4', 'A3', 'A2', 'A1', 'A0'];
const Orientations: readonly PageOrientation[] = ['portrait', 'landscape'];

interface Sheet {
  readonly format: PageFormatId;
  readonly orientation: PageOrientation;
}

const sheetKey = (s: Sheet): string => `${s.format} ${s.orientation}`;

/** Ohne Doppel, in fester Reihenfolge (kleinstes Format zuerst). */
function distinct(sheets: Iterable<Sheet>): Sheet[] {
  const used = new Set<string>();
  for (const s of sheets) used.add(sheetKey(s));
  return Formats.flatMap((format) =>
    Orientations.filter((o) => used.has(`${format} ${o}`)).map((orientation) => ({
      format,
      orientation,
    })),
  );
}

const pageSheets = (state: DocumentState): Sheet[] => [...state.pages.values()];

/** Blattgrößen der Berichtsseiten: Einstellung und Berichtsdefinitionen. */
function reportSheets(state: DocumentState, settings: ProjectSettings): Sheet[] {
  const { pageFormat, orientation } = settings.reports;
  return [
    { format: pageFormat, orientation },
    ...[...state.reportDefinitions.values()].map((d) => ({
      format: d.pageFormat ?? pageFormat,
      orientation: d.orientation ?? orientation,
    })),
  ];
}

/** Blattgrößen der Seiten, der Berichtseinstellung und der Berichtsdefinitionen. */
const usedSheets = (state: DocumentState): Sheet[] =>
  distinct([...pageSheets(state), ...reportSheets(state, state.settings)]);

/** Blätter, auf denen `definition` keinen Platz hat. */
function problemsOn(
  sheets: readonly Sheet[],
  definition: TitleBlockDefinition,
): TemplateFitProblem[] {
  return sheets.flatMap(({ format, orientation }): TemplateFitProblem[] => {
    const { width, height } = PageFormats[format];
    const landscape = orientation === 'landscape';
    const reason = findFrameFitProblem(
      landscape ? height : width,
      landscape ? width : height,
      definition.frame,
      definition.titleBlock,
    );
    return reason === null ? [] : [{ format, orientation, reason }];
  });
}

export interface AssignmentFitProblem extends TemplateFitProblem {
  readonly templateId: EntityId;
}

const firstProblem = (
  state: DocumentState,
  templateId: EntityId,
  sheets: readonly Sheet[],
): AssignmentFitProblem | null => {
  const template = state.titleBlockTemplates.get(templateId);
  const problem =
    template === undefined ? undefined : problemsOn(distinct(sheets), template.definition)[0];
  return problem === undefined ? null : { ...problem, templateId };
};

/**
 * Vor einer Änderung der Projekteinstellungen: neue Vorgabe, Berichtsvorlage oder Berichtsformat. Eine zu große
 * Vorlage legte sonst das Layout aller Berichtsseiten lahm (ADR 0096).
 */
export function findSettingsFitProblem(
  state: DocumentState,
  next: ProjectSettings,
): AssignmentFitProblem | null {
  const before = state.settings;
  const defaultChanged = next.defaultTemplateId !== before.defaultTemplateId;
  const reportsChanged =
    next.reports.templateId !== before.reports.templateId ||
    next.reports.pageFormat !== before.reports.pageFormat ||
    next.reports.orientation !== before.reports.orientation;
  if (defaultChanged && next.defaultTemplateId !== null) {
    // Berichte benutzen die Vorgabe nur ohne eigene Berichtsvorlage.
    const sheets = [
      ...pageSheets(state),
      ...(next.reports.templateId === null ? reportSheets(state, next) : []),
    ];
    const problem = firstProblem(state, next.defaultTemplateId, sheets);
    if (problem !== null) return problem;
  }
  if (!defaultChanged && !reportsChanged) return null;
  const reportTemplate =
    next.reports.templateId ?? next.defaultTemplateId ?? BuiltinIds.defaultTitleBlockTemplate;
  return firstProblem(state, reportTemplate, reportSheets(state, next));
}

/** Vor dem Anlegen oder Ändern einer Berichtsdefinition mit eigener Vorlage oder eigenem Blatt. */
export function findDefinitionFitProblem(
  state: DocumentState,
  next: Pick<ReportDefinition, 'frameTemplateId' | 'pageFormat' | 'orientation'>,
): AssignmentFitProblem | null {
  const { reports, defaultTemplateId } = state.settings;
  const templateId =
    next.frameTemplateId ??
    reports.templateId ??
    defaultTemplateId ??
    BuiltinIds.defaultTitleBlockTemplate;
  return firstProblem(state, templateId, [
    {
      format: next.pageFormat ?? reports.pageFormat,
      orientation: next.orientation ?? reports.orientation,
    },
  ]);
}

export const checkTemplateFit: TemplateEditorFunctions['checkFit'] = (
  state,
  _templateId,
  next: TitleBlockDefinition,
) => problemsOn(usedSheets(state), next);
