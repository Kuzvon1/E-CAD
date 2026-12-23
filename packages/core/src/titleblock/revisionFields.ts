/**
 * Schriftfeldquellen der Revisionen (M10, ADR 0060): `revision.*`, `page.revision.*`,
 * `project.revision.<Zeile>.<Spalte>` und `page.revision.<Zeile>.<Spalte>`. Zeile 1 = neueste Revision.
 */
import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import type { Language } from '../contracts/project';
import {
  TitleBlockRevisionColumns,
  TitleBlockRevisionLimits,
  type Revision,
  type RevisionStatus,
  type TitleBlockRevisionColumn,
} from '../contracts/revision';
import type { TitleBlockFieldContext } from './resolveField';

const StatusTexts: Readonly<Record<Language, Readonly<Record<RevisionStatus, string>>>> = {
  de: { open: 'in Arbeit', checked: 'geprüft', released: 'freigegeben' },
  en: { open: 'in progress', checked: 'checked', released: 'released' },
};

/** Datum des erreichten Stands: freigegeben, geprüft bzw. angelegt (`JJJJ-MM-TT`, '' = keins). */
export function revisionDate(revision: Revision): string {
  if (revision.status === 'released') return revision.releasedOn;
  return revision.status === 'checked' ? revision.checkedOn : revision.createdOn;
}

/** `JJJJ-MM-TT` als `TT.MM.JJJJ` (de) bzw. unverändert (en). */
export function formatRevisionDate(date: string, language: Language): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m === null || language !== 'de' ? date : `${m[3] ?? ''}.${m[2] ?? ''}.${m[1] ?? ''}`;
}

/** Revisionen, neueste zuerst. */
export function revisionsNewestFirst(state: DocumentState): Revision[] {
  return state
    .getRevisionIds()
    .flatMap((id) => state.revisions.get(id) ?? [])
    .reverse();
}

export interface RevisionLineSource {
  readonly scope: 'project' | 'page';
  /** 1 … `TitleBlockRevisionLimits.maxLines`. */
  readonly line: number;
  readonly column: TitleBlockRevisionColumn;
}

/** Zerlegt `project.revision.<Zeile>.<Spalte>` bzw. `page.revision.…`; sonst `null`. */
export function parseRevisionLineSource(source: string): RevisionLineSource | null {
  const m = /^(project|page)\.revision\.([1-9]\d?)\.([A-Za-z]+)$/.exec(source);
  if (m === null) return null;
  const line = Number(m[2]);
  const column = TitleBlockRevisionColumns.find((c) => c === m[3]);
  if (line > TitleBlockRevisionLimits.maxLines || column === undefined) return null;
  return { scope: m[1] === 'page' ? 'page' : 'project', line, column };
}

function languageOf(ctx: TitleBlockFieldContext): Language {
  return ctx.textLanguage ?? (ctx.state.settings.languages.source.startsWith('de') ? 'de' : 'en');
}

function statusText(status: RevisionStatus, ctx: TitleBlockFieldContext): string {
  const key = `revision.status.${status}`;
  const translated = ctx.translate?.(key) ?? '';
  return translated === '' || translated === key
    ? StatusTexts[languageOf(ctx)][status]
    : translated;
}

const mentions = (revision: Revision, pageId: EntityId): boolean =>
  revision.pages.some((p) => p.pageId === pageId);

function cell(
  revision: Revision,
  column: TitleBlockRevisionColumn,
  pageId: EntityId | null,
  ctx: TitleBlockFieldContext,
): string {
  switch (column) {
    case 'label':
      return revision.label;
    case 'date':
      return formatRevisionDate(revisionDate(revision), languageOf(ctx));
    case 'description': {
      const note = revision.pages.find((p) => p.pageId === pageId)?.note ?? '';
      return note === '' ? revision.description : note;
    }
    case 'author':
      return revision.createdBy;
    case 'checkedBy':
      return revision.checkedBy;
    case 'releasedBy':
      return revision.releasedBy;
  }
}

/** Text einer Revisionsquelle; `null`, wenn `source` keine ist. */
export function resolveRevisionField(source: string, ctx: TitleBlockFieldContext): string | null {
  const line = parseRevisionLineSource(source);
  if (line !== null) {
    const pageId = line.scope === 'page' ? ctx.page.id : null;
    const all = revisionsNewestFirst(ctx.state);
    const listed = pageId === null ? all : all.filter((r) => mentions(r, pageId));
    const revision = listed[line.line - 1];
    return revision === undefined ? '' : cell(revision, line.column, pageId, ctx);
  }
  switch (source) {
    case 'revision.label':
      return revisionsNewestFirst(ctx.state)[0]?.label ?? '';
    case 'revision.status': {
      const latest = revisionsNewestFirst(ctx.state)[0];
      return latest === undefined ? '' : statusText(latest.status, ctx);
    }
    case 'revision.date': {
      const latest = revisionsNewestFirst(ctx.state)[0];
      return latest === undefined ? '' : cell(latest, 'date', null, ctx);
    }
    case 'page.revision.label':
      return revisionsNewestFirst(ctx.state).find((r) => mentions(r, ctx.page.id))?.label ?? '';
    default:
      return null;
  }
}
