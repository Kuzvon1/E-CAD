import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { AppSettings, EcadApi } from '@ecad/core/contracts';
import { useProjectState, useSettingsChanged } from './useProjectState';

export interface AppProps {
  readonly api: EcadApi;
}

/** Phase A: leeres Arbeitsfenster mit Platzhalter und Statuszeile. */
export function App({ api }: AppProps) {
  const { t, i18n } = useTranslation();
  const state = useProjectState(api);

  const onSettings = useCallback(
    (settings: AppSettings) => {
      void i18n.changeLanguage(settings.language);
    },
    [i18n],
  );
  useSettingsChanged(api, onSettings);

  const open = state.status === 'open';
  const projectName = open ? state.info.name : null;
  return (
    <div className="app">
      <main className="workspace" data-testid="workspace">
        <p className="placeholder" data-testid="placeholder">
          {projectName ?? t('project.none')}
        </p>
      </main>
      <footer className="statusbar" data-testid="statusbar">
        <span data-testid="status-project">
          {t('status.project')}: {projectName ?? '–'}
          {open && state.isDirty ? (
            <strong className="dirty" data-testid="status-dirty" title={t('project.unsavedMarker')}>
              {' '}
              *
            </strong>
          ) : null}
        </span>
        {open ? (
          <>
            <span data-testid="status-file">
              {t('status.file')}: {state.fileName ?? t('project.notYetSaved')}
            </span>
            <span data-testid="status-state">
              {state.isDirty ? t('status.modified') : t('status.saved')}
            </span>
            <span>{t('status.schema', { version: state.schemaVersion })}</span>
            {state.lastMigration === null ? null : (
              <span data-testid="status-migration">
                {t('project.migrated', {
                  from: state.lastMigration.fromVersion,
                  to: state.lastMigration.toVersion,
                })}
              </span>
            )}
          </>
        ) : null}
      </footer>
    </div>
  );
}
