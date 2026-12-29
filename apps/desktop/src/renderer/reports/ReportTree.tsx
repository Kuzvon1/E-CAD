import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ReportSections,
  type DocumentState,
  type EntityId,
  type ReportDefinition,
  type ReportPageSet,
} from '@ecad/core/contracts';
import { VirtualTree, type TreeRow } from '../ui/VirtualTree';
import { definitionsOf } from './ReportDefinitionsWindow';

export interface ReportTreeProps {
  readonly state: DocumentState | null;
  /** Berechneter Seitensatz (`null`: keine Berichte oder nicht verfügbar). */
  readonly set: ReportPageSet | null;
  /** Bereich aufgeklappt; zugeklappt werden die Seiten nicht laufend nachgerechnet. */
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onOpenPage: (definitionId: EntityId, index: number) => void;
  readonly onManage: () => void;
}

export function definitionTitle(definition: ReportDefinition, t: (key: string) => string): string {
  return definition.title === '' ? t(`reports.kinds.${definition.reportKind}`) : definition.title;
}

/**
 * Zeilen des Berichtsbaums: je Abschnitt eine Überschrift, je Definition ihr Name und ihre berechneten Seiten.
 * Überschriften und Namen sind keine Ziele.
 */
export function reportTreeRows(
  state: DocumentState,
  set: ReportPageSet | null,
  t: (key: string) => string,
  onOpenPage: (definitionId: EntityId, index: number) => void,
): TreeRow[] {
  const rows: TreeRow[] = [];
  for (const section of ReportSections) {
    const list = definitionsOf(state, section);
    if (list.length === 0) continue;
    rows.push({
      id: `section-${section}`,
      level: 1,
      text: '',
      group: section,
      focusable: false,
      render: () => (
        <div className="tree-row group">{t(`reportDefinitions.section.${section}`)}</div>
      ),
    });
    for (const definition of list) {
      const title = definitionTitle(definition, t);
      rows.push({
        id: definition.id,
        level: 1,
        text: title,
        group: section,
        focusable: false,
        render: () => (
          <div className="tree-row structure" data-testid="report-tree-def">
            {title}
          </div>
        ),
      });
      for (const page of set?.pages.get(definition.id) ?? []) {
        const open = (): void => {
          onOpenPage(definition.id, page.index - 1);
        };
        rows.push({
          id: `${definition.id}#${String(page.index)}`,
          level: 2,
          text: page.designation,
          group: section,
          onActivate: open,
          render: (item) => (
            <button
              {...item}
              type="button"
              className="tree-row page"
              data-testid="report-tree-page"
              data-designation={page.designation}
              data-definition-id={definition.id}
              onDoubleClick={open}
              onClick={open}
            >
              <span className="designation">{page.designation}</span>
              {page.title === '' ? null : <span className="page-title"> {page.title}</span>}
            </button>
          ),
        });
      }
    }
  }
  return rows;
}

/**
 * Seitenbaum-Bereich „Berichte“: Definitionen (vorn/hinten) mit ihren berechneten Seiten. Bei vielen Seiten
 * sind nur die sichtbaren Zeilen eingehängt (ADR 0076).
 */
export function ReportTree({
  state,
  set,
  expanded,
  onToggle,
  onOpenPage,
  onManage,
}: ReportTreeProps) {
  const { t } = useTranslation();
  const rows = useMemo(
    () => (state === null || !expanded ? [] : reportTreeRows(state, set, t, onOpenPage)),
    [state, set, expanded, t, onOpenPage],
  );
  if (state === null) return null;
  return (
    <div className="report-tree" data-testid="report-tree">
      <div className="report-tree-header">
        <h3>
          <button
            type="button"
            className="report-tree-toggle"
            data-testid="report-tree-toggle"
            aria-expanded={expanded}
            onClick={onToggle}
          >
            <span aria-hidden="true">{expanded ? '▾' : '▸'}</span> {t('reportPages.treeTitle')}
          </button>
        </h3>
        <button type="button" data-testid="report-tree-manage" onClick={onManage}>
          {t('reportPages.manage')}
        </button>
      </div>
      {!expanded ? null : (
        <div className="report-tree-body" data-testid="report-tree-body">
          <VirtualTree
            rows={rows}
            label={t('reportPages.treeTitle')}
            className="tree report-list"
            groupProps={(section) => ({ 'data-testid': `report-tree-${section}` })}
            empty={
              state.reportDefinitions.size === 0 ? (
                <p className="hint">{t('reportPages.treeEmpty')}</p>
              ) : null
            }
          />
        </div>
      )}
    </div>
  );
}
