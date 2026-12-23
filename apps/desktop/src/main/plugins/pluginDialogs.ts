/** Native Dialoge für Plugins. `dialog.*` wird zur Aufrufzeit angesprochen (E2E ersetzt es, ADR 0004). */
import { dialog, type BrowserWindow } from 'electron';
import { PluginManifestFileName } from '@ecad/core/contracts';
import type { MainI18n } from '../i18n/mainI18n';
import type { PluginStoreDialogs } from './pluginStore';

export interface PluginDialogs extends PluginStoreDialogs {
  pickPluginTypesPath(suggestedFileName: string): Promise<string | null>;
}

export function createPluginDialogs(
  getWindow: () => BrowserWindow | null,
  i18n: MainI18n,
): PluginDialogs {
  const t = i18n.t;
  return {
    async pickPluginManifestPath() {
      const options: Electron.OpenDialogOptions = {
        title: t('dialog.plugins.install.title'),
        properties: ['openFile'],
        filters: [{ name: PluginManifestFileName, extensions: ['json'] }],
      };
      const win = getWindow();
      const result = await (win === null
        ? dialog.showOpenDialog(options)
        : dialog.showOpenDialog(win, options));
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },

    async confirmPluginInstall({ manifest, update }) {
      const rights =
        manifest.permissions.length === 0
          ? [t('dialog.plugins.consent.permissions.none')]
          : manifest.permissions.map((permission) =>
              t(
                `dialog.plugins.consent.permissions.${permission === 'document:read' ? 'read' : 'write'}`,
              ),
            );
      const options: Electron.MessageBoxOptions = {
        type: 'warning',
        title: t('dialog.plugins.consent.title'),
        message: t(`dialog.plugins.consent.${update ? 'update' : 'message'}`, {
          name: manifest.name,
        }),
        detail: [
          t('dialog.plugins.consent.author', {
            author: manifest.author === '' ? t('dialog.plugins.consent.noAuthor') : manifest.author,
          }),
          t('dialog.plugins.consent.version', { version: manifest.version, id: manifest.id }),
          '',
          t('dialog.plugins.consent.rights'),
          ...rights.map((right) => `• ${right}`),
          '',
          t('dialog.plugins.consent.trust'),
        ].join('\n'),
        buttons: [t('dialog.plugins.consent.cancel'), t('dialog.plugins.consent.confirm')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      };
      const win = getWindow();
      const { response } = await (win === null
        ? dialog.showMessageBox(options)
        : dialog.showMessageBox(win, options));
      return response === 1;
    },

    async pickPluginTypesPath(suggestedFileName) {
      const options: Electron.SaveDialogOptions = {
        title: t('dialog.plugins.types.title'),
        defaultPath: suggestedFileName,
        filters: [{ name: t('dialog.plugins.types.filter'), extensions: ['d.ts'] }],
      };
      const win = getWindow();
      const result = await (win === null
        ? dialog.showSaveDialog(options)
        : dialog.showSaveDialog(win, options));
      return result.canceled ? null : result.filePath;
    },
  };
}
