/**
 * Revisionsberichte (M10, ADR 0060): Revisionsliste aus den Entitäten, Vergleich zweier Stände über core
 * `compareStates`. Beide rein; die Tabellen gehen durch dieselben Stufen wie alle Berichte.
 */
import {
  compareStates,
  formatPageDesignation,
  formatRevisionDate,
  RevisionChangedValue,
  revisionDate,
  revisionsNewestFirst,
  structureChain,
} from '@ecad/core';
import type {
  DocumentState,
  EntityId,
  Language,
  ReportFormatOptions,
  ReportBuildContext,
  ReportGroup,
  ReportRow,
  ReportTable,
  RevisionChange,
  RevisionComparison,
  RevisionComparisonReportModel,
  RevisionListModel,
  RevisionListRow,
} from '@ecad/core';
import { reportText } from './catalog';
import { joinList } from './format';
import { revisionFieldLabel } from './revisionFieldLabels';
import { revisionDesignationText, revisionValueText } from './revisionValues';
import { reportColumns } from './table';

export function buildRevisionList(ctx: Pick<ReportBuildContext, 'state'>): RevisionListModel {
  const rows: RevisionListRow[] = [];
  for (const revision of revisionsNewestFirst(ctx.state)) {
    const head = {
      revisionId: revision.id,
      label: revision.label,
      status: revision.status,
      date: revisionDate(revision),
      author: revision.createdBy,
      releasedBy: revision.releasedBy,
    };
    rows.push({ ...head, page: null, text: revision.description });
    for (const page of revision.pages) rows.push({ ...head, page, text: page.note });
  }
  return { kind: 'revisionList', rows };
}

export interface RevisionComparisonInput {
  /** Älterer und neuerer Stand; für eine Fremdsprache beide als Sprachsicht. */
  readonly before: DocumentState;
  readonly after: DocumentState;
  readonly beforeLabel: string;
  readonly afterLabel: string;
  /** Schon berechneter Vergleich derselben Stände. */
  readonly comparison?: RevisionComparison | undefined;
}

function pageDesignation(state: DocumentState, pageId: EntityId): string | null {
  const page = state.pages.get(pageId);
  return page === undefined
    ? null
    : formatPageDesignation(
        structureChain(state, page.functionNodeId).map((n) => n.code),
        structureChain(state, page.locationNodeId).map((n) => n.code),
        page.number,
        state.settings.designationStyle,
      );
}

export function buildRevisionComparison(
  input: RevisionComparisonInput,
): RevisionComparisonReportModel {
  const comparison = input.comparison ?? compareStates(input.before, input.after);
  const pageDesignations: Record<EntityId, string> = {};
  for (const id of comparison.changes.flatMap((c) => c.pageIds)) {
    const text = pageDesignation(input.after, id) ?? pageDesignation(input.before, id);
    if (text !== null) pageDesignations[id] = text;
  }
  return {
    kind: 'revisionComparison',
    beforeLabel: input.beforeLabel,
    afterLabel: input.afterLabel,
    comparison,
    pageDesignations,
    symbolIds: comparison.changes
      .filter(
        (c) =>
          c.subject === 'template' &&
          (input.after.projectSymbols.has(c.subjectId) ||
            input.before.projectSymbols.has(c.subjectId)),
      )
      .map((c) => c.subjectId),
  };
}

const dataRow = (cells: readonly string[]): ReportRow => ({ kind: 'data', cells, values: cells });

/**
 * Fester Hinweis am Ende beider Revisionsberichte: was die Seitenliste nie nennt (ADR 0060). Text in der
 * ersten Spalte nach der Gruppenspalte, wie bei Warnzeilen, aber ohne „Warnung“.
 */
const notListedRow = (language: Language): ReportRow => ({
  kind: 'note',
  cells: Array.from({ length: 9 }, (_, i) =>
    i === 1 ? reportText(language, 'warnings.revisionNotListed') : '',
  ),
});

