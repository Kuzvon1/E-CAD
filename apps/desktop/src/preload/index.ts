import { contextBridge, ipcRenderer } from 'electron';
import {
  ArticleIpcInvokeChannels,
  DocumentIpcEventChannels,
  DocumentIpcInvokeChannels,
  DocumentIpcSendChannels,
  IpcEventChannels,
  IpcInvokeChannels,
  IpcSendChannels,
  RendererApiKey,
  ReportIpcInvokeChannels,
  SymbolIpcInvokeChannels,
  WiringIpcInvokeChannels,
  type AppSettings,
  type ArticleIpcResponse,
  type IpcResponse,
  type CsvDialect,
  type EcadArticleApi,
  type EcadReportTemplateApi,
  type DocumentResetEvent,
  type EcadDocumentApi,
  type EcadNetlistApi,
  type EcadReportApi,
  type EcadSymbolLibraryApi,
  type EditorMenuCommandEvent,
  type FlushRequestedEvent,
  type EcadLogApi,
  type EcadProjectApi,
  type EcadSettingsApi,
  type ProjectState,
  type Unsubscribe,
} from '@ecad/core/contracts';
import type { EcadDesktopApi, EcadReportPreferencesApi } from '../shared/reportPreferences';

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
};

const reportTemplates: EcadReportTemplateApi = {
  importFile: () => ipcRenderer.invoke(ArticleIpcInvokeChannels.importReportTemplate),
  exportFile: (file, suggestedName) =>
    ipcRenderer.invoke(ArticleIpcInvokeChannels.exportReportTemplate, { file, suggestedName }),
};

/**
 * Übergangsfassung für das Berichtsfenster (M5): bildet die entfernten Kanäle `report-preferences:*` auf
 * `settings:get` und `settings:set-csv-dialect` ab. Es gibt keinen eigenen Kanal mehr.
 */
const reportPreferences: EcadReportPreferencesApi = {
  get: async () => {
    const result = (await ipcRenderer.invoke(
      IpcInvokeChannels.settingsGet,
    )) as IpcResponse<'settings:get'>;
    return result.ok ? { ok: true, value: { csvDialect: result.value.csvDialect } } : result;
  },
  set: async (preferences) => {
    const result = (await ipcRenderer.invoke(ArticleIpcInvokeChannels.setCsvDialect, {
      csvDialect: preferences.csvDialect,
    })) as ArticleIpcResponse<'settings:set-csv-dialect'>;
    return result.ok ? { ok: true, value: { csvDialect: result.value.csvDialect } } : result;
  },
};

const api: EcadDesktopApi = Object.freeze({
  project: Object.freeze(project),
  settings: Object.freeze(settings),
  log: Object.freeze(log),
  document: Object.freeze(documentApi),
  symbolLibrary: Object.freeze(symbolLibrary),
  netlist: Object.freeze(netlist),
  reports: Object.freeze(reports),
  articles: Object.freeze(articles),
  reportTemplates: Object.freeze(reportTemplates),
  setCsvDialect: (csvDialect: CsvDialect) =>
    ipcRenderer.invoke(ArticleIpcInvokeChannels.setCsvDialect, { csvDialect }),
  reportPreferences: Object.freeze(reportPreferences),
});

contextBridge.exposeInMainWorld(RendererApiKey, api);
