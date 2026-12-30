import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProjectState, Revision } from '@ecad/core/contracts';
import type { EditorController } from '../editor/EditorController';

export interface StatusBarProps {
  readonly project: ProjectState;
  readonly controller: EditorController | null;
  readonly message: { readonly text: string; readonly kind: 'error' | 'info' } | null;
  readonly onDismissMessage: () => void;
  /** M10: letzte Revision des Projekts (Index und Status). */
  readonly revision?: Revision | null;
  /** Klick auf „Offene Enden“: Regelprüfung mit Filter `wire.openEnd`. */
  readonly onOpenEnds?: () => void;
}

const noopSubscribe = () => () => undefined;

const formatMm = (value: number, language: string): string => {
  const mm = (value / 100).toFixed(2);
  return language === 'de' ? mm.replace('.', ',') : mm;
};

/**
 * Statusleiste: Projektstatus (M0) und Zeichenflächen-Anzeigen (Koordinaten, Zoom, Objekte). Einziger
 * Abonnent des vollständigen Editorstatus (Zeiger/Zoom ändern sich bei jeder Mausbewegung, Review M3 M6).
 */
export function StatusBar({
  project,
  controller,
  message,
  onDismissMessage,
  onOpenEnds,
  revision,
}: StatusBarProps) {
  const { t, i18n } = useTranslation();
  const status = useSyncExternalStore(
    controller?.subscribeStatus ?? noopSubscribe,
    controller?.getStatus ?? (() => null),
  );
  const open = project.status === 'open';
  const projectName = open ? project.info.name : null;
  return (
    <footer className="statusbar" data-testid="statusbar" data-area="status" tabIndex={-1}>
      <span data-testid="status-project">
        {t('status.project')}: {projectName ?? '–'}
        {open && project.isDirty ? (
          <strong className="dirty" data-testid="status-dirty" title={t('project.unsavedMarker')}>
            {' '}
            *
          </strong>
        ) : null}
      </span>
      {open ? (
        <>
          <span data-testid="status-file">
            {t('status.file')}: {project.fileName ?? t('project.notYetSaved')}
          </span>
          {/* Nie gespeichert und unverändert: „Noch nicht gespeichert“ steht schon davor. */}
          {project.fileName === null && !project.isDirty ? null : (
            <span data-testid="status-state">
              {project.isDirty ? t('status.modified') : t('status.saved')}
            </span>
          )}
          {revision === null || revision === undefined ? null : (
            <span data-testid="status-revision" data-status={revision.status}>
              {t('status.revision', {
                label: revision.label,
                status: t(`revision.status.${revision.status}`),
              })}
            </span>
          )}
          <span>{t('status.schema', { version: project.schemaVersion })}</span>
          {project.lastMigration === null ? null : (
            <span data-testid="status-migration">
              {t('project.migrated', {
                from: project.lastMigration.fromVersion,
                to: project.lastMigration.toVersion,
              })}
            </span>
          )}
          {status === null ? null : (
            <>
              <span data-testid="status-cursor">
                {status.cursor === null
                  ? `${t('status.cursor')}: –`
                  : `X ${formatMm(status.cursor.x, i18n.language)}  Y ${formatMm(
                      status.cursor.y,
                      i18n.language,
                    )} mm`}
              </span>
              <span data-testid="status-grid">
                {status.gridVisible ? t('status.gridOn') : t('status.gridOff')}
              </span>
              <span data-testid="status-snap">
                {status.snapEnabled ? t('status.snapOn') : t('status.snapOff')}
              </span>
              <span data-testid="status-zoom">
                {t('status.zoom', { percent: status.zoomPercent })}
              </span>
              <span data-testid="status-selection">
                {t('status.selection', { count: status.selectionCount })}
              </span>
              <span data-testid="status-objects">
                {t('status.objects', { count: status.objectCount })}
              </span>
              {status.snapKind === null ? null : (
                <span data-testid="status-snap-kind" data-snap-kind={status.snapKind}>
                  {t(`status.snapKind.${status.snapKind}`)}
                </span>
              )}
              {status.openEnds === 0 ? null : (
                <button
                  type="button"
                  data-testid="status-open-ends"
                  className="warning"
                  title={t('status.openEndsHint')}
                  onClick={onOpenEnds}
                >
                  {t('status.openEnds', { count: status.openEnds })}
                </button>
              )}
              {status.netName === null ? null : (
                <span data-testid="status-net">
                  {status.netPotentials.length === 0
                    ? t('status.net', { name: status.netName })
                    : t('status.netWithPotentials', {
                        name: status.netName,
                        potentials: status.netPotentials.join(', '),
                      })}
                </span>
              )}
              {status.cableLine === null ? null : (
                <span data-testid="status-cable-line">
                  {t('status.cableLine', {
                    crossed: status.cableLine.crossed,
                    assignable: status.cableLine.assignable,
                  })}
                </span>
              )}
              {status.notice === null ? null : (
                <span role="status" data-testid="status-notice">
                  {t(status.notice.key, { count: status.notice.count ?? 0 })}
                </span>
              )}
              {status.textHint === null ? null : (
                <span
                  role="status"
                  className="shrinking"
                  data-testid="status-text-move"
                  title={t(status.textHint)}
                >
                  {t(status.textHint)}
                </span>
              )}
              {status.placing || status.pasting || status.placingMacro !== null ? (
                <span data-testid="status-keyboard-place">{t('status.keyboardPlace')}</span>
              ) : null}
              {status.placingFunction === null ? null : (
                <>
                  <span role="status" data-testid="status-function">
                    {t('deviceInsert.next', {
                      name: status.placingFunction.label,
                      count: status.placingFunction.count,
                    })}
                  </span>
                  {status.placingFunction.count > 1 ? (
                    <button
                      type="button"
                      className="warning"
                      data-testid="status-skip-rest"
                      onClick={() => controller?.cancel()}
                    >
                      {t('deviceInsert.skipRest')}
                    </button>
                  ) : null}
                </>
              )}
              {status.placingMacro === null ? null : (
                <span data-testid="status-macro">
                  {t('macros.placing', { name: status.placingMacro })}
                </span>
              )}
              {status.crossReferenceHint === null ? null : (
                <span className="shrinking" data-testid="status-cross-reference">
                  {t('status.crossReferenceHint', { target: status.crossReferenceHint })}
                </span>
              )}
            </>
          )}
        </>
      ) : null}
      <span className="announce" aria-live="polite" data-testid="status-announce">
        {status?.announcement === null || status?.announcement === undefined
          ? ''
          : t('status.selected', {
              kind: t(`status.objectKind.${status.announcement.kind}`),
              name: status.announcement.name,
              index: status.announcement.index,
              count: status.announcement.count,
            })}
      </span>
      {message === null ? null : (
        <button
          type="button"
          className={`message ${message.kind}`}
          role={message.kind === 'error' ? 'alert' : 'status'}
          data-testid="message"
          onClick={onDismissMessage}
        >
          {message.text}
        </button>
      )}
    </footer>
  );
}
