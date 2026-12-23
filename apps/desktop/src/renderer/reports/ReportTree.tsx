import { useTranslation } from 'react-i18next';
import {
  ReportSections,
  type DocumentState,
  type EntityId,
  type ReportDefinition,
  type ReportPageSet,
} from '@ecad/core/contracts';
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

/** Seitenbaum-Bereich „Berichte“: Definitionen (vorn/hinten) mit ihren berechneten Seiten. */
export function ReportTree({
  state,
  set,
  expanded,
  onToggle,
  onOpenPage,
  onManage,
}: ReportTreeProps) {
  const { t } = useTranslation();
  if (state === null) return null;
  const empty = state.reportDefinitions.size === 0;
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
          {empty ? (
            <p className="hint">{t('reportPages.treeEmpty')}</p>
          ) : (
            ReportSections.map((section) => {
              const list = definitionsOf(state, section);
              if (list.length === 0) return null;
              return (
                <div key={section} data-testid={`report-tree-${section}`}>
                  <div className="tree-row group">{t(`reportDefinitions.section.${section}`)}</div>
                  <ul>
                    {list.map((definition) => {
                      const pages = set?.pages.get(definition.id) ?? [];
                      return (
                        <li key={definition.id} data-testid="report-tree-def">
                          <div className="tree-row structure">{definitionTitle(definition, t)}</div>
                          <ul>
                            {pages.map((page) => (
                              <li key={page.index}>
                                <button
                                  type="button"
                                  className="tree-row page"
                                  data-testid="report-tree-page"
                                  data-designation={page.designation}
                                  data-definition-id={definition.id}
                                  onDoubleClick={() => {
                                    onOpenPage(definition.id, page.index - 1);
                                  }}
                                  onClick={() => {
                                    onOpenPage(definition.id, page.index - 1);
                                  }}
                                >
                                  <span className="designation">{page.designation}</span>
                                  {page.title === '' ? null : (
                                    <span className="page-title"> {page.title}</span>
                                  )}
                                </button>
                              </li>
                            ))}
                          </ul>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
