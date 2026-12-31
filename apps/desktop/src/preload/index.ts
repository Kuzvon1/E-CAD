import { contextBridge, ipcRenderer } from 'electron';
import {
  ArticleIpcInvokeChannels,
  DeliveryIpcInvokeChannels,
  DocumentIpcEventChannels,
  DocumentIpcInvokeChannels,
  DocumentIpcSendChannels,
  ExchangeIpcInvokeChannels,
  ExtensionIpcEventChannels,
  ExtensionIpcInvokeChannels,
  ImageIpcInvokeChannels,
  IpcEventChannels,
  LibraryIpcInvokeChannels,
  PrintIpcInvokeChannels,
  IpcInvokeChannels,
  IpcSendChannels,
  PlcIpcInvokeChannels,
  QualityIpcInvokeChannels,
  RendererApiKey,
  ReportIpcInvokeChannels,
  SymbolIpcInvokeChannels,
  WiringIpcInvokeChannels,
  type AppSettings,
  type CsvDialect,
  type EcadArticleApi,
  type EcadReportTemplateApi,
  type DocumentResetEvent,
  type EcadDocumentApi,
  type EcadExchangeApi,
  type EcadExtensionApi,
  type ExtensionIpcEventMap,
  type EcadNetlistApi,
  type EcadPlcApi,
  type EcadQualityApi,
  type EcadHelpApi,
  type EcadImageApi,
  type EcadPrintApi,
  type EcadRendererApiM15,
  type EcadUserLibraryApi,
  type EcadReportApi,
  type EcadSymbolLibraryApi,
  type EditorMenuCommandEvent,
  type FlushRequestedEvent,
  type EcadLogApi,
  type EcadProjectApi,
  type EcadSettingsApi,
  type ProjectJsonContent,
  type ProjectState,
  type QualityIpcWireResponse,
  type Unsubscribe,
} from '@ecad/core/contracts';

