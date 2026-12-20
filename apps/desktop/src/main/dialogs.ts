import { dialog, type BrowserWindow, type MessageBoxOptions } from 'electron';
import type { EcadError } from '@ecad/core/contracts';
import type { MainI18n } from './i18n/mainI18n';
import type { NetlistFileDialogs } from './netlistFiles';
import type { Dialogs, UnsavedChoice } from './project/ProjectController';
import type { ReportFileDialogs } from './reports/reportFiles';
import type { SymbolLibraryFileDialogs } from './symbolLibraryFiles';
import type { TitleBlockFileDialogs } from './titleBlockFiles';

/**
 * Native Dialoge. `dialog.*` wird bewusst zur Aufrufzeit über das Objekt angesprochen,
 * damit E2E-Tests es in Main per `electronApp.evaluate` ersetzen können (ADR 0004).
 */
export function createElectronDialogs(
  getWindow: () => BrowserWindow | null,
  i18n: MainI18n,
): Dialogs &
  TitleBlockFileDialogs &
  SymbolLibraryFileDialogs &
  NetlistFileDialogs &
  ReportFileDialogs {
  const t = i18n.t;
  const openDialog = async (options: Electron.OpenDialogOptions): Promise<string | null> => {
    const win = getWindow();
    const result =
      win === null
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(win, options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  };
  const saveDialog = async (options: Electron.SaveDialogOptions): Promise<string | null> => {
    const win = getWindow();
    const result =
      win === null
        ? await dialog.showSaveDialog(options)
        : await dialog.showSaveDialog(win, options);
    return result.canceled ? null : result.filePath;
  };
  const box = (options: MessageBoxOptions) => {
    const win = getWindow();
    return win === null ? dialog.showMessageBox(options) : dialog.showMessageBox(win, options);
  };
  return {
    async confirmUnsaved(projectName): Promise<UnsavedChoice> {
      const { response } = await box({
        type: 'warning',
        title: t('dialog.unsaved.title'),
        message: t('dialog.unsaved.message', { name: projectName }),
        detail: t('dialog.unsaved.detail'),
        buttons: [
          t('dialog.unsaved.save'),
          t('dialog.unsaved.discard'),
          t('dialog.unsaved.cancel'),
        ],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      });
      return response === 0 ? 'save' : response === 1 ? 'discard' : 'cancel';
    },
    async confirmOverwriteExternal(fileName) {
      const { response } = await box({
        type: 'warning',
        title: t('dialog.overwrite.title'),
        message: t('dialog.overwrite.message', { name: fileName }),
        detail: t('dialog.overwrite.detail'),
        buttons: [t('dialog.overwrite.overwrite'), t('dialog.overwrite.cancel')],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      return response === 0;
    },
    async pickOpenPath() {
      const options = {
        title: t('dialog.open.title'),
        properties: ['openFile' as const],
        filters: [{ name: t('dialog.filter.ecad'), extensions: ['ecad'] }],
      };
      const win = getWindow();
      const result =
        win === null
          ? await dialog.showOpenDialog(options)
          : await dialog.showOpenDialog(win, options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    async pickSavePath(suggestedFileName) {
      const options = {
        title: t('dialog.saveAs.title'),
        defaultPath: suggestedFileName,
        filters: [{ name: t('dialog.filter.ecad'), extensions: ['ecad'] }],
      };
      const win = getWindow();
      const result =
        win === null
          ? await dialog.showSaveDialog(options)
          : await dialog.showSaveDialog(win, options);
      return result.canceled ? null : result.filePath;
    },
    pickTemplatePath() {
      return openDialog({
        title: t('dialog.template.title'),
        properties: ['openFile'],
        filters: [{ name: t('dialog.filter.ecad'), extensions: ['ecad'] }],
      });
    },
    pickTitleBlockImportPath() {
      return openDialog({
        title: t('dialog.titleBlockImport.title'),
        properties: ['openFile'],
        filters: [{ name: t('dialog.filter.titleBlock'), extensions: ['json'] }],
      });
    },
    pickTitleBlockExportPath(suggestedFileName) {
      return saveDialog({
        title: t('dialog.titleBlockExport.title'),
        defaultPath: suggestedFileName,
        filters: [{ name: t('dialog.filter.titleBlock'), extensions: ['json'] }],
      });
    },
    pickSymbolLibraryImportPath() {
      return openDialog({
        title: t('dialog.symbolLibraryImport.title'),
        properties: ['openFile'],
        filters: [{ name: t('dialog.filter.symbolLibrary'), extensions: ['json'] }],
      });
    },
    pickSymbolLibraryExportPath(suggestedFileName) {
      return saveDialog({
        title: t('dialog.symbolLibraryExport.title'),
        defaultPath: suggestedFileName,
        filters: [{ name: t('dialog.filter.symbolLibrary'), extensions: ['json'] }],
      });
    },
    pickNetlistExportPath(suggestedFileName) {
      return saveDialog({
        title: t('dialog.netlistExport.title'),
        defaultPath: suggestedFileName,
        filters: [{ name: t('dialog.filter.netlist'), extensions: ['json'] }],
      });
    },
    pickReportPdfPath(suggestedFileName) {
      return saveDialog({
        title: t('reports.dialog.exportPdfTitle'),
        defaultPath: suggestedFileName,
        filters: [{ name: t('reports.dialog.filterPdf'), extensions: ['pdf'] }],
      });
    },
    pickReportCsvPath(suggestedFileName) {
      return saveDialog({
        title: t('reports.dialog.exportCsvTitle'),
        defaultPath: suggestedFileName,
        filters: [{ name: t('reports.dialog.filterCsv'), extensions: ['csv'] }],
      });
    },
    async showError(error: EcadError) {
      await box({
        type: 'error',
        title: t('dialog.error.title'),
        message: i18n.translateError(error),
        buttons: ['OK'],
        noLink: true,
      });
    },
  };
}
