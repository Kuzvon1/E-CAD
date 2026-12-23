import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { revisionCommands } from '@ecad/core';
import type {
  Command,
  DocumentState,
  EcadError,
  EcadQualityApi,
  ProjectInfo,
  Revision,
} from '@ecad/core/contracts';
import { Modal } from '../ui/Modal';
import { discardBaseline } from './revisionLogic';

export interface DiscardDialogProps {
  readonly revision: Revision;
  readonly state: DocumentState;
  readonly projectInfo: ProjectInfo | null;
  readonly api: Pick<EcadQualityApi, 'loadState'>;
  readonly execute: (command: Command) => EcadError | null;
  readonly describe: (error: EcadError) => string;
  readonly onDiscarded: () => void;
  readonly onClose: () => void;
}

/**
 * „Revision löschen“: Gibt es eine freigegebene Vorgängerin, muss das Projekt noch ihrem Stand entsprechen.
 * Sonst bleibt das Fenster offen und sagt, was zu tun ist.
 */
export function DiscardDialog(props: DiscardDialogProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const discard = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const baseline = await discardBaseline(props.api, props.state, props.projectInfo);
    const failure =
      baseline.tooLarge === true
        ? t('revision.compare.tooLarge')
        : ((): string | null => {
            const refused = props.execute(
              revisionCommands.deleteOpenRevision(props.revision.id, baseline.released),
            );
            return refused === null ? null : props.describe(refused);
          })();
    setBusy(false);
    if (failure === null) props.onDiscarded();
    else setError(failure);
  };

  return (
    <Modal
      title={t('revision.delete.title', { label: props.revision.label })}
      testId="revision-delete-dialog"
      onClose={props.onClose}
      onSubmit={() => {
        if (!busy) void discard();
      }}
      submitLabel={t('revision.delete.confirm')}
      submitDisabled={busy}
      error={error}
    >
      <p>{t('revision.delete.text')}</p>
    </Modal>
  );
}