/** Je Revision eine Gruppe: Kopfzeile mit Anlass, darunter ihre Seiten mit Notiz. */
export function formatRevisionList(model: RevisionListModel, language: Language): ReportGroup[] {
  const groups = new Map<EntityId, { key: string; title: string; rows: ReportRow[] }>();
  for (const r of model.rows) {
    let group = groups.get(r.revisionId);
    if (group === undefined) {
      group = {
        key: r.label,
        title: reportText(language, 'groups.revision', { label: r.label }),
        rows: [],
      };
      groups.set(r.revisionId, group);
    }
    group.rows.push(
      dataRow(
        r.page === null
          ? [
              r.label,
              reportText(language, `values.revisionStatus.${r.status}`),
              formatRevisionDate(r.date, language),
              '',
              '',
              '',
              r.text,
              r.author,
              r.releasedBy,
            ]
          : [
              r.label,
              '',
              '',
              r.page.designation,
              r.page.title,
              reportText(language, `values.pageChange.${r.page.change}`),
              r.text,
              '',
              '',
            ],
      ),
    );
  }
  const out = [...groups.values()];
  out.at(-1)?.rows.push(notListedRow(language));
  return out;
}

function subjectText(
  model: RevisionComparisonReportModel,
  change: RevisionChange,
  language: Language,
): string {
  const kind = model.symbolIds?.includes(change.subjectId) === true ? 'symbol' : change.subject;
  return reportText(language, `values.revisionSubject.${kind}`);
}

function changeRows(
  change: RevisionChange,
  position: number,
  model: RevisionComparisonReportModel,
  { language, decimalSeparator }: ReportFormatOptions,
): ReportRow[] {
  const designation = revisionDesignationText(
    language,
    change.subject,
    change.designation,
    change.subjectId,
  );
  const pages = joinList(change.pageIds.map((id) => model.pageDesignations[id] ?? ''));
  const aspects = joinList(
    change.aspects.map((a) => reportText(language, `values.revisionAspect.${a}`)),
  );
  const row = (field: string, before: string, after: string): ReportRow => {
    const cells = [
      subjectText(model, change, language),
      String(position),
      reportText(language, `values.revisionAction.${change.action}`),
      designation,
      field,
      before,
      after,
      pages,
      aspects,
    ];
    return { kind: 'data', cells, values: [cells[0] ?? '', position, ...cells.slice(2)] };
  };
  return change.fields.length === 0
    ? [row('', '', '')]
    : change.fields.map((f) => {
        const text = (value: string | null): string =>
          revisionValueText(language, f.field, value, decimalSeparator);
        // „geändert“ steht allein unter „Nachher“; ein leeres „Vorher“ ist dann keine Aussage.
        const before = f.after === RevisionChangedValue ? '' : text(f.before);
        return row(revisionFieldLabel(language, f.field), before, text(f.after));
      });
}

/**
 * Änderungen je Bereich, danach die Seitenliste: Sie nennt auch abgeleitete Seiten, die an keiner Änderung
 * stehen und im Papierordner trotzdem getauscht werden müssen.
 */
export function formatRevisionComparison(
  model: RevisionComparisonReportModel,
  options: ReportFormatOptions,
): ReportGroup[] {
  const { language } = options;
  const groups = new Map<string, ReportRow[]>();
  model.comparison.changes.forEach((change, i) => {
    const key = subjectText(model, change, language);
    const rows = groups.get(key) ?? [];
    rows.push(...changeRows(change, i + 1, model, options));
    groups.set(key, rows);
  });
  const pageTitle = reportText(language, 'groups.affectedPages');
  if (model.comparison.pages.length > 0) {
    groups.set(
      pageTitle,
      model.comparison.pages.map((page, i) => {
        const cells = [
          pageTitle,
          String(i + 1),
          reportText(language, `values.pageChange.${page.change}`),
          page.title === '' ? page.designation : `${page.designation} – ${page.title}`,
          '',
          '',
          '',
          '',
          '',
        ];
        return { kind: 'data', cells, values: [pageTitle, i + 1, ...cells.slice(2)] };
      }),
    );
  }
  const out = [...groups].map(([key, rows]) => ({ key, title: key, rows }));
  out.at(-1)?.rows.push(notListedRow(language));
  return out;
}

/** Sichtbarer Hinweis, wenn der Vergleich ohne Stände angefordert wird (Seitensatz-Pfad). */
export function revisionComparisonWithoutStates(language: Language): ReportTable {
  const columns = reportColumns('revisionComparison', language);
  const cells = columns.map(() => '');
  cells[1] = reportText(language, 'warnings.revisionComparisonNeedsStands');
  return {
    kind: 'revisionComparison',
    language,
    title: reportText(language, 'titles.revisionComparison'),
    columns,
    groups: [{ key: '', title: '', rows: [{ kind: 'warning', cells }] }],
  };
}
