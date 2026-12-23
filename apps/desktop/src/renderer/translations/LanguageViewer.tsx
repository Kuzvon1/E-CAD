import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DocumentState, LanguageCode, ProjectInfo, ReportPageSet } from '@ecad/core/contracts';
import { collectProjectSheets } from '../exchange/exportSheets';
import { ReportPreviewCanvas } from '../reports/ReportPreviewCanvas';
import { Modal } from '../ui/Modal';
import { languageLabel } from './languages';
import type { OutputDocument } from './outputDocument';
import '../reports/reports.css';
import './translations.css';

export interface LanguageViewerProps {
  /** Bearbeiteter Stand (für Sprachen und Layer). */
  readonly state: DocumentState;
  readonly projectInfo: ProjectInfo | null;
  readonly initialLanguage: LanguageCode;
  /** Sprachsicht und ihre Berichtsseiten. */
  readonly build: (language: LanguageCode) => {
    readonly output: OutputDocument;
    readonly set: ReportPageSet | null;
  };
  readonly onLog: (message: string, context?: Record<string, unknown>) => void;
  readonly onClose: () => void;
}

/**
 * Ansicht des Projekts in einer Fremdsprache, nur zum Lesen: Sie zeigt dieselben Blätter wie der Export. Von
 * hier aus lässt sich nichts ändern, so kann keine Übersetzung als Originaltext gespeichert werden.
 */
export function LanguageViewer(props: LanguageViewerProps) {
  const { t, i18n } = useTranslation();
  const { state, build } = props;
  const [language, setLanguage] = useState(props.initialLanguage);
  const [index, setIndex] = useState(0);
  const [fitSignal, setFitSignal] = useState(1);

  const view = useMemo(() => {
    const { output, set } = build(language);
    const { sheets } = collectProjectSheets(
      {
        state: output.state,
        projectInfo: output.projectInfo,
        language: output.language,
        textLanguage: output.textLanguage,
        translate: (key) => i18n.getFixedT(output.language)(key),
      },
      set,
    );
    return { sheets };
  }, [build, language, i18n]);

  const count = view.sheets.length;
  const current = Math.min(index, Math.max(0, count - 1));
  const sheet = view.sheets[current];
  const page = useMemo(() => sheet?.build() ?? null, [sheet]);
  const layers = useMemo(() => [...state.layers.values()], [state]);
  const go = (next: number): void => {
    setIndex(next);
    setFitSignal((n) => n + 1);
  };
  return (
    <Modal
      title={t('translations.view.title', {
        language: languageLabel(language, i18n.language),
      })}
      testId="language-viewer"
      onClose={props.onClose}
      cancelLabel={t('translations.view.back')}
    >
      <p className="translation-readonly" data-testid="language-viewer-hint">
        {t('translations.view.readOnly')}
      </p>
      <div className="translation-toolbar">
        <select
          data-testid="language-viewer-language"
          aria-label={t('translations.output.label')}
          value={language}
          onChange={(event) => {
            setLanguage(event.target.value);
            setFitSignal((n) => n + 1);
          }}
        >
          {state.settings.languages.targets.map((l) => (
            <option key={l} value={l}>
              {languageLabel(l, i18n.language)}
            </option>
          ))}
        </select>
        <button
          type="button"
          data-testid="language-viewer-prev"
          aria-label={t('reports.previousPage')}
          disabled={current <= 0}
          onClick={() => {
            go(current - 1);
          }}
        >
          ◀
        </button>
        <select
          data-testid="language-viewer-page"
          aria-label={t('translations.view.page')}
          value={current}
          onChange={(event) => {
            go(Number(event.target.value));
          }}
        >
          {view.sheets.map((s, i) => (
            <option key={i} value={i}>
              {s.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          data-testid="language-viewer-next"
          aria-label={t('reports.nextPage')}
          disabled={current >= count - 1}
          onClick={() => {
            go(current + 1);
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
      </div>
      {count === 0 ? <p className="hint">{t('translations.view.empty')}</p> : null}
      <div className="translation-view-canvas">
        <ReportPreviewCanvas
          page={page}
          layers={layers}
          fitSignal={fitSignal}
          onLog={props.onLog}
        />
      </div>
    </Modal>
  );
}
