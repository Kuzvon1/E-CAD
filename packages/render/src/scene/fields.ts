import type { DocumentState, EntityId, Page, ProjectInfo, StructureNode } from '@ecad/core';
import { comparePageKeys, formatDesignation, formatPageDesignation, pageSortKey } from '@ecad/core';

/**
 * Vorläufige Feldauflösung im Renderpaket, bis core `resolveTitleBlockField` (T1b) liefert.
 * Gleiche Quellen wie `TitleBlockFieldSources`; unbekannte Quelle → leerer Text.
 */
export interface FieldResolver {
  resolve(source: string): string;
}

function chain(state: DocumentState, id: EntityId | null): StructureNode[] {
  const out: StructureNode[] = [];
  let cur = id === null ? undefined : state.structureNodes.get(id);
  while (cur) {
    out.unshift(cur);
    cur = cur.parentId === null ? undefined : state.structureNodes.get(cur.parentId);
  }
  return out;
}

export function createFieldResolver(
  state: DocumentState,
  page: Page,
  projectInfo: ProjectInfo,
  translate: (key: string) => string,
): FieldResolver {
  const style = state.settings.designationStyle;
  const fn = chain(state, page.functionNodeId);
  const loc = chain(state, page.locationNodeId);
  const keyOf = (p: Page): string =>
    pageSortKey(
      chain(state, p.functionNodeId).map((n) => n.code),
      chain(state, p.locationNodeId).map((n) => n.code),
      p.number,
    );
  let sorted: string[] | null = null;
  const position = (): { index: number; count: number } => {
    sorted ??= [...state.pages.values()].map((p) => `${keyOf(p)}\u0000${p.id}`);
    sorted.sort(comparePageKeys);
    const i = sorted.findIndex((s) => s.endsWith(`\u0000${page.id}`));
    return { index: i + 1, count: sorted.length };
  };
  return {
    resolve(source: string): string {
      switch (source) {
        case 'project.name':
          return projectInfo.name;
        case 'project.description':
          return projectInfo.description;
        case 'page.number':
          return String(page.number);
        case 'page.title':
          return page.title;
        case 'page.designation':
          return formatPageDesignation(
            fn.map((n) => n.code),
            loc.map((n) => n.code),
            page.number,
            style,
          );
        case 'page.kind': {
          const key = `page.kind.${page.kind}`;
          const t = translate(key);
          return t === '' || t === key ? page.kind : t;
        }
        case 'page.format':
          return page.format;
        case 'page.index':
          return String(position().index);
        case 'page.count':
          return String(position().count);
        case 'structure.function':
          return formatDesignation(
            fn.map((n) => ({ aspect: 'function' as const, code: n.code })),
            style,
          );
        case 'structure.functionDescription':
          return fn.at(-1)?.description ?? '';
        case 'structure.location':
          return formatDesignation(
            loc.map((n) => ({ aspect: 'location' as const, code: n.code })),
            style,
          );
        case 'structure.locationDescription':
          return loc.at(-1)?.description ?? '';
        default:
          break;
      }
      if (source.startsWith('project.property.')) {
        return state.properties.get(source.slice('project.property.'.length))?.value ?? '';
      }
      if (source.startsWith('page.field.')) {
        return page.fieldValues[source.slice('page.field.'.length)] ?? '';
      }
      return '';
    },
  };
}
