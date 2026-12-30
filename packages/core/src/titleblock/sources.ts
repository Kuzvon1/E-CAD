/** Auswahlliste der Feldquellen des Schriftfeld-Editors (M15, ADR 0096). */
import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import type { ProjectInfo } from '../contracts/project';
import { TitleBlockRevisionColumns, TitleBlockRevisionLimits } from '../contracts/revision';
import type { TemplateSourceChoice } from '../contracts/templateEditor';
import { TitleBlockFieldSources, type TitleBlockFieldSource } from '../contracts/titleBlock';
import { getOrderedPages } from './pageOrder';
import { resolveTitleBlockField, type TitleBlockFieldContext } from './resolveField';

/** Was nicht im Dokumentzustand steht; ohne Angabe bleiben die betroffenen Beispielwerte leer. */
export interface TemplateSourceContext extends Pick<
  TitleBlockFieldContext,
  'translate' | 'textLanguage' | 'pageNumbering'
> {
  readonly projectInfo?: Pick<ProjectInfo, 'name' | 'description'> | undefined;
}

function groupOf(source: string): TemplateSourceChoice['group'] {
  if (source.startsWith('project.property.') || source.startsWith('page.field.')) return 'custom';
  if (source.includes('revision.')) return 'revision';
  if (source.startsWith('structure.')) return 'structure';
  return source.startsWith('project.') ? 'project' : 'page';
}

/** Eigene Schlüssel: Projekteigenschaften, Seitenwerte und was Vorlagen des Projekts schon nennen. */
function customSources(state: DocumentState): TitleBlockFieldSource[] {
  const out = new Set<string>();
  for (const key of state.properties.keys()) out.add(`project.property.${key}`);
  for (const page of state.pages.values()) {
    for (const key of Object.keys(page.fieldValues)) out.add(`page.field.${key}`);
  }
  for (const t of state.titleBlockTemplates.values()) {
    for (const f of t.definition.titleBlock.fields) {
      if (groupOf(f.source) === 'custom') out.add(f.source);
    }
  }
  return [...out].sort() as TitleBlockFieldSource[];
}

function revisionLineSources(): TitleBlockFieldSource[] {
  const out: TitleBlockFieldSource[] = [];
  for (const scope of ['project', 'page'] as const) {
    for (let line = 1; line <= TitleBlockRevisionLimits.maxLines; line++) {
      for (const column of TitleBlockRevisionColumns) {
        out.push(`${scope}.revision.${line}.${column}`);
      }
    }
  }
  return out;
}

/** `pageId` = Beispielseite; `null` bzw. unbekannt → erste Seite des Projekts. */
export function listTemplateSources(
  state: DocumentState,
  pageId: EntityId | null,
  context: TemplateSourceContext = {},
): readonly TemplateSourceChoice[] {
  const page = (pageId === null ? undefined : state.pages.get(pageId)) ?? getOrderedPages(state)[0];
  const projectInfo = context.projectInfo ?? { name: '', description: '' };
  return [...TitleBlockFieldSources, ...revisionLineSources(), ...customSources(state)].map(
    (source) => ({
      source,
      group: groupOf(source),
      example:
        page === undefined
          ? ''
          : resolveTitleBlockField(source, { ...context, projectInfo, state, page }),
    }),
  );
}
