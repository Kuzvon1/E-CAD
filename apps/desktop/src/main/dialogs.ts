import { dialog, type BrowserWindow, type MessageBoxOptions } from 'electron';
import { RuleFileFormat, type EcadError } from '@ecad/core/contracts';
import { safeSuggestedPath } from './fileNames';
import type { ArticleImportDialogs } from './articles/articleImport';
import type { ArticleLibraryDialogs } from './articles/articleLibraryService';
import type { DatasheetDialogs } from './articles/openDatasheet';
import type { ReportTemplateFileDialogs } from './articles/reportTemplateFiles';
import type { ExportDialogs } from './exchange/exportJob';
import type { FileExchangeDialogs } from './exchange/fileExchange';
import type { ProjectJsonDialogs } from './exchange/projectJsonFiles';
import type { ImageDialogs } from './images/imageService';
import type { PrintDialogs } from './printing/printJobs';
import type { MainI18n } from './i18n/mainI18n';
import type { NetlistFileDialogs } from './netlistFiles';
import type { PlcFileDialogs } from './plc/plcFiles';
import type { QualityFileDialogs } from './quality/qualityFiles';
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
  ImageDialogs &
  PrintDialogs &
  SymbolLibraryFileDialogs &
  NetlistFileDialogs &
  ReportFileDialogs &
  ArticleLibraryDialogs &
  ArticleImportDialogs &
  DatasheetDialogs &
  ReportTemplateFileDialogs &
  PlcFileDialogs &
  ExportDialogs &
  FileExchangeDialogs &
  ProjectJsonDialogs &
  QualityFileDialogs {
  const t = i18n.t;
  const openDialog = async (options: Electron.OpenDialogOptions): Promise<string | null> => {
    const win = getWindow();
    const result =
      win === null
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(win, options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  };
  const saveDialog = async (request: Electron.SaveDialogOptions): Promise<string | null> => {
    const options =
      request.defaultPath === undefined
        ? request
        : { ...request, defaultPath: safeSuggestedPath(request.defaultPath) };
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
  const xlsxFilters = () => [{ name: t('dialog.exchange.filters.xlsx'), extensions: ['xlsx'] }];
  return {
    pickImagePath() {
      return openDialog({
        title: t('images.insert'),
        properties: ['openFile'],
        filters: [{ name: 'PNG, JPEG', extensions: ['png', 'jpg', 'jpeg'] }],
      });
    },
    pickPrintFilePath(suggestedFileName) {
      return saveDialog({
        title: t('print.toFile'),
        defaultPath: suggestedFileName,
        filters: [{ name: t('reports.dialog.filterPdf'), extensions: ['pdf'] }],
      });
    },
    pickExportFilePath(suggestedFileName, target) {
      return saveDialog({
        title: t('dialog.exchange.exportFile.title'),
        defaultPath: suggestedFileName,
        filters: [{ name: t(`dialog.exchange.filters.${target}`), extensions: [target] }],
      });
    },
    pickExportFolder() {
      return openDialog({
        title: t('dialog.exchange.exportFolder.title'),
        properties: ['openDirectory', 'createDirectory'],
      });
    },
    async confirmOverwriteFiles(count) {
      const { response } = await box({
        type: 'warning',
        title: t('dialog.exchange.overwrite.title'),
        message: t('dialog.exchange.overwrite.message', { count }),
        buttons: [t('dialog.exchange.overwrite.confirm'), t('dialog.overwrite.cancel')],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      return response === 0;
    },
    async confirmOverwriteProject(change) {
      const detail: string[] = [];
      if (change.otherProject !== null) {
        detail.push(
          t('dialog.exchange.overwriteFolder.otherProject', {
            previous: change.otherProject.previousName,
            name: change.projectName,
          }),
        );
      }
      if (change.foreign.length > 0) {
        const shown = change.foreign.slice(0, 5).join(', ');
        const files = change.foreign.length > 5 ? `${shown}, …` : shown;
        detail.push(t('dialog.exchange.overwriteFolder.foreign', { files }));
      }
      const { response } = await box({
        type: 'warning',
        title: t('dialog.exchange.overwriteFolder.title'),
        message: t('dialog.exchange.overwriteFolder.message', {
          folder: change.folderName,
          overwrite: change.overwriteCount,
          remove: change.removeCount,
        }),
        ...(detail.length > 0 ? { detail: detail.join('\n\n') } : {}),
        buttons: [t('dialog.exchange.overwriteFolder.confirm'), t('dialog.overwrite.cancel')],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      return response === 0;
    },
    pickXlsxPath(suggestedFileName) {
      return saveDialog({
        title: t('dialog.exchange.xlsx.title'),
        defaultPath: suggestedFileName,
        filters: xlsxFilters(),
      });
    },
    pickDxfImportPath() {
      return openDialog({
        title: t('dialog.exchange.dxfImport.title'),
        properties: ['openFile'],
        filters: [{ name: t('dialog.exchange.filters.dxf'), extensions: ['dxf'] }],
      });
    },
    pickLabelsExportPath(suggestedFileName) {
      return saveDialog({
        title: t('dialog.exchange.labelsExport.title'),
        defaultPath: suggestedFileName,
        filters: xlsxFilters(),
      });
    },
    pickLabelsImportPath() {
      return openDialog({
        title: t('dialog.exchange.labelsImport.title'),
        properties: ['openFile'],
        filters: xlsxFilters(),
      });
    },
    pickJsonExportFolder() {
      return openDialog({
        title: t('dialog.exchange.jsonExport.title'),
        properties: ['openDirectory', 'createDirectory'],
      });
    },
    pickJsonImportFolder() {
      return openDialog({
        title: t('dialog.exchange.jsonImport.title'),
        properties: ['openDirectory'],
      });
    },
    pickTranslationExportPath(suggestedFileName, format) {
      return saveDialog({
        title: t('dialog.quality.translationExport.title'),
        defaultPath: suggestedFileName,
        filters: [{ name: t(`dialog.quality.filters.${format}`), extensions: [format] }],
      });
    },
    pickTranslationImportPath() {
      return openDialog({
        title: t('dialog.quality.translationImport.title'),
        properties: ['openFile'],
        filters: [{ name: t('dialog.quality.filters.translations'), extensions: ['xlsx', 'csv'] }],
      });
    },
    pickRulesExportPath(suggestedFileName) {
      return saveDialog({
        title: t('dialog.quality.rulesExport.title'),
        defaultPath: suggestedFileName,
        // Volle Endung schon im Dialog, damit die Überschreib-Rückfrage die richtige Datei meint.
        filters: [
          { name: t('dialog.quality.filters.rules'), extensions: [RuleFileFormat.fileExtension] },
        ],
      });
    },
    pickRulesImportPath() {
      return openDialog({
        title: t('dialog.quality.rulesImport.title'),
        properties: ['openFile'],
        filters: [{ name: t('dialog.quality.filters.rules'), extensions: ['json'] }],
      });
    },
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
    pickSavePath(suggestedFileName) {
      return saveDialog({
        title: t('dialog.saveAs.title'),
        defaultPath: suggestedFileName,
        filters: [{ name: t('dialog.filter.ecad'), extensions: ['ecad'] }],
      });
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
    pickPlcExportPath(suggestedFileName, format) {
      return saveDialog({
        title: t('plc.exchange.dialog.exportTitle'),
        defaultPath: suggestedFileName,
        filters: [{ name: t(`plc.exchange.dialog.filter.${format}`), extensions: [format] }],
      });
    },
    pickPlcImportPath() {
      return openDialog({
        title: t('plc.exchange.dialog.importTitle'),
        properties: ['openFile'],
        filters: [{ name: t('plc.exchange.dialog.filter.all'), extensions: ['csv', 'aml'] }],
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
    pickArticleLibraryOpenPath() {
      return openDialog({
        title: t('articles.dialog.libraryOpenTitle'),
        properties: ['openFile'],
        filters: [{ name: t('articles.dialog.filterLibrary'), extensions: ['ecadparts'] }],
      });
    },
    pickArticleLibraryCreatePath(suggestedFileName) {
      return saveDialog({
        title: t('articles.dialog.libraryCreateTitle'),
        defaultPath: suggestedFileName,
        filters: [{ name: t('articles.dialog.filterLibrary'), extensions: ['ecadparts'] }],
      });
    },
    pickArticleImportPath() {
      return openDialog({
        title: t('articles.dialog.importTitle'),
        properties: ['openFile'],
        filters: [
          {
            name: t('articles.dialog.filterTables'),
            extensions: ['csv', 'txt', 'tsv', 'xlsx', 'xlsm'],
          },
        ],
      });
    },
    pickReportTemplateImportPath() {
      return openDialog({
        title: t('articles.dialog.templateImportTitle'),
        properties: ['openFile'],
        filters: [{ name: t('articles.dialog.filterTemplate'), extensions: ['json'] }],
      });
    },
    pickReportTemplateExportPath(suggestedFileName) {
      return saveDialog({
        title: t('articles.dialog.templateExportTitle'),
        defaultPath: suggestedFileName,
        // Volle Endung schon im Dialog, damit die Überschreib-Rückfrage die richtige Datei meint.
        filters: [{ name: t('articles.dialog.filterTemplate'), extensions: ['ecadreport.json'] }],
      });
    },
    async confirmOpenDatasheet(host, url) {
      const { response } = await box({
        type: 'question',
        title: t('articles.dialog.datasheetTitle'),
        message: t('articles.dialog.datasheetMessage', { host }),
        detail: url,
        buttons: [t('articles.dialog.datasheetOpen'), t('articles.dialog.datasheetCancel')],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      return response === 0;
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
