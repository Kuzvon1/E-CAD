import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { latestRevision, revisionCommands, updateSettings } from '@ecad/core';
import {
  RevisionLabelSchemes,
  RevisionLimits,
  type Command,
  type ConnectivityModel,
  type DocumentState,
  type EcadError,
  type EcadQualityApi,
  type EcadSettingsApi,
  type EntityId,
  type ProjectInfo,
  type Revision,
  type RevisionChange,
  type RevisionLabelScheme,
} from '@ecad/core/contracts';
import { CommitInput } from '../terminals/CommitInput';
import type { ComparisonApi } from './comparisonExport';
import { Modal } from '../ui/Modal';
import { ReleaseDialog, type ReleaseSource } from './ReleaseDialog';
import { RevisionCompare } from './RevisionCompare';
import { releasePages } from './revisionLogic';
import { RevisionPageTable } from './RevisionPageTable';
import { RevisionStartDialog } from './RevisionStartDialog';
import { SignDialog } from './SignDialog';
import { useUserName } from './useUserName';
import './quality.css';

export interface RevisionWindowProps {
  readonly state: DocumentState;
  readonly connectivity: ConnectivityModel | null;
  readonly source: ReleaseSource;
  readonly api: { readonly quality: EcadQualityApi; readonly settings: EcadSettingsApi };
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onJump: (change: RevisionChange) => void;
  /** Vergleich als PDF, CSV, XLSX. */
  readonly exporter: ComparisonApi;
  readonly projectInfo: ProjectInfo | null;
  /** „Änderungsliste ins Schriftfeld“; `null` = erledigt, sonst der Fehler. */
  readonly onTitleBlock: (name: string) => EcadError | null;
  readonly onClose: () => void;
}

/** Datum in der Schreibweise der Sprache. */
export function formatDate(date: string, language: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return match === null || language !== 'de' ? date : `${match[3]}.${match[2]}.${match[1]}`;
}