/** Registriert einen Listener für ein Main→Renderer-Event; das Electron-Event-Objekt wird nicht durchgereicht. */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- T verknüpft nur Listener und Event-Payload
function subscribe<T>(channel: string, listener: (value: T) => void): Unsubscribe {
  const wrapped = (_event: unknown, value: T): void => {
    listener(value);
  };
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

/**
 * Genau ein eingefrorenes Objekt `window.ecad` (ADR 0004): feste Methoden je Kanal,
 * kein generischer `invoke`, kein `ipcRenderer`.
 */
const project: EcadProjectApi = {
  getState: () => ipcRenderer.invoke(IpcInvokeChannels.projectGetState),
  newProject: (request) => ipcRenderer.invoke(IpcInvokeChannels.projectNew, request),
  open: () => ipcRenderer.invoke(IpcInvokeChannels.projectOpen),
  save: () => ipcRenderer.invoke(IpcInvokeChannels.projectSave),
  saveAs: () => ipcRenderer.invoke(IpcInvokeChannels.projectSaveAs),
  close: () => ipcRenderer.invoke(IpcInvokeChannels.projectClose),
  updateInfo: (patch) => ipcRenderer.invoke(IpcInvokeChannels.projectUpdateInfo, patch),
  onStateChanged: (listener) =>
    subscribe<ProjectState>(IpcEventChannels.projectStateChanged, listener),
};

const settings: EcadSettingsApi = {
  get: () => ipcRenderer.invoke(IpcInvokeChannels.settingsGet),
  setLanguage: (language) =>
    ipcRenderer.invoke(IpcInvokeChannels.settingsSetLanguage, { language }),
  setAutoConnect: (enabled) =>
    ipcRenderer.invoke(IpcInvokeChannels.settingsSetAutoConnect, enabled),
  setTourSeen: () => ipcRenderer.invoke(IpcInvokeChannels.settingsSetTourSeen),
  onChanged: (listener) => subscribe<AppSettings>(IpcEventChannels.settingsChanged, listener),
};

const log: EcadLogApi = {
  write: (level, message, context) => {
    ipcRenderer.send(IpcSendChannels.logWrite, { level, message, context });
  },
};

const documentApi: EcadDocumentApi = {
  getSnapshot: () => ipcRenderer.invoke(DocumentIpcInvokeChannels.documentGetSnapshot),
  applyChanges: (request) =>
    ipcRenderer.invoke(DocumentIpcInvokeChannels.documentApplyChanges, request),
  flushCompleted: (request) =>
    ipcRenderer.invoke(DocumentIpcInvokeChannels.documentFlushCompleted, request),
  newProjectFromTemplate: (request) =>
    ipcRenderer.invoke(DocumentIpcInvokeChannels.projectNewFromTemplate, request),
  importTitleBlock: () => ipcRenderer.invoke(DocumentIpcInvokeChannels.titleBlockImport),
  exportTitleBlock: (request) =>
    ipcRenderer.invoke(DocumentIpcInvokeChannels.titleBlockExport, request),
  onReset: (listener) =>
    subscribe<DocumentResetEvent>(DocumentIpcEventChannels.documentReset, listener),
  onFlushRequested: (listener) =>
    subscribe<FlushRequestedEvent>(DocumentIpcEventChannels.documentFlushRequested, listener),
  onMenuCommand: (listener) =>
    subscribe<EditorMenuCommandEvent>(DocumentIpcEventChannels.editorMenuCommand, listener),
  sendMenuState: (state) => {
    ipcRenderer.send(DocumentIpcSendChannels.editorMenuState, state);
  },
};

const symbolLibrary: EcadSymbolLibraryApi = {
  importLibrary: () => ipcRenderer.invoke(SymbolIpcInvokeChannels.symbolLibraryImport),
  exportLibrary: (request) =>
    ipcRenderer.invoke(SymbolIpcInvokeChannels.symbolLibraryExport, request),
};

const netlist: EcadNetlistApi = {
  exportNetlist: (request) => ipcRenderer.invoke(WiringIpcInvokeChannels.netlistExport, request),
};

const reports: EcadReportApi = {
  exportPdf: (request) => ipcRenderer.invoke(ReportIpcInvokeChannels.exportPdf, request),
  exportCsv: (request) => ipcRenderer.invoke(ReportIpcInvokeChannels.exportCsv, request),
};

const plc: EcadPlcApi = {
  exportFile: (request) => ipcRenderer.invoke(PlcIpcInvokeChannels.exportFile, request),
  importFile: () => ipcRenderer.invoke(PlcIpcInvokeChannels.importFile),
};

const articles: EcadArticleApi = {
  libraryInfo: () => ipcRenderer.invoke(ArticleIpcInvokeChannels.libraryInfo),
  search: (query) => ipcRenderer.invoke(ArticleIpcInvokeChannels.search, query),
  getByKeys: (keys) => ipcRenderer.invoke(ArticleIpcInvokeChannels.getByKeys, { keys }),
  upsert: (records, mode) => ipcRenderer.invoke(ArticleIpcInvokeChannels.upsert, { records, mode }),
  deleteByKeys: (keys) => ipcRenderer.invoke(ArticleIpcInvokeChannels.deleteByKeys, { keys }),
  listFacets: () => ipcRenderer.invoke(ArticleIpcInvokeChannels.listFacets),
  chooseLibrary: (mode) => ipcRenderer.invoke(ArticleIpcInvokeChannels.chooseLibrary, { mode }),
  importOpen: () => ipcRenderer.invoke(ArticleIpcInvokeChannels.importOpen),
  importPreview: (request) => ipcRenderer.invoke(ArticleIpcInvokeChannels.importPreview, request),
  importApply: (request) => ipcRenderer.invoke(ArticleIpcInvokeChannels.importApply, request),
  importDiscard: (token) => ipcRenderer.invoke(ArticleIpcInvokeChannels.importDiscard, { token }),
  openDatasheet: (url) => ipcRenderer.invoke(ArticleIpcInvokeChannels.openDatasheet, { url }),
  suggest: (required) => ipcRenderer.invoke(ArticleIpcInvokeChannels.suggest, { required }),
};

const reportTemplates: EcadReportTemplateApi = {
  importFile: () => ipcRenderer.invoke(ArticleIpcInvokeChannels.importReportTemplate),
  exportFile: (file, suggestedName) =>
    ipcRenderer.invoke(ArticleIpcInvokeChannels.exportReportTemplate, { file, suggestedName }),
};

const exchange: EcadExchangeApi = {
  exportBegin: (request) => ipcRenderer.invoke(ExchangeIpcInvokeChannels.exportBegin, request),
  exportAppend: (request) => ipcRenderer.invoke(ExchangeIpcInvokeChannels.exportAppend, request),
  exportFinish: (request) => ipcRenderer.invoke(ExchangeIpcInvokeChannels.exportFinish, request),
  exportCancel: (token) => ipcRenderer.invoke(ExchangeIpcInvokeChannels.exportCancel, { token }),
  exportXlsx: (request) => ipcRenderer.invoke(ExchangeIpcInvokeChannels.exportXlsx, request),
  importDxf: () => ipcRenderer.invoke(ExchangeIpcInvokeChannels.importDxf),
  exportLabels: (request) => ipcRenderer.invoke(ExchangeIpcInvokeChannels.exportLabels, request),
  importLabels: () => ipcRenderer.invoke(ExchangeIpcInvokeChannels.importLabels),
  exportProjectJson: () => ipcRenderer.invoke(ExchangeIpcInvokeChannels.exportProjectJson),
  importProjectJson: () => ipcRenderer.invoke(ExchangeIpcInvokeChannels.importProjectJson),
};

const quality: EcadQualityApi = {
  archiveState: (request) => ipcRenderer.invoke(QualityIpcInvokeChannels.archiveState, request),
  loadState: async (request) => {
    const response = (await ipcRenderer.invoke(
      QualityIpcInvokeChannels.loadState,
      request,
    )) as QualityIpcWireResponse<'revision:load-state'>;
    return response.ok
      ? { ok: true, value: JSON.parse(response.value.contentJson) as ProjectJsonContent }
      : response;
  },
  listStates: (request) => ipcRenderer.invoke(QualityIpcInvokeChannels.listStates, request),
  exportTranslations: (request) =>
    ipcRenderer.invoke(QualityIpcInvokeChannels.exportTranslations, request),
  importTranslations: (request) =>
    ipcRenderer.invoke(QualityIpcInvokeChannels.importTranslations, request),
  exportRules: (request) => ipcRenderer.invoke(QualityIpcInvokeChannels.exportRules, request),
  importRules: (request) => ipcRenderer.invoke(QualityIpcInvokeChannels.importRules, request),
  setUserName: (request) => ipcRenderer.invoke(QualityIpcInvokeChannels.setUserName, request),
};

const extensions: EcadExtensionApi = {
  listMacros: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.listMacros, request),
  getMacro: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.getMacro, request),
  saveMacro: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.saveMacro, request),
  deleteMacro: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.deleteMacro, request),
  importMacros: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.importMacros, request),
  exportMacro: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.exportMacro, request),
  listPlugins: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.listPlugins, request),
  installPlugin: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.installPlugin, request),
  setPluginEnabled: (request) =>
    ipcRenderer.invoke(ExtensionIpcInvokeChannels.setPluginEnabled, request),
  removePlugin: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.removePlugin, request),
  startPlugin: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.startPlugin, request),
  sendToPlugin: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.sendToPlugin, request),
  stopPlugin: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.stopPlugin, request),
  savePluginTypes: (request) =>
    ipcRenderer.invoke(ExtensionIpcInvokeChannels.savePluginTypes, request),
  listScripts: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.listScripts, request),
  getScript: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.getScript, request),
  saveScript: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.saveScript, request),
  deleteScript: (request) => ipcRenderer.invoke(ExtensionIpcInvokeChannels.deleteScript, request),
  onPluginMessage: (listener) =>
    subscribe<ExtensionIpcEventMap['plugin:message']>(
      ExtensionIpcEventChannels.pluginMessage,
      listener,
    ),
  onPluginEnded: (listener) =>
    subscribe<ExtensionIpcEventMap['plugin:ended']>(
      ExtensionIpcEventChannels.pluginEnded,
      listener,
    ),
};

