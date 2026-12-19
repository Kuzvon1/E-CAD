import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PasteDesignationMode } from '@ecad/core/contracts';
import { Field, Modal } from '../ui/Modal';

export interface DesignationDialogProps {
  readonly initial: string;
  readonly error?: string | null;
  readonly onSubmit: (text: string) => void;
  readonly onCancel: () => void;
}

/** Kennzeichen eines Betriebsmittels eingeben (`-K1`, `=A1+S1-K1`). */
export function DesignationDialog({ initial, error, onSubmit, onCancel }: DesignationDialogProps) {
  const { t } = useTranslation();
  const [text, setText] = useState(initial);
  return (
    <Modal
      title={t('devices.designationTitle')}
      testId="designation-dialog"
      error={error ?? null}
      onClose={onCancel}
      onSubmit={() => {
        onSubmit(text);
      }}
    >
      <Field label={t('devices.designationLabel')}>
        <input
          autoFocus
          data-testid="designation-input"
          value={text}
          maxLength={200}
          placeholder="-K1"
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
      </Field>
      <p className="hint">{t('devices.designationHint')}</p>
    </Modal>
  );
}

export interface AskDialogProps {
  readonly title: string;
  readonly message: string;
  readonly testId: string;
  readonly yesLabel: string;
  readonly onYes: () => void;
  readonly onNo: () => void;
}

/** Rückfrage „zuordnen?“ / „anlegen?“. */
export function AskDialog(props: AskDialogProps) {
  return (
    <Modal
      title={props.title}
      testId={props.testId}
      submitLabel={props.yesLabel}
      onClose={props.onNo}
      onSubmit={props.onYes}
    >
      <p>{props.message}</p>
    </Modal>
  );
}

export interface PasteDialogProps {
  readonly defaultMode: PasteDesignationMode;
  readonly onChoose: (mode: PasteDesignationMode) => void;
  readonly onCancel: () => void;
}

/** Einfügen: Kennzeichen beibehalten oder neu vergeben. */
export function PasteDialog({ defaultMode, onChoose, onCancel }: PasteDialogProps) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<PasteDesignationMode>(defaultMode);
  return (
    <Modal
      title={t('devices.pasteTitle')}
      testId="paste-dialog"
      onClose={onCancel}
      onSubmit={() => {
        onChoose(mode);
      }}
    >
      <p>{t('devices.pasteMessage')}</p>
      {(['renumber', 'keep'] as const).map((value) => (
        <label key={value} className="radio-row">
          <input
            type="radio"
            name="paste-mode"
            data-testid={`paste-mode-${value}`}
            checked={mode === value}
            onChange={() => {
              setMode(value);
            }}
          />
          {t(`devices.pasteMode.${value}`)}
        </label>
      ))}
    </Modal>
  );
}
