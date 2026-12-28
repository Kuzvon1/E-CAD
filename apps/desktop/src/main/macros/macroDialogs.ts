/** Native Dialoge der Makrobibliothek. `dialog.*` wird zur Aufrufzeit angesprochen (E2E ersetzt es, ADR 0004). */
import { dialog, type BrowserWindow } from 'electron';
import { MacroFormat } from '@ecad/core/contracts';
import type { MainI18n } from '../i18n/mainI18n';
import type { MacroConflictChoice, MacroExchangeDialogs } from './macroExchange';

export function createMacroDialogs(
  getWindow: () => BrowserWindow | null,
  i18n: MainI18n,
): MacroExchangeDialogs {
  const t = i18n.t;
  const filters = () => [{ name: t('dialog.macros.filter'), extensions: ['json'] }];
  return {
    async pickMacroImportPaths() {
      const options: Electron.OpenDialogOptions = {
        title: t('dialog.macros.import.title'),
        properties: ['openFile', 'multiSelections'],
        filters: filters(),
      };
      const win = getWindow();
      const result = await (win === null
        ? dialog.showOpenDialog(options)
        : dialog.showOpenDialog(win, options));
      return result.canceled ? null : result.filePaths;
    },

    async confirmMacroConflict({ name, existingName, fileName, offerAll }) {
      const choices: readonly MacroConflictChoice[] = ['skip', 'replace', 'copy'];
      const options: Electron.MessageBoxOptions = {
        type: 'question',
        title: t('dialog.macros.conflict.title'),
        message: t('dialog.macros.conflict.message', { name, existing: existingName }),
        detail: t('dialog.macros.conflict.detail', { fileName }),
        buttons: choices.map((choice) => t(`dialog.macros.conflict.${choice}`)),
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        ...(offerAll ? { checkboxLabel: t('dialog.macros.conflict.all') } : {}),
      };
      const win = getWindow();
      const { response, checkboxChecked } = await (win === null
        ? dialog.showMessageBox(options)
        : dialog.showMessageBox(win, options));
      return { choice: choices[response] ?? 'skip', applyToAll: offerAll && checkboxChecked };
    },

    async pickMacroExportPath(suggestedFileName) {
      const options: Electron.SaveDialogOptions = {
        title: t('dialog.macros.export.title'),
        defaultPath: suggestedFileName,
        filters: [{ name: t('dialog.macros.filter'), extensions: [MacroFormat.fileExtension] }],
      };
      const win = getWindow();
      const result = await (win === null
        ? dialog.showSaveDialog(options)
        : dialog.showSaveDialog(win, options));
      return result.canceled ? null : result.filePath;
    },
  };
}
