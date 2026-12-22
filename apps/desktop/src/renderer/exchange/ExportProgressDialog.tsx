import { useTranslation } from 'react-i18next';
import { Modal } from '../ui/Modal';
import './exchange.css';

export interface ExportProgressDialogProps {
  readonly done: number;
  readonly total: number;
  readonly cancelling: boolean;
  readonly onCancel: () => void;
}

/** Fortschritt eines laufenden Exports; Esc bricht ab. */
export function ExportProgressDialog(props: ExportProgressDialogProps) {
  const { t } = useTranslation();
  return (
    <Modal
      title={t('exchange.progress.title')}
      testId="export-progress"
      onClose={props.onCancel}
      cancelLabel={t('dialogs.cancel')}
    >
      <progress max={Math.max(1, props.total)} value={props.done} />
      <p data-testid="export-progress-text" aria-live="polite">
        {props.cancelling
          ? t('exchange.progress.cancelling')
          : t('exchange.progress.pages', { done: props.done, total: props.total })}
      </p>
    </Modal>
  );
}
