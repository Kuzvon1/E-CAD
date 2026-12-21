import { resolveArticleUsages } from '@ecad/core';
import type {
  ArticleReportBuildContext,
  DocumentState,
  DocumentSnapshot,
  ProjectInfo,
} from '@ecad/core';
import { buildGoldenArticleDocument } from '@ecad/core/test-support';
import { buildProjectPageOrder, buildReportPageSet, createReportBuildContext } from '../src/index';
import { stateOf } from './foerderband';

export const projectInfo: ProjectInfo = {
  projectId: 'golden',
  name: 'Förderband',
  description: 'Beispielanlage',
  createdAt: '2026-01-01T00:00:00.000Z',
  modifiedAt: '2026-01-01T00:00:00.000Z',
  createdWithAppVersion: '0.0.0',
};

/** Berichtskontext des Beispielprojekts „Förderband mit Artikeln“ (Reihenfolge ohne Berichtsseiten). */
export function articleContext(
  snapshot: DocumentSnapshot = buildGoldenArticleDocument(),
  variant?: string,
  known?: DocumentState,
): ArticleReportBuildContext {
  const state = known ?? stateOf(snapshot);
  const base = createReportBuildContext(state);
  return {
    ...base,
    usages: resolveArticleUsages(state, variant === undefined ? undefined : { variant }),
    pageOrder: buildProjectPageOrder(state, new Map()),
    projectInfo,
  };
}

import type { EntityId, ReportDefinition } from '@ecad/core';

import { layoutContext } from './helpers';

export const defId = (n: number): EntityId =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

/** Standarddefinitionen wie „Standardberichte anlegen“. */
export function defaultDefinitions(): ReportDefinition[] {
  const kinds = [
    ['coverSheet', 'front'],
    ['tableOfContents', 'front'],
    ['deviceList', 'back'],
    ['billOfMaterials', 'back'],
    ['terminalPlan', 'back'],
    ['cablePlan', 'back'],
    ['connectionList', 'back'],
  ] as const;
  return kinds.map(([reportKind, section], i) => ({
    id: defId(i + 1),
    reportKind,
    section,
    sortIndex: i,
    title: '',
    templateId: null,
    filter: {},
    pageFormat: null,
    orientation: null,
    frameTemplateId: null,
    designationPrefix: '',
  }));
}

export function withDefinitions(
  snapshot: DocumentSnapshot,
  definitions: readonly ReportDefinition[] = defaultDefinitions(),
): DocumentSnapshot {
  return { ...snapshot, reportDefinitions: [...definitions] };
}

/** Seitensatz-Aufruf mit Standardkontext (de, Komma). */
export function pageSetOf(
  snapshot: DocumentSnapshot,
  previous?: Parameters<typeof buildReportPageSet>[2],
) {
  const state = stateOf(snapshot);
  const full = articleContext(snapshot, undefined, state);
  const build: Omit<ArticleReportBuildContext, 'pageOrder'> = {
    state: full.state,
    connectivity: full.connectivity,
    connections: full.connections,
    formatDevice: full.formatDevice,
    usages: full.usages,
    projectInfo: full.projectInfo,
  };
  return {
    state,
    set: buildReportPageSet(
      state,
      {
        build: { ...build, usages: resolveArticleUsages(state) },
        layout: layoutContext(undefined, state),
        language: 'de',
        decimalSeparator: ',',
      },
      previous,
    ),
  };
}
