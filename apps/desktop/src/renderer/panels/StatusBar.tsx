import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProjectState, Revision } from '@ecad/core/contracts';
import type { TFunction } from 'i18next';
import type { EditorController, EditorStatus } from '../editor/EditorController';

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

interface ItemProps {
  readonly text: string;
  readonly testId?: string;
  /** Weicht bei Platzmangel zuerst. */
  readonly low?: boolean;
  /** Nur in breiten Fenstern. */
  readonly wideOnly?: boolean;
  /** Wird vorgelesen, sobald der Text erscheint. */
  readonly live?: boolean;
  readonly data?: Readonly<Record<`data-${string}`, string>>;
}

/** Angabe der Leiste: gekürzt, wenn der Platz fehlt, der ganze Text steht im Tooltip. */
function Item({ text, testId, low, wideOnly, live, data }: ItemProps) {
  const classes = [low === true ? 'low' : '', wideOnly === true ? 'wide-only' : ''];
  return (
    <span
      {...data}
      role={live === true ? 'status' : undefined}
      className={classes.filter((c) => c !== '').join(' ') || undefined}
      data-testid={testId}
      title={text}
    >
      {text}
    </span>
  );
}

/** Texte zu dem, was auf der Zeichenfläche gerade geschieht; `null` = nichts anzuzeigen. */
function contextTexts(status: EditorStatus, t: TFunction) {
  const { cableLine, notice, placingFunction } = status;
  return {
    net:
      status.netName === null
        ? null
        : status.netPotentials.length === 0
          ? t('status.net', { name: status.netName })
          : t('status.netWithPotentials', {
              name: status.netName,
              potentials: status.netPotentials.join(', '),
            }),
    cableLine:
      cableLine === null
        ? null
        : t('status.cableLine', { crossed: cableLine.crossed, assignable: cableLine.assignable }),
    notice: notice === null ? null : t(notice.key, { count: notice.count ?? 0 }),
    textMove: status.textHint === null ? null : t(status.textHint),
    macro: status.placingMacro === null ? null : t('macros.placing', { name: status.placingMacro }),
    crossReference:
      status.crossReferenceHint === null
        ? null
        : t('status.crossReferenceHint', { target: status.crossReferenceHint }),
    fn:
      placingFunction === null
        ? null
        : t('deviceInsert.next', { name: placingFunction.label, count: placingFunction.count }),
  };
}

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
  const text = open && status !== null ? contextTexts(status, t) : null;
  return (
    <footer className="statusbar" data-testid="statusbar" data-area="status" tabIndex={-1}>
      <div className="status-static">
        <span
          className="low"
          data-testid="status-project"
          title={`${t('status.project')}: ${projectName ?? '–'}`}
        >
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
            <Item
              low
              testId="status-file"
              text={`${t('status.file')}: ${project.fileName ?? t('project.notYetSaved')}`}
            />
            {/* Nie gespeichert und unverändert: „Noch nicht gespeichert“ steht schon davor. */}
            {project.fileName === null && !project.isDirty ? null : (
              <Item
                testId="status-state"
                text={project.isDirty ? t('status.modified') : t('status.saved')}
              />
            )}
            {revision === null || revision === undefined ? null : (
              <Item
                testId="status-revision"
                data={{ 'data-status': revision.status }}
                text={t('status.revision', {
                  label: revision.label,
                  status: t(`revision.status.${revision.status}`),
                })}
              />
            )}
            <Item low text={t('status.schema', { version: project.schemaVersion })} />
            {project.lastMigration === null ? null : (
              <Item
                low
                testId="status-migration"
                text={t('project.migrated', {
                  from: project.lastMigration.fromVersion,
                  to: project.lastMigration.toVersion,
                })}
              />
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
                <Item
                  testId="status-grid"
                  text={status.gridVisible ? t('status.gridOn') : t('status.gridOff')}
                />
                <Item
                  testId="status-snap"
                  text={status.snapEnabled ? t('status.snapOn') : t('status.snapOff')}
                />
                <Item
                  testId="status-zoom"
                  text={t('status.zoom', { percent: status.zoomPercent })}
                />
                <Item
                  testId="status-selection"
                  text={t('status.selection', { count: status.selectionCount })}
                />
                <Item
                  testId="status-objects"
                  text={t('status.objects', { count: status.objectCount })}
                />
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
              </>
            )}
          </>
        ) : null}
      </div>
      <div className="status-context">
        {status === null || text === null ? null : (
          <>
            {status.snapKind === null ? null : (
              <Item
                low
                testId="status-snap-kind"
                data={{ 'data-snap-kind': status.snapKind }}
                text={t(`status.snapKind.${status.snapKind}`)}
              />
            )}
            {text.net === null ? null : <Item testId="status-net" text={text.net} />}
            {text.cableLine === null ? null : (
              <Item testId="status-cable-line" text={text.cableLine} />
            )}
            {text.notice === null ? null : <Item live testId="status-notice" text={text.notice} />}
            {text.textMove === null ? null : (
              <Item live testId="status-text-move" text={text.textMove} />
            )}
            {status.placing || status.pasting || status.placingMacro !== null ? (
              <Item
                low
                wideOnly={status.placingFunction !== null}
                testId="status-keyboard-place"
                text={t('status.keyboardPlace')}
              />
            ) : null}
            {text.macro === null ? null : <Item testId="status-macro" text={text.macro} />}
            {text.crossReference === null ? null : (
              <Item testId="status-cross-reference" text={text.crossReference} />
            )}
            {text.fn === null ? null : <Item live testId="status-function" text={text.fn} />}
            {(status.placingFunction?.count ?? 0) > 1 ? (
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
        {message === null ? null : (
          <button
            type="button"
            className={`message ${message.kind}`}
            role={message.kind === 'error' ? 'alert' : 'status'}
            data-testid="message"
            title={message.text}
            onClick={onDismissMessage}
          >
            {message.text}
          </button>
        )}
      </div>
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
    </footer>
  );
}
