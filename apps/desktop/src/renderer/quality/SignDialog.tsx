import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { RevisionLimits } from '@ecad/core/contracts';
import { today } from '../ruleCheck/RuleCheckArea';
import { Field, Modal } from '../ui/Modal';

export interface SignDialogProps {
  readonly title: string;
  readonly testId: string;
  readonly confirmLabel: string;
  readonly userName: string;
  readonly busy?: boolean | undefined;
  readonly error?: string | null | undefined;
  readonly onConfirm: (by: string, on: string) => void;
  readonly onClose: () => void;
  readonly wide?: boolean | undefined;
  readonly children?: ReactNode;
}

/** Name und Datum zu „geprüft“ bzw. „freigegeben“. */
export function SignDialog(props: SignDialogProps) {
  const { t } = useTranslation();
  const [author, setAuthor] = useState<string | null>(null);
  const [date, setDate] = useState(() => today());
  const name = author ?? props.userName;
  return (
    <Modal
      title={props.title}
      testId={props.testId}
      onClose={props.onClose}
      onSubmit={() => {
        if (props.busy !== true && date !== '') props.onConfirm(name.trim(), date);
      }}
      submitLabel={props.confirmLabel}
      submitDisabled={props.busy === true || date === ''}
      error={props.error ?? null}
      wide={props.wide === true}
    >
      {props.children}
      <div className="grid2">
        <Field label={t('revision.name')}>
          <input
            data-testid="sign-name"
            value={name}
            maxLength={RevisionLimits.nameMaxLength}
            autoFocus
            onChange={(e) => {
              setAuthor(e.target.value);
            }}
          />
        </Field>
        <Field label={t('revision.date')}>
          <input
            type="date"
            data-testid="sign-date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
            }}
          />
        </Field>
      </div>
    </Modal>
  );
}
