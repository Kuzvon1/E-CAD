import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { revisionCommands } from '@ecad/core';
import type {
  Command,
  DocumentState,
  EcadError,
  EcadQualityApi,
  EcadSettingsApi,
} from '@ecad/core/contracts';
import type { BlockedEdit } from '../document/editGuard';
import { Modal } from '../ui/Modal';
import { RevisionStartDialog } from './RevisionStartDialog';
import { useUserName } from './useUserName';
import './quality.css';

export interface RevisionPromptProps {
  readonly blocked: BlockedEdit;
  readonly state: DocumentState;
  readonly api: { readonly quality: EcadQualityApi; readonly settings: EcadSettingsApi };
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  /** Die abgelehnte Änderung ist jetzt ausgeführt. */
  readonly onDone: () => void;
  readonly onClose: () => void;
}

/**
 * Änderungsversuch an einem geprüften oder freigegebenen Stand: „Neue Revision beginnen?“ bzw. „Prüfung
 * zurücknehmen?“. Nach Ja läuft die gewünschte Änderung weiter.
 */
export function RevisionPrompt(props: RevisionPromptProps) {
  const { t } = useTranslation();
  const { blocked, describe } = props;
  const { userName, remember } = useUserName(props.api);
  const [error, setError] = useState<string | null>(null);

  const unlock = (command: Command): string | null => {
    const failure = props.execute(command);
    if (failure !== null) return describe(failure);
    const result = blocked.retry();
    if (!result.ok) return describe(result.error);
    props.onDone();
    return null;
  };

  if (blocked.revision.status === 'checked') {
    return (
      <Modal
        title={t('revision.prompt.checkedTitle')}
        testId="revision-prompt"
        onClose={props.onClose}
        onSubmit={() => {
          setError(unlock(revisionCommands.returnToOpen(blocked.revision.id)));
        }}
        submitLabel={t('revision.prompt.reopen')}
        cancelLabel={t('revision.prompt.no')}
        error={error}
      >
        <p>{t('revision.prompt.checked', { label: blocked.revision.label })}</p>
      </Modal>
    );
  }
  return (
    <RevisionStartDialog
      state={props.state}
      userName={userName}
      testId="revision-prompt"
      question={t('revision.prompt.released', { label: blocked.revision.label })}
      onClose={props.onClose}
      onStart={(input) => {
        const failure = unlock(revisionCommands.openRevision(input));
        if (failure === null) remember(input.createdBy);
        return failure;
      }}
    />
  );
}
