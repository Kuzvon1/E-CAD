import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  DocumentState,
  EntityId,
  Language,
  Layer,
  ProjectInfo,
  ReportPageLayout,
} from '@ecad/core/contracts';
import { buildReportPageDisplayList, displayListToJson } from '@ecad/render';
import { ReportPreviewCanvas } from './ReportPreviewCanvas';
import { hashText } from './hashText';
import { reportSceneContext, screenPage } from './reportPipeline';
import { useRegionFocus } from '../ui/useRegionFocus';
import { usePageKeyClaim } from '../navigation/pageKeys';
import './reports.css';

export interface ReportPageViewerProps {
  readonly state: DocumentState;
  readonly projectInfo: ProjectInfo | null;
  readonly language: Language;
  readonly translate: (key: string) => string;
  /** Titel der Definition (Fensterkopf). */
  readonly title: string;
  readonly definitionId: EntityId;
  readonly pages: readonly ReportPageLayout[];
  readonly initialIndex: number;
  readonly onLog: (message: string, context?: Record<string, unknown>) => void;
  readonly onClose: () => void;
}

/** Berichtsseiten-Ansicht (nur lesen): blättern, einpassen; Seiten sind berechnet und nicht editierbar. */
export function ReportPageViewer(props: ReportPageViewerProps) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(props.initialIndex);
  const [fitSignal, setFitSignal] = useState(0);
  const count = props.pages.length;
  const current = Math.min(index, Math.max(0, count - 1));
  const layout = props.pages[current] ?? null;
  const layers = useMemo<readonly Layer[]>(() => [...props.state.layers.values()], [props.state]);
  const page = useMemo(
    () =>
      layout === null
        ? null
        : screenPage(
            buildReportPageDisplayList(
              layout,
              reportSceneContext({
                state: props.state,
                projectInfo: props.projectInfo,
                language: props.language,
                translate: props.translate,
              }),
            ),
          ),
    [layout, props.state, props.projectInfo, props.language, props.translate],
  );
  const hash = useMemo(() => (page === null ? '' : hashText(displayListToJson(page))), [page]);
  const closeRef = useRegionFocus(true);
  const goTo = (next: number): void => {
    setIndex(next);
    setFitSignal((n) => n + 1);
  };
  const sectionRef = useRef<HTMLElement>(null);
  usePageKeyClaim(
    sectionRef,
    (direction) => {
      const next = current + direction;
      if (next >= 0 && next < count) goTo(next);
    },
    true,
  );

  return (
    <section
      className="report-window"
      role="region"
      aria-label={t('reportPages.viewTitle')}
      data-testid="report-page-view"
      ref={sectionRef}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          props.onClose();
        }
      }}
    >
      <header className="report-window-header">
        <h2>{props.title}</h2>
        <button
          type="button"
          data-testid="report-page-view-close"
          ref={closeRef}
          onClick={props.onClose}
        >
          {t('reports.close')}
        </button>
      </header>
      <div className="report-window-toolbar">
        <span className="report-window-paging">
          <button
            type="button"
            data-testid="report-page-view-prev"
            aria-label={t('reports.previousPage')}
            disabled={current <= 0}
            onClick={() => {
              goTo(current - 1);
            }}
          >
            ◀
          </button>
          <span data-testid="report-page-view-label">
            {t('reports.page', { index: count === 0 ? 0 : current + 1, count })}
          </span>
          <button
            type="button"
            data-testid="report-page-view-next"
            aria-label={t('reports.nextPage')}
            disabled={current >= count - 1}
            onClick={() => {
              goTo(current + 1);
            }}
          >
            ▶
          </button>
          <button
            type="button"
            onClick={() => {
              setFitSignal((n) => n + 1);
            }}
          >
            {t('reports.zoomToFit')}
          </button>
        </span>
        <span className="hint">{t('reportPages.readOnly')}</span>
      </div>
      <div
        className="report-window-page-title"
        data-testid="report-page-view-title"
        data-page-id={page?.pageId ?? ''}
        data-page-index={current}
        data-page-count={count}
        data-designation={layout?.designation ?? ''}
        data-display-list-hash={hash}
      >
        {layout === null ? t('reportPages.noPages') : `${layout.designation} ${layout.title}`}
      </div>
      <ReportPreviewCanvas page={page} layers={layers} fitSignal={fitSignal} onLog={props.onLog} />
    </section>
  );
}
