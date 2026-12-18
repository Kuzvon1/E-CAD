import { useTranslation } from 'react-i18next';
import { ToolKinds, type ToolKind } from '../editor/tools';

export interface ToolbarProps {
  readonly tool: ToolKind;
  readonly gridVisible: boolean;
  readonly snapEnabled: boolean;
  readonly enabled: boolean;
  readonly projectName: string | null;
  readonly onTool: (tool: ToolKind) => void;
  readonly onToggleGrid: () => void;
  readonly onToggleSnap: () => void;
  readonly onZoomFit: () => void;
  readonly onTemplates: () => void;
  readonly onProjectProperties: () => void;
}

export function Toolbar(props: ToolbarProps) {
  const { t } = useTranslation();
  return (
    <header className="toolbar" data-testid="toolbar">
      <div className="tools" role="toolbar" aria-label={t('tools.label')}>
        {ToolKinds.map((kind) => (
          <button
            key={kind}
            type="button"
            data-testid={`tool-${kind}`}
            aria-pressed={props.tool === kind}
            className={props.tool === kind ? 'active' : undefined}
            disabled={!props.enabled}
            title={t(`tools.hint.${kind}`)}
            onClick={() => {
              props.onTool(kind);
            }}
          >
            {t(`tools.${kind}`)}
          </button>
        ))}
      </div>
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
      <span className="project-title" data-testid="placeholder">
        {props.projectName ?? t('project.none')}
      </span>
    </header>
  );
}
