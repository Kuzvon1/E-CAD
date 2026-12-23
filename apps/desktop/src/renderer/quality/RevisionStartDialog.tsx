import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { suggestRevisionLabel } from '@ecad/core';
import { RevisionLimits, type DocumentState, type Revision } from '@ecad/core/contracts';
import { today } from '../ruleCheck/RuleCheckArea';
import { Field, Modal } from '../ui/Modal';

export type RevisionStartInput = Pick<
  Revision,
  'label' | 'description' | 'createdBy' | 'createdOn'
>;

export interface RevisionStartDialogProps {
  readonly state: DocumentState;
  readonly userName: string;
  /** Gesetzt, wenn eine Änderung an der Sperre gescheitert ist: Frage statt Befehl. */
  readonly question?: string | undefined;
  readonly testId: string;
  /** `null` = begonnen, sonst Fehlertext. */
  readonly onStart: (input: RevisionStartInput) => string | null;
  readonly onClose: () => void;
}

/** „Neue Revision beginnen“: Index, Anlass, Name, Datum. */
export function RevisionStartDialog(props: RevisionStartDialogProps) {
  const { t } = useTranslation();
  const [label, setLabel] = useState(() => suggestRevisionLabel(props.state));
  const [description, setDescription] = useState('');
  const [author, setAuthor] = useState<string | null>(null);
  const [date, setDate] = useState(() => today());
  const [error, setError] = useState<string | null>(null);
  const name = author ?? props.userName;
  const asking = props.question !== undefined;

  return (
    <Modal
      title={t(asking ? 'revision.prompt.title' : 'revision.start.title')}
      testId={props.testId}
      onClose={props.onClose}
      onSubmit={() => {
        setError(
          props.onStart({
            label: label.trim(),
            description: description.trim(),
            createdBy: name.trim(),
            createdOn: date,
          }),
        );
      }}
      submitLabel={t(asking ? 'revision.prompt.yes' : 'revision.start.confirm')}
      cancelLabel={asking ? t('revision.prompt.no') : undefined}
      submitDisabled={label.trim() === '' || date === ''}
      error={error}
    >
      {props.question === undefined ? null : <p>{props.question}</p>}
      <Field label={t('revision.label')}>
        <input
          data-testid="revision-label"
          value={label}
          maxLength={8}
          onChange={(e) => {
            setLabel(e.target.value);
          }}
        />
      </Field>
      <Field label={t('revision.description')}>
        <input
          data-testid="revision-description"
          value={description}
          maxLength={RevisionLimits.descriptionMaxLength}
          autoFocus
          onChange={(e) => {
            setDescription(e.target.value);
          }}
        />
      </Field>
      <Field label={t('revision.name')}>
        <input
          data-testid="revision-author"
          value={name}
          maxLength={RevisionLimits.nameMaxLength}
          onChange={(e) => {
            setAuthor(e.target.value);
          }}
        />
      </Field>
      <Field label={t('revision.date')}>
        <input
          type="date"
          data-testid="revision-date"
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
          }}
        />
      </Field>
    </Modal>
  );
}
