import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../ui/Modal';

export interface ConfirmDialogProps {
  readonly message: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function ConfirmDialog({ message, onConfirm, onCancel }: ConfirmDialogProps) {
  const { t } = useTranslation();
  return (
    <Modal
      title={t('dialogs.confirm')}
      testId="confirm-dialog"
      onClose={onCancel}
      onSubmit={onConfirm}
    >
      <p>{message}</p>
    </Modal>
  );
}

export interface TextPromptProps {
  readonly onSubmit: (text: string) => void;
  readonly onCancel: () => void;
}

/** Eingabe für das Text-Werkzeug. */
export function TextPrompt({ onSubmit, onCancel }: TextPromptProps) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  return (
    <Modal
      title={t('tools.textPrompt')}
      testId="text-prompt"
      onClose={onCancel}
      onSubmit={() => {
        onSubmit(text);
      }}
    >
      <input
        data-testid="text-prompt-input"
        autoFocus
        placeholder={t('tools.textPlaceholder')}
        value={text}
        maxLength={2000}
        onChange={(e) => {
          setText(e.target.value);
        }}
      />
    </Modal>
  );
}
