/**
 * Native Dialoge aus M12. Wie in `dialogs.ts` wird `dialog.*` zur Aufrufzeit angesprochen, damit E2E-Tests es
 * ersetzen können. Esc wählt immer die Wahl ohne Folgen.
 */
import { dialog, type BrowserWindow, type MessageBoxOptions } from 'electron';
import type { RendererCrashDialogs } from './crash/rendererCrash';
import type { MainI18n } from './i18n/mainI18n';
import type { RecoveryDialogs } from './recovery/recoveryFlow';

export interface DeliveryDialogs extends RecoveryDialogs, RendererCrashDialogs {
  showMessage(title: string, message: string, detail?: string): Promise<void>;
}

export function createDeliveryDialogs(
  getWindow: () => BrowserWindow | null,
  i18n: MainI18n,
): DeliveryDialogs {
  const t = i18n.t;
  const box = async (options: MessageBoxOptions): Promise<number> => {
    const win = getWindow();
    const result = await (win === null
      ? dialog.showMessageBox(options)
      : dialog.showMessageBox(win, options));
    return result.response;
  };
  const nameOf = (name: string | null) => name ?? t('delivery.recovery.unnamed');
  const showMessage = async (title: string, message: string, detail?: string): Promise<void> => {
    await box({
      type: 'info',
      title,
      message,
      ...(detail === undefined ? {} : { detail }),
      buttons: ['OK'],
      noLink: true,
    });
  };
  return {
    showMessage,
    async confirmRecover(project, position, keepUntil) {
      const response = await box({
        type: 'question',
        title: t('delivery.recovery.title'),
        message: t('delivery.recovery.message', {
          name: nameOf(project.projectName),
          ...position,
        }),
        detail: t('delivery.recovery.detail', {
          file: project.filePath ?? t('delivery.recovery.noFile'),
          time: new Date(project.lastModified).toLocaleString(i18n.language),
          until: new Date(keepUntil).toLocaleDateString(i18n.language),
        }),
        buttons: [
          t('delivery.recovery.recover'),
          t('delivery.recovery.later'),
          t('delivery.recovery.discard'),
        ],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      return response === 0 ? 'recover' : response === 2 ? 'discard' : 'later';
    },
    async confirmDiscard(project) {
      const response = await box({
        type: 'warning',
        title: t('delivery.recovery.discardTitle'),
        message: t('delivery.recovery.discardMessage', { name: nameOf(project.projectName) }),
        buttons: [t('delivery.recovery.discardConfirm'), t('delivery.recovery.cancel')],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      return response === 0;
    },
    async showRecoveryFailed(error, folder) {
      await box({
        type: 'error',
        title: t('delivery.recovery.failedTitle'),
        message: i18n.translateError(error),
        detail: t('delivery.recovery.failedDetail', { folder }),
        buttons: ['OK'],
        noLink: true,
      });
    },
    async confirmReload() {
      const response = await box({
        type: 'error',
        title: t('delivery.crash.title'),
        message: t('delivery.crash.message'),
        detail: t('delivery.crash.detail'),
        buttons: [t('delivery.crash.reload'), t('delivery.crash.quit')],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      return response === 0;
    },
    showRepeatedCrash() {
      return showMessage(
        t('delivery.crash.title'),
        t('delivery.crash.repeated'),
        t('delivery.crash.detail'),
      );
    },
  };
}
