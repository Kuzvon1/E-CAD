import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { revisionCommands } from '@ecad/core';
import type {
  Command,
  ConnectivityModel,
  DocumentState,
  EcadError,
  EcadQualityApi,
  EntityId,
  ProjectInfo,
  Revision,
} from '@ecad/core/contracts';
import { definitionTitle } from '@ecad/reports';
import { checkProject, messageText } from '../ruleCheck/ruleCheckView';
import { releasePages, type ReleasePages } from './revisionLogic';
import { RevisionPageTable } from './RevisionPageTable';
import { SignDialog } from './SignDialog';

/** Sicht auf den DocumentAdapter für die Freigabe. */
export interface ReleaseSource {
  readonly state: DocumentState | null;
  readonly revision: number;
  whenIdle(): Promise<void>;
}

export interface ReleaseDialogProps {
  readonly state: DocumentState;
  readonly connectivity: ConnectivityModel | null;
  readonly revision: Revision;
  readonly source: ReleaseSource;
  readonly api: Pick<EcadQualityApi, 'loadState' | 'archiveState'>;
  readonly userName: string;
  readonly projectInfo: ProjectInfo | null;
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onReleased: (by: string) => void;
  readonly onClose: () => void;
}

const ShownFindings = 5;

/**
 * „Freigeben“: offene Fehler der Regelprüfung und die ermittelte Seitenliste ansehen, dann den Stand
 * ablegen und erst danach die Revision freigeben. Schlägt ein Schritt fehl, bleibt die Revision unverändert.
 */
export function ReleaseDialog(props: ReleaseDialogProps) {
  const { state, connectivity, revision, api, source } = props;
  const { t, i18n } = useTranslation();
  const { projectInfo } = props;
  const [prepared, setPrepared] = useState<{
    readonly state: DocumentState;
    readonly result: ReleasePages;
  } | null>(null);
  const [notes, setNotes] = useState<ReadonlyMap<EntityId, string>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    // Erst zeichnen, dann rechnen.
    const timer = setTimeout(() => {
      void releasePages(api, state, revision, projectInfo).then((result) => {
        if (active) setPrepared({ state, result });
      });
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, state, revision, projectInfo]);

  const errors = useMemo(
    () =>
      connectivity === null
        ? []
        : checkProject(state, connectivity).report.messages.filter((m) => m.severity === 'error'),
    [state, connectivity],
  );
  const ready = prepared?.state === state ? prepared.result : null;
  const pages = (ready?.pages ?? []).map((p) => ({ ...p, note: notes.get(p.pageId) ?? p.note }));

  /** Angelegte Berichte: Sie stehen nie in der Seitenliste (ADR 0060). */
  const reportNames = [
    ...new Set(
      [...state.reportDefinitions.values()]
        .sort((a, b) => a.sortIndex - b.sortIndex)
        .map((d) => definitionTitle(d, i18n.language === 'en' ? 'en' : 'de')),
    ),
  ];

  const release = async (by: string, on: string): Promise<void> => {
    if (ready === null) return;
    setBusy(true);
    setError(null);
    const fail = (text: string): void => {
      setError(text);
      setBusy(false);
    };
    const changed = (): boolean => source.state !== state;
    await source.whenIdle();
    if (changed()) {
      fail(t('revision.release.changed'));
      return;
    }
    const archived = await api.archiveState({ expectedRevision: source.revision });
    if (!archived.ok) {
      fail(props.describe(archived.error));
      return;
    }
    // Seitenliste und Stand müssen zum selben Dokument gehören.
    if (changed()) {
      fail(t('revision.release.changed'));
      return;
    }
    const failure = props.execute(
      revisionCommands.releaseRevision(revision.id, {
        releasedBy: by,
        releasedOn: on,
        pages,
        stateChecksum: archived.value.checksum,
      }),
    );
    if (failure !== null) {
      fail(props.describe(failure));
      return;
    }
    props.onReleased(by);
  };

  return (
    <SignDialog
      title={t('revision.release.title', { label: revision.label })}
      testId="release-dialog"
      confirmLabel={t('revision.release.confirm')}
      userName={props.userName}
      busy={busy || ready === null}
      error={error}
      onConfirm={(by, on) => void release(by, on)}
      onClose={props.onClose}
      wide
    >
      {errors.length === 0 ? (
        <p className="hint" data-testid="release-errors" data-count="0">
          {t('revision.release.noErrors')} {t('quality.normNotice')}
        </p>
      ) : (
        <div data-testid="release-errors" data-count={errors.length}>
          <p className="hint error">{t('revision.release.errors', { total: errors.length })}</p>
          <ul>
            {errors.slice(0, ShownFindings).map((m) => (
              <li key={m.key}>
                {messageText((key, params) => (params === undefined ? t(key) : t(key, params)), m)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {ready === null ? (
        <p role="status">{t('revision.computing')}</p>
      ) : (
        <>
          {ready.notice === null ? null : (
            <p className="hint error">{t(`revision.release.${ready.notice}`)}</p>
          )}
          <p>{t('revision.release.pages', { total: pages.length })}</p>
          <RevisionPageTable
            pages={pages}
            onNote={(pageId, note) => {
              setNotes(new Map(notes).set(pageId, note));
            }}
          />
        </>
      )}
      <p className="hint" data-testid="release-not-listed">
        {t('revision.release.notListed')}
        {reportNames.length === 0
          ? null
          : ` ${t('revision.release.reports', {
              list: reportNames.join(', '),
              interpolation: { escapeValue: false },
            })}`}
      </p>
      <p className="hint">{t('revision.release.lockHint')}</p>
    </SignDialog>
  );
}
