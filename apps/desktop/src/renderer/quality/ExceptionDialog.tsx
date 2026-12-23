import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RuleConfigLimits } from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';

export interface ExceptionDialogProps {
  /** Meldungstext des Befunds, der ausgenommen wird. */
  readonly finding: string;
  /** Vorschlag für „Name“ (App-Einstellung). */
  readonly userName: string;
  readonly onConfirm: (input: {
    readonly reason: string;
    readonly author: string;
  }) => string | null;
  readonly onClose: () => void;
}

/** „Ausnehmen …“: Begründung ist Pflicht, der Name freiwillig (ADR 0058). */
export function ExceptionDialog(props: ExceptionDialogProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  /** `null` = noch nicht geändert: Vorschlag zeigen, auch wenn er erst später eintrifft. */
  const [author, setAuthor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = author ?? props.userName;

  return (
    <Modal
      title={t('quality.except.title')}
      testId="exception-dialog"
      onClose={props.onClose}
      onSubmit={() => {
        if (reason.trim() === '') return;
        setError(props.onConfirm({ reason: reason.trim(), author: name.trim() }));
      }}
      submitLabel={t('quality.except.confirm')}
      submitDisabled={reason.trim() === ''}
      error={error}
      wide
    >
      <p data-testid="exception-finding">{props.finding}</p>
      <Field label={t('quality.except.reason')}>
        <textarea
          data-testid="exception-reason"
          value={reason}
          rows={3}
          maxLength={RuleConfigLimits.reasonMaxLength}
          autoFocus
          onChange={(e) => {
            setReason(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
      </Field>
      <Field label={t('quality.except.author')}>
        <input
          data-testid="exception-author"
          value={name}
          maxLength={RuleConfigLimits.authorMaxLength}
          onChange={(e) => {
            setAuthor(e.target.value);
          }}
        />
      </Field>
      <p className="hint">{t('quality.except.hint')}</p>
    </Modal>
  );
}
