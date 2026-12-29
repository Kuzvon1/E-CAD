import { useTranslation } from 'react-i18next';
import type { LinePreset } from '@ecad/core/contracts';
import { ToolKinds, type ToolKind } from '../editor/tools';

export interface ToolbarProps {
  /** M11: Linienarten der Seite; leer auf elektrischen Seiten. */
  readonly linePresets?: readonly LinePreset[];
  readonly linePreset?: string | null;
  readonly onLinePreset?: (key: string) => void;
  /** M11: Seite ist elektrisch (sonst kein Potenzial- und Netzwerkzeug). */
  readonly electrical?: boolean;
  readonly tool: ToolKind;
  readonly gridVisible: boolean;
  readonly snapEnabled: boolean;
  readonly enabled: boolean;
  readonly projectName: string | null;
  readonly onTool: (tool: ToolKind) => void;
  readonly onToggleGrid: () => void;
  readonly onToggleSnap: () => void;
  readonly onZoomFit: () => void;
  /** M13: App-Einstellung „Automatisch verbinden“. */
  readonly autoConnect: boolean;
  readonly onToggleAutoConnect: () => void;
  readonly onTemplates: () => void;
  readonly onProjectProperties: () => void;
}

export function Toolbar(props: ToolbarProps) {
  const { t } = useTranslation();
  return (
    <header className="toolbar" data-testid="toolbar" data-area="toolbar">
      <div className="tools" role="toolbar" aria-label={t('tools.label')}>
        {ToolKinds.map((kind) => (
          <button
            key={kind}
            type="button"
            data-testid={`tool-${kind}`}
            aria-pressed={props.tool === kind}
            className={props.tool === kind ? 'active' : undefined}
            disabled={
              !props.enabled ||
              (props.electrical === false && (kind === 'potentialConnector' || kind === 'net'))
            }
            title={t(`tools.hint.${kind}`)}
            onClick={() => {
              props.onTool(kind);
            }}
          >
            {t(`tools.${kind}`)}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="connect-switch"
        data-testid="toggle-auto-connect"
        aria-pressed={props.autoConnect}
        title={t('view.toggleAutoConnect')}
        aria-label={`${t('menu.view.autoConnect')}: ${t(props.autoConnect ? 'view.stateOn' : 'view.stateOff')}`}
        onClick={props.onToggleAutoConnect}
      >
        <span className="connect-switch-track" aria-hidden="true">
          <span className="connect-switch-knob">{props.autoConnect ? '✓' : '–'}</span>
        </span>
        <span className="connect-switch-text">
          <span>{t('view.autoConnectFirst')}</span>
          <span>
            {t('view.autoConnectSecond')}:{' '}
            <strong data-testid="auto-connect-state">
              {t(props.autoConnect ? 'view.stateOn' : 'view.stateOff')}
            </strong>
          </span>
        </span>
      </button>
      {props.linePresets === undefined || props.linePresets.length === 0 ? null : (
        <label className="line-preset">
          {t('linePresets.label')}
          <select
            data-testid="line-preset"
            value={props.linePreset ?? ''}
            disabled={!props.enabled}
            onChange={(e) => {
              props.onLinePreset?.(e.target.value);
              e.target.blur();
            }}
          >
            {props.linePresets.map((p) => (
              <option key={p.key} value={p.key}>
                {t(`linePresets.${p.key}`)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="tools">
        <button
          type="button"
          data-testid="toggle-grid"
          aria-pressed={props.gridVisible}
          className={props.gridVisible ? 'active' : undefined}
          disabled={!props.enabled}
          title={t('view.toggleGrid')}
          onClick={props.onToggleGrid}
        >
          {t('menu.view.grid')}
        </button>
        <button
          type="button"
          data-testid="toggle-snap"
          aria-pressed={props.snapEnabled}
          className={props.snapEnabled ? 'active' : undefined}
          disabled={!props.enabled}
          title={t('view.toggleSnap')}
          onClick={props.onToggleSnap}
        >
          {t('menu.view.snap')}
        </button>
        <button
          type="button"
          data-testid="zoom-fit"
          disabled={!props.enabled}
          onClick={props.onZoomFit}
        >
          {t('view.zoomFit')}
        </button>
        <button
          type="button"
          data-testid="open-templates"
          disabled={!props.enabled}
          onClick={props.onTemplates}
        >
          {t('view.templates')}
        </button>
        <button
          type="button"
          data-testid="open-project-properties"
          disabled={!props.enabled}
          onClick={props.onProjectProperties}
        >
          {t('menu.file.projectProperties')}
        </button>
      </div>
      <span
        className="project-title"
        data-testid="placeholder"
        title={props.projectName ?? undefined}
      >
        {props.projectName ?? t('project.none')}
      </span>
    </header>
  );
}
