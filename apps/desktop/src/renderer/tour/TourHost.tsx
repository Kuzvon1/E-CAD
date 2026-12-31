import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  TutorialTopic,
  type EcadApi,
  type EcadError,
  type EcadHelpApi,
} from '@ecad/core/contracts';
import { useDialogFocus } from '../ui/dialogFocus';
import { useLatest } from '../ui/useLatest';
import { cardPosition, TourSteps, type Box, type TourTab } from './tourSteps';
import './tour.css';

export interface TourHostProps {
  readonly api: Pick<EcadApi, 'project' | 'settings'> & { readonly help?: EcadHelpApi };
  readonly projectOpen: boolean;
  readonly tab: TourTab;
  readonly onTab: (tab: TourTab) => void;
  /** Aus dem Menü „Hilfe“ geöffnet. */
  readonly requested: boolean;
  readonly onClosed: () => void;
  readonly onError: (error: EcadError) => void;
}

/** Führung durch das Programm: beim ersten Start von selbst, später über „Hilfe › Führung durch das Programm“. */
export function TourHost(props: TourHostProps) {
  const { api, requested, onClosed, onError } = props;
  const [first, setFirst] = useState(false);
  useEffect(() => {
    let active = true;
    void api.settings.get().then((result) => {
      if (active && result.ok && !result.value.tourSeen) setFirst(true);
    });
    return () => {
      active = false;
    };
  }, [api]);
  if (!first && !requested) return null;
  return (
    <Tour
      {...props}
      onFinish={() => {
        setFirst(false);
        onClosed();
        void api.settings.setTourSeen().then((result) => {
          if (!result.ok) onError(result.error);
        });
      }}
    />
  );
}

function Tour({
  api,
  projectOpen,
  tab,
  onTab,
  onError,
  onFinish,
}: TourHostProps & { readonly onFinish: () => void }) {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  const textId = useId();
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [initialTab] = useState(tab);
  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const focus = useDialogFocus(card);
  const [layout, setLayout] = useState<{ box: Box | null; left: number; top: number } | null>(null);

  const step = TourSteps[index] ?? TourSteps[0];
  if (step === undefined) throw new Error('tour has no steps');
  const last = index === TourSteps.length - 1;

  const finish = (): void => {
    onTab(initialTab);
    onFinish();
  };
  const go = (to: number): void => {
    const target = TourSteps[to];
    if (target === undefined) return;
    if (target.tab !== undefined) onTab(target.tab);
    setIndex(to);
  };
  const forward = async (): Promise<void> => {
    if (busy) return;
    if (last) {
      finish();
      return;
    }
    // Ohne Projekt wären Seitenbaum, Blatt und Eigenschaften leer.
    if (index === 0 && !projectOpen) {
      setBusy(true);
      const result = await api.project.newProject();
      setBusy(false);
      if (!result.ok && result.error.code !== 'CANCELLED') onError(result.error);
    }
    go(index + 1);
  };

  const keys = useLatest((event: KeyboardEvent): void => {
    if (!focus.isTop() || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'Escape') finish();
    else if (event.key === 'ArrowRight' && !last) void forward();
    else if (event.key === 'ArrowLeft' && index > 0) go(index - 1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      keys.current(event);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [keys]);

  useEffect(() => {
    next.current?.focus({ preventScroll: true });
  }, [index]);

  // Nach jedem Schritt und bei jeder Größenänderung neu ausrichten.
  useLayoutEffect(() => {
    const update = (): void => {
      const element = step.target === null ? null : document.querySelector(step.target);
      const rect = element?.getBoundingClientRect();
      const box =
        rect === undefined || rect.width === 0
          ? null
          : { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
      const own = card.current?.getBoundingClientRect();
      const position = cardPosition(
        box,
        { width: own?.width ?? 0, height: own?.height ?? 0 },
        { width: window.innerWidth, height: window.innerHeight },
        step.menu,
      );
      setLayout({ box, ...position });
    };
    update();
    window.addEventListener('resize', update);
    // Das Ziel selbst kann sich ändern, etwa wenn das neue Projekt erscheint.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    if (card.current !== null) observer?.observe(card.current);
    const element = step.target === null ? null : document.querySelector(step.target);
    if (element !== null) observer?.observe(element);
    return () => {
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, [step, projectOpen, i18n.language]);

  const box = layout?.box ?? null;
  const tip = `tour.steps.${step.id}.tip`;
  return (
    <div className="tour" data-testid="tour">
      {box === null ? (
        <div className="tour-shade" />
      ) : (
        <div className="tour-spot" data-testid="tour-spot" style={box} />
      )}
      <div
        ref={card}
        className="tour-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
        tabIndex={-1}
        data-testid="tour-card"
        data-step={step.id}
        style={layout === null ? { opacity: 0 } : { left: layout.left, top: layout.top }}
      >
        <p className="tour-progress" data-testid="tour-progress">
          {t('tour.progress', { step: index + 1, total: TourSteps.length })}
        </p>
        <div aria-live="polite">
          <h2 id={titleId}>{t(`tour.steps.${step.id}.title`)}</h2>
          <p id={textId}>{t(`tour.steps.${step.id}.text`)}</p>
          {i18n.exists(tip) ? <p className="tour-tip">{t(tip)}</p> : null}
        </div>
        {last && api.help !== undefined ? (
          <button
            type="button"
            className="tour-tutorial"
            data-testid="tour-tutorial"
            onClick={() => {
              void api.help?.openManual({ topic: TutorialTopic });
              finish();
            }}
          >
            {t('tour.openTutorial')}
          </button>
        ) : null}
        <div className="modal-buttons">
          {last ? null : (
            <button type="button" className="tour-skip" data-testid="tour-skip" onClick={finish}>
              {t(index === 0 ? 'tour.skip' : 'tour.end')}
            </button>
          )}
          {index === 0 ? null : (
            <button
              type="button"
              data-testid="tour-back"
              onClick={() => {
                go(index - 1);
              }}
            >
              {t('tour.back')}
            </button>
          )}
          <button
            ref={next}
            type="button"
            className="primary"
            data-testid="tour-next"
            onClick={() => void forward()}
          >
            {t(index === 0 ? 'tour.start' : last ? 'tour.done' : 'tour.next')}
          </button>
        </div>
      </div>
    </div>
  );
}
