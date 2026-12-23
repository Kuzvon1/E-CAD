import { useTranslation } from 'react-i18next';
import { RevisionLimits, type EntityId, type RevisionPage } from '@ecad/core/contracts';
import { CommitInput } from '../terminals/CommitInput';

export interface RevisionPageTableProps {
  readonly pages: readonly RevisionPage[];
  /** Ohne Angabe nur lesen. */
  readonly onNote?: ((pageId: EntityId, note: string) => void) | undefined;
}

/** Seitenliste einer Revision mit Änderungstext je Seite. */
export function RevisionPageTable({ pages, onNote }: RevisionPageTableProps) {
  const { t } = useTranslation();
  return (
    <div className="quality-scroll">
      <table className="quality-table" data-testid="revision-pages">
        <thead>
          <tr>
            <th>{t('revision.page')}</th>
            <th>{t('revision.pageTitle')}</th>
            <th>{t('revision.change')}</th>
            <th>{t('revision.note')}</th>
          </tr>
        </thead>
        <tbody>
          {pages.map((page) => (
            <tr key={page.pageId} data-testid="revision-page" data-change={page.change}>
              <td>{page.designation}</td>
              <td>{page.title}</td>
              <td>{t(`revision.pageChange.${page.change}`)}</td>
              <td>
                {onNote === undefined ? (
                  page.note
                ) : (
                  <CommitInput
                    testId="revision-note"
                    label={`${t('revision.note')} ${page.designation}`}
                    value={page.note}
                    maxLength={RevisionLimits.noteMaxLength}
                    onCommit={(note) => {
                      onNote(page.pageId, note);
                    }}
                  />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
