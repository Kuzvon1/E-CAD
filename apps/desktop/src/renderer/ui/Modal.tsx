import { useEffect, useId, useRef, type ReactNode, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useDialogFocus } from './dialogFocus';
import { useCurrentError } from './staleError';

export interface ModalProps {
  readonly title: string;
  readonly testId: string;
  readonly onClose: () => void;
  /** Wird bei Enter/OK aufgerufen; ohne Angabe gibt es nur „Schließen“. */
  readonly onSubmit?: (() => void) | undefined;
  readonly submitLabel?: string;
  readonly cancelLabel?: string | undefined;
  /** OK-Knopf sperren (z. B. solange eine Bestätigung fehlt). */
  readonly submitDisabled?: boolean;
  readonly error?: string | null;
  readonly children: ReactNode;
  readonly wide?: boolean;
  /** Fenster, das beim Bestätigen nichts am Dokument ändert und Plugins nicht blockiert (M11). */
  readonly pluginPassive?: boolean;
}

/** Einfacher modaler Dialog (Escape schließt, Enter bestätigt, Fokus bleibt darin und geht zurück). */
export function Modal(props: ModalProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const error = useCurrentError(props.error);
  const { onClose } = props;
  const ref = useRef<HTMLFormElement>(null);
  const focus = useDialogFocus(ref);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && focus.isTop()) {
        // Ein Feld mit angefangener Eingabe setzt sich selbst zurück; erst das nächste Esc schließt.
        const target = event.target;
        if (target instanceof Element && target.hasAttribute('data-escape-local')) return;
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose, focus]);
  const submit = (event: SyntheticEvent): void => {
    event.preventDefault();
    props.onSubmit?.();
  };
  return (
    <div className="modal-backdrop">
      <form
        ref={ref}
        tabIndex={-1}
        className={props.wide === true ? 'modal wide' : 'modal'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid={props.testId}
        data-plugin-passive={props.pluginPassive === true ? '' : undefined}
        onSubmit={submit}
      >
        <h2 id={titleId}>{props.title}</h2>
        <div className="modal-body">{props.children}</div>
        {error !== null ? (
          <p className="modal-error" role="alert" data-testid="dialog-error">
            {error}
          </p>
        ) : null}
        <div className="modal-buttons">
          <button type="button" data-testid="dialog-cancel" onClick={props.onClose}>
            {props.cancelLabel ??
              (props.onSubmit === undefined ? t('dialogs.close') : t('dialogs.cancel'))}
          </button>
          {props.onSubmit === undefined ? null : (
            <button
              type="submit"
              className="primary"
              data-testid="dialog-ok"
              disabled={props.submitDisabled === true}
            >
              {props.submitLabel ?? t('dialogs.ok')}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

export interface FieldProps {
  readonly label: string;
  readonly children: ReactNode;
}

export function Field({ label, children }: FieldProps) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