/** Fenster „Revisionen“: Liste, beginnen, prüfen, freigeben, vergleichen. */
export function RevisionWindow(props: RevisionWindowProps) {
  const { state, describe, api } = props;
  const { t, i18n } = useTranslation();
  const { userName, remember } = useUserName(api);
  const [selected, setSelected] = useState<EntityId | null>(null);
  const [dialog, setDialog] = useState<'start' | 'check' | 'release' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [templateDone, setTemplateDone] = useState(false);

  const revisions = state
    .getRevisionIds()
    .flatMap((id) => state.revisions.get(id) ?? [])
    .reverse();
  const last = latestRevision(state);
  const open = last !== null && last.status !== 'released' ? last : null;
  const shown = revisions.find((r) => r.id === selected) ?? revisions[0] ?? null;
  const editable = shown !== null && shown.status !== 'released';
  const settings = state.settings.revisions;

  const run = (command: Command): boolean => {
    const failure = props.execute(command);
    setError(failure === null ? null : describe(failure));
    return failure === null;
  };
  const close = (): void => {
    setDialog(null);
  };

  const determinePages = async (revision: Revision): Promise<void> => {
    setBusy(true);
    setError(null);
    const result = await releasePages(api.quality, state, revision);
    setBusy(false);
    run(revisionCommands.updateRevision(revision.id, { pages: result.pages }));
    if (result.notice !== null) setError(t(`revision.release.${result.notice}`));
  };

  const signed = (by: string, on: string, at: 'createdBy' | 'checkedBy' | 'releasedBy'): string =>
    [by === '' ? t(`revision.${at}Unnamed`) : by, formatDate(on, i18n.language)]
      .filter((v) => v !== '')
      .join(', ');

  return (
    <>
      <Modal
        title={t('revision.window.title')}
        testId="revision-window"
        onClose={props.onClose}
        error={error}
        wide
      >
        {revisions.length === 0 ? (
          <p className="hint" data-testid="revision-none">
            {t('revision.window.none')}
          </p>
        ) : (
          <div className="quality-scroll">
            <table className="quality-table">
              <thead>
                <tr>
                  <th>{t('revision.label')}</th>
                  <th>{t('revision.statusTitle')}</th>
                  <th>{t('revision.description')}</th>
                  <th>{t('revision.createdBy')}</th>
                  <th>{t('revision.checkedBy')}</th>
                  <th>{t('revision.releasedBy')}</th>
                </tr>
              </thead>
              <tbody>
                {revisions.map((r) => (
                  <tr key={r.id} data-testid="revision-row" data-status={r.status}>
                    <td>
                      <button
                        type="button"
                        data-testid="revision-select"
                        aria-pressed={shown?.id === r.id}
                        className="row-button"
                        onClick={() => {
                          setSelected(r.id);
                        }}
                      >
                        {r.label}
                      </button>
                    </td>
                    <td>{t(`revision.status.${r.status}`)}</td>
                    <td>{r.description}</td>
                    <td>{signed(r.createdBy, r.createdOn, 'createdBy')}</td>
                    <td>
                      {r.checkedOn === '' ? '' : signed(r.checkedBy, r.checkedOn, 'checkedBy')}
                    </td>
                    <td>
                      {r.releasedOn === '' ? '' : signed(r.releasedBy, r.releasedOn, 'releasedBy')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="quality-inline">
          {open === null ? (
            <button
              type="button"
              data-testid="revision-new"
              onClick={() => {
                setDialog('start');
              }}
            >
              {t('revision.window.new')}
            </button>
          ) : (
            <>
              {open.status === 'open' ? (
                <button
                  type="button"
                  data-testid="revision-check"
                  onClick={() => {
                    setDialog('check');
                  }}
                >
                  {t('revision.window.check')}
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="revision-reopen"
                  onClick={() => {
                    run(revisionCommands.returnToOpen(open.id));
                  }}
                >
                  {t('revision.window.reopen')}
                </button>
              )}
              <button
                type="button"
                data-testid="revision-release"
                disabled={settings.requireCheck && open.status !== 'checked'}
                onClick={() => {
                  setDialog('release');
                }}
              >
                {t('revision.window.release')}
              </button>
              <button
                type="button"
                data-testid="revision-delete"
                onClick={() => {
                  setDialog('delete');
                }}
              >
                {t('revision.window.delete')}
              </button>
              {settings.requireCheck && open.status !== 'checked' ? (
                <span className="hint">{t('revision.window.checkFirst')}</span>
              ) : null}
            </>
          )}
        </div>

        {shown === null ? null : (
          <div data-testid="revision-detail">
            <h3>{t('revision.named', { label: shown.label })}</h3>
            {editable ? (
              <div className="quality-inline">
                <label className="quality-inline">
                  {t('revision.label')}
                  <CommitInput
                    testId="revision-edit-label"
                    label={t('revision.label')}
                    value={shown.label}
                    maxLength={8}
                    onCommit={(label) => {
                      run(revisionCommands.updateRevision(shown.id, { label: label.trim() }));
                    }}
                  />
                </label>
                <label className="quality-inline quality-grow">
                  {t('revision.description')}
                  <CommitInput
                    testId="revision-edit-description"
                    label={t('revision.description')}
                    value={shown.description}
                    maxLength={RevisionLimits.descriptionMaxLength}
                    onCommit={(description) => {
                      run(revisionCommands.updateRevision(shown.id, { description }));
                    }}
                  />
                </label>
                <button
                  type="button"
                  data-testid="revision-determine"
                  disabled={busy}
                  onClick={() => void determinePages(shown)}
                >
                  {t('revision.window.determine')}
                </button>
              </div>
            ) : null}
            {busy ? <p role="status">{t('revision.computing')}</p> : null}
            {shown.pages.length === 0 ? (
              <p className="hint">{t('revision.window.noPages')}</p>
            ) : (
              <RevisionPageTable
                pages={shown.pages}
                onNote={
                  editable
                    ? (pageId, note) => {
                        run(
                          revisionCommands.updateRevision(shown.id, {
                            pages: shown.pages.map((p) =>
                              p.pageId === pageId ? { ...p, note } : p,
                            ),
                          }),
                        );
                      }
                    : undefined
                }
              />
            )}
          </div>
        )}

        <RevisionCompare
          state={state}
          api={api.quality}
          describe={describe}
          onJump={props.onJump}
          exporter={props.exporter}
          exportContext={
            props.connectivity === null
              ? null
              : {
                  connectivity: props.connectivity,
                  projectInfo: props.projectInfo,
                  translate: (key) => t(key),
                }
          }
        />

        <h3>{t('revision.settings.title')}</h3>
        <div className="quality-inline">
          <label className="quality-inline">
            {t('revision.settings.scheme')}
            <select
              data-testid="revision-scheme"
              value={settings.labelScheme}
              onChange={(e) => {
                run(
                  updateSettings({
                    revisions: {
                      ...settings,
                      labelScheme: e.target.value as RevisionLabelScheme,
                    },
                  }),
                );
              }}
            >
              {RevisionLabelSchemes.map((scheme) => (
                <option key={scheme} value={scheme}>
                  {t(`revision.settings.${scheme}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="quality-inline">
            <input
              type="checkbox"
              data-testid="revision-require-check"
              checked={settings.requireCheck}
              onChange={(e) => {
                run(
                  updateSettings({
                    revisions: { ...settings, requireCheck: e.target.checked },
                  }),
                );
              }}
            />
            {t('revision.settings.requireCheck')}
          </label>
        </div>
        <div className="quality-inline">
          <button
            type="button"
            data-testid="revision-titleblock"
            onClick={() => {
              const failure = props.onTitleBlock(t('revision.template.name'));
              setError(failure === null ? null : describe(failure));
              setTemplateDone(failure === null);
            }}
          >
            {t('revision.template.apply')}
          </button>
          <span className="hint" data-testid="revision-titleblock-hint" role="status">
            {t(templateDone ? 'revision.template.done' : 'revision.template.hint')}
          </span>
        </div>
      </Modal>

      {dialog === 'start' ? (
        <RevisionStartDialog
          state={state}
          userName={userName}
          testId="revision-start"
          onClose={close}
          onStart={(input) => {
            const failure = props.execute(revisionCommands.openRevision(input));
            if (failure !== null) return describe(failure);
            remember(input.createdBy);
            setSelected(null);
            close();
            return null;
          }}
        />
      ) : null}
      {dialog === 'check' && open !== null ? (
        <SignDialog
          title={t('revision.check.title', { label: open.label })}
          testId="check-dialog"
          confirmLabel={t('revision.check.confirm')}
          userName={userName}
          onClose={close}
          onConfirm={(by, on) => {
            if (run(revisionCommands.markChecked(open.id, by, on))) remember(by);
            close();
          }}
        >
          <p className="hint">{t('revision.check.hint')}</p>
        </SignDialog>
      ) : null}
      {dialog === 'release' && open !== null ? (
        <ReleaseDialog
          state={state}
          connectivity={props.connectivity}
          revision={open}
          source={props.source}
          api={api.quality}
          userName={userName}
          execute={props.execute}
          describe={describe}
          onClose={close}
          onReleased={(by) => {
            remember(by);
            setSelected(null);
            close();
          }}
        />
      ) : null}
      {dialog === 'delete' && open !== null ? (
        <Modal
          title={t('revision.delete.title', { label: open.label })}
          testId="revision-delete-dialog"
          onClose={close}
          onSubmit={() => {
            run(revisionCommands.deleteOpenRevision(open.id));
            setSelected(null);
            close();
          }}
          submitLabel={t('revision.delete.confirm')}
        >
          <p>{t('revision.delete.text')}</p>
          {revisions.length > 1 ? (
            <p className="hint error">{t('revision.delete.warning')}</p>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}
