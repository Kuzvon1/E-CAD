/**
 * Symbolbibliotheken verwalten (ADR 0097): lädt die eigenen Bibliotheken nach dem ersten Bild, öffnet die Verwaltung
 * (`manageSymbolLibraries`, auch ohne Projekt), fragt vor dem Ersetzen und meldet nicht geladene Dateien.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { SymbolLibraryFile } from '@ecad/core/contracts';
import { onOutputRequest, type OutputHostProps } from '../output/outputHost';
import { Modal } from '../ui/Modal';
import { LibraryManager } from './LibraryManager';
import { registerImportConfirm, type PickedLibrary } from './libraryImport';
import { getUserLibraries, reloadUserLibraries, subscribeUserLibraries } from './userLibraryStore';
import './libraries.css';

/** Spätestens dann wird geladen, falls das Fenster kein Bild zeichnet (minimiert). */
const LoadFallbackMs = 3_000;

interface Question {
  readonly picked: PickedLibrary;
  readonly answer: (accepted: boolean) => void;
}

export function LibraryHost({ api }: OutputHostProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'de';
  const libraries = api.userLibraries;
  const state = useSyncExternalStore(subscribeUserLibraries, getUserLibraries);
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const pending = useRef<Question | null>(null);

  // Erst nach dem ersten Bild: Das Laden hält die Oberfläche nicht auf.
  useEffect(() => {
    if (libraries === undefined) return;
    let started = false;
    let timer = 0;
    const load = (): void => {
      if (started) return;
      started = true;
      void reloadUserLibraries(libraries);
    };
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(load, 0);
    });
    const fallback = window.setTimeout(load, LoadFallbackMs);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      window.clearTimeout(fallback);
    };
  }, [libraries]);

  useEffect(
    () =>
      onOutputRequest((request) => {
        if (request.type !== 'manageSymbolLibraries' || libraries === undefined) return;
        setOpen(true);
        // Frisch lesen: Dateien können inzwischen von außen geändert worden sein.
        void reloadUserLibraries(libraries);
      }),
    [libraries],
  );

  useEffect(
    () =>
      registerImportConfirm(
        (picked) =>
          new Promise<boolean>((resolve) => {
            pending.current?.answer(false);
            const next = { picked, answer: resolve };
            pending.current = next;
            setQuestion(next);
          }),
      ),
    [],
  );

  const answer = (accepted: boolean): void => {
    pending.current = null;
    setQuestion(null);
    question?.answer(accepted);
  };

  const skipped = state.listing.invalidFiles.length;
  const name = (file: SymbolLibraryFile): string => file.name[language];

  return (
    <>
      {open && libraries !== undefined ? (
        <LibraryManager
          api={libraries}
          symbolApi={api}
          state={state}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
      {question === null ? null : (
        <Modal
          title={t('userLibraries.replaceTitle')}
          testId="library-replace"
          onClose={() => {
            answer(false);
          }}
          {...(question.picked.replaces === 'same'
            ? {}
            : {
                onSubmit: () => {
                  answer(true);
                },
                submitLabel: t('userLibraries.replaceButton'),
              })}
        >
          <p className="library-text">
            <strong>{name(question.picked.file)}</strong>
          </p>
          <p
            className="library-text"
            data-testid="library-replace-text"
            data-kind={question.picked.replaces}
          >
            {t(`userLibraries.replace.${question.picked.replaces}`, {
              version: question.picked.currentVersion ?? '',
            })}
          </p>
          <p className="library-text">
            {t('userLibraries.fileVersion', { version: question.picked.file.version })}
          </p>
          {question.picked.replaces === 'same' ? null : (
            <p className="hint library-text">{t('userLibraries.replaceHint')}</p>
          )}
        </Modal>
      )}
      {!dismissed && !open && (skipped > 0 || state.error !== null) ? (
        <div className="library-notice" role="status" data-testid="library-notice">
          <span>
            {skipped > 0
              ? t('userLibraries.startupNotice', { count: skipped })
              : t('userLibraries.loadFailed')}
          </span>
          <button
            type="button"
            data-testid="library-notice-show"
            onClick={() => {
              setDismissed(true);
              setOpen(true);
            }}
          >
            {t('userLibraries.show')}
          </button>
          <button
            type="button"
            data-testid="library-notice-close"
            aria-label={t('dialogs.close')}
            onClick={() => {
              setDismissed(true);
            }}
          >
            ×
          </button>
        </div>
      ) : null}
    </>
  );
}