const help: EcadHelpApi = {
  openManual: (request) => ipcRenderer.invoke(DeliveryIpcInvokeChannels.openManual, request),
};

// M15: Kanäle stehen; die Antworten liefert Main mit T5.
const images: EcadImageApi = {
  importImage: (request) => ipcRenderer.invoke(ImageIpcInvokeChannels.importImage, request),
  getImages: (request) => ipcRenderer.invoke(ImageIpcInvokeChannels.getImages, request),
  adoptImages: (request) => ipcRenderer.invoke(ImageIpcInvokeChannels.adoptImages, request),
};

const print: EcadPrintApi = {
  listPrinters: (request) => ipcRenderer.invoke(PrintIpcInvokeChannels.listPrinters, request),
  beginPrint: (request) => ipcRenderer.invoke(PrintIpcInvokeChannels.beginPrint, request),
  appendPrint: (request) => ipcRenderer.invoke(PrintIpcInvokeChannels.appendPrint, request),
  finishPrint: (request) => ipcRenderer.invoke(PrintIpcInvokeChannels.finishPrint, request),
  cancelPrint: (request) => ipcRenderer.invoke(PrintIpcInvokeChannels.cancelPrint, request),
};

const userLibraries: EcadUserLibraryApi = {
  listLibraries: (request) => ipcRenderer.invoke(LibraryIpcInvokeChannels.listLibraries, request),
  getLibrary: (request) => ipcRenderer.invoke(LibraryIpcInvokeChannels.getLibrary, request),
  pickLibrary: (request) => ipcRenderer.invoke(LibraryIpcInvokeChannels.pickLibrary, request),
  storeLibrary: (request) => ipcRenderer.invoke(LibraryIpcInvokeChannels.storeLibrary, request),
  removeLibrary: (request) => ipcRenderer.invoke(LibraryIpcInvokeChannels.removeLibrary, request),
  getMacroDraft: (request) => ipcRenderer.invoke(LibraryIpcInvokeChannels.getMacroDraft, request),
  saveMacroDraft: (request) => ipcRenderer.invoke(LibraryIpcInvokeChannels.saveMacroDraft, request),
  discardMacroDraft: (request) =>
    ipcRenderer.invoke(LibraryIpcInvokeChannels.discardMacroDraft, request),
};

const api: EcadRendererApiM15 = Object.freeze({
  images: Object.freeze(images),
  print: Object.freeze(print),
  userLibraries: Object.freeze(userLibraries),
  project: Object.freeze(project),
  settings: Object.freeze(settings),
  log: Object.freeze(log),
  document: Object.freeze(documentApi),
  symbolLibrary: Object.freeze(symbolLibrary),
  netlist: Object.freeze(netlist),
  reports: Object.freeze(reports),
  articles: Object.freeze(articles),
  reportTemplates: Object.freeze(reportTemplates),
  plc: Object.freeze(plc),
  exchange: Object.freeze(exchange),
  quality: Object.freeze(quality),
  extensions: Object.freeze(extensions),
  help: Object.freeze(help),
  setCsvDialect: (csvDialect: CsvDialect) =>
    ipcRenderer.invoke(ArticleIpcInvokeChannels.setCsvDialect, { csvDialect }),
});

contextBridge.exposeInMainWorld(RendererApiKey, api);
