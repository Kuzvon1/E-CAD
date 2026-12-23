import type { DocumentState } from '../contracts/commands';
import type { Page } from '../contracts/document';
import type { Language } from '../contracts/project';
import type { ProjectInfo } from '../contracts/project';
import type { ProjectPageNumbering } from '../contracts/reportTemplates';
import type { TitleBlockDefinition } from '../contracts/titleBlock';
import { formatDesignation, formatPageDesignation } from '../rules/designation';
import { getPageIndexInfo, structureChain } from './pageOrder';
import { resolveRevisionField } from './revisionFields';

export interface TitleBlockFieldWarning {
  readonly source: string;
  readonly reason: 'unknownSource';
}

export interface TitleBlockFieldContext {
  readonly projectInfo: Pick<ProjectInfo, 'name' | 'description'>;
  readonly state: DocumentState;
  readonly page: Page;
  /** Übersetzt i18n-Schlüssel (z. B. `pageKinds.schematic`); fehlt → Rohwert. */
  readonly translate?: ((key: string) => string) | undefined;
  /** M10: Sprache für Revisionsstatus und -datum; fehlt → Quellsprache des Projekts (de, sonst en). */
  readonly textLanguage?: Language | undefined;
  /** Wird für unbekannte Quellen aufgerufen (Ergebnis bleibt leer). */
  readonly onWarning?: ((warning: TitleBlockFieldWarning) => void) | undefined;
  /**
   * M6 (ADR 0036): Blatt x von y im Projekt einschließlich Berichtsseiten (`ProjectPageOrder`). Fehlt es,
   * gilt wie bisher die Seitenbaum-Reihenfolge ohne Berichte.
   */
  readonly pageNumbering?: ProjectPageNumbering | undefined;
}

/**
 * Löst eine Schriftfeld-Quelle zu Text auf (docs/adr/0012). Reine Funktion; unbekannte Quellen ergeben `''`.
 * - `structure.function` / `structure.location`: Kennzeichenkette MIT Präfix, z. B. `=A1=M2` bzw. `+S1`
 *   (Schreibweise nach `settings.designationStyle`), `…Description`: Beschreibung des untersten Knotens.
 * - `page.designation`: z. B. `=A1+S1/3`; ohne Struktur `/3`.
 * - `page.index`/`page.count`: Blatt x von y; mit `ctx.pageNumbering` (M6, inkl. Berichtsseiten) dessen
 *   Werte, sonst die Seitenbaum-Reihenfolge.
 */
export function resolveTitleBlockField(source: string, ctx: TitleBlockFieldContext): string {
  const { state, page } = ctx;
  const style = state.settings.designationStyle;
  switch (source) {
    case 'project.name':
      return ctx.projectInfo.name;
    case 'project.description':
      return ctx.projectInfo.description;
    case 'page.number':
      return String(page.number);
    case 'page.title':
      return page.title;
    case 'page.kind':
      return ctx.translate === undefined ? page.kind : ctx.translate(`pageKinds.${page.kind}`);
    case 'page.format':
      return page.format;
    case 'page.index':
      return String(ctx.pageNumbering?.index ?? getPageIndexInfo(state, page.id).index);
    case 'page.count':
      return String(ctx.pageNumbering?.count ?? getPageIndexInfo(state, page.id).count);
    case 'page.designation':
      return formatPageDesignation(
        structureChain(state, page.functionNodeId).map((n) => n.code),
        structureChain(state, page.locationNodeId).map((n) => n.code),
        page.number,
        style,
      );
    case 'structure.function':
    case 'structure.location': {
      const fn = source === 'structure.function';
      const chain = structureChain(state, fn ? page.functionNodeId : page.locationNodeId);
      return formatDesignation(
        chain.map((n) => ({ aspect: fn ? 'function' : 'location', code: n.code }) as const),
        style,
      );
    }
    case 'structure.functionDescription':
      return structureChain(state, page.functionNodeId).at(-1)?.description ?? '';
    case 'structure.locationDescription':
      return structureChain(state, page.locationNodeId).at(-1)?.description ?? '';
  }
  if (source.startsWith('project.property.')) {
    return state.properties.get(source.slice('project.property.'.length))?.value ?? '';
  }
  if (source.startsWith('page.field.')) {
    return page.fieldValues[source.slice('page.field.'.length)] ?? '';
  }
  const revision = resolveRevisionField(source, ctx);
  if (revision !== null) return revision;
  ctx.onWarning?.({ source, reason: 'unknownSource' });
  return '';
}

/** Löst alle Felder einer Vorlage auf: Feldschlüssel → Text. */
export function resolveTitleBlockFields(
  definition: TitleBlockDefinition,
  ctx: TitleBlockFieldContext,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of definition.titleBlock.fields) out[f.key] = resolveTitleBlockField(f.source, ctx);
  return out;
}
