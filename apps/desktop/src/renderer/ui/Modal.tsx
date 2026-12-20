import { useEffect, useId, type ReactNode, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';

export interface ModalProps {
  readonly title: string;
  readonly testId: string;
  readonly onClose: () => void;
  /** Wird bei Enter/OK aufgerufen; ohne Angabe gibt es nur „Schließen“. */
  readonly onSubmit?: (() => void) | undefined;
  readonly submitLabel?: string;
  readonly error?: string | null;
  readonly children: ReactNode;
  readonly wide?: boolean;
}

/** Einfacher modaler Dialog (Escape schließt, Enter bestätigt). */
export function Modal(props: ModalProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const { onClose } = props;
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);
  const submit = (event: SyntheticEvent): void => {
    event.preventDefault();
    props.onSubmit?.();
  };
  return (
    <div className="modal-backdrop">
      <form
        className={props.wide === true ? 'modal wide' : 'modal'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid={props.testId}
        onSubmit={submit}
      >
        <h2 id={titleId}>{props.title}</h2>
        <div className="modal-body">{props.children}</div>
        {props.error !== undefined && props.error !== null ? (
          <p className="modal-error" role="alert" data-testid="dialog-error">
            {props.error}
          </p>
        ) : null}
        <div className="modal-buttons">
          <button type="button" data-testid="dialog-cancel" onClick={props.onClose}>
            {props.onSubmit === undefined ? t('dialogs.close') : t('dialogs.cancel')}
          </button>
          {props.onSubmit === undefined ? null : (
            <button type="submit" className="primary" data-testid="dialog-ok">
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
