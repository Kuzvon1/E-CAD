import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { app, type BrowserWindow, dialog, ipcMain, Menu, session, shell } from 'electron';
import { ok } from '@ecad/core';
import {
  DocumentIpcEventChannels,
  ExtensionIpcEventChannels,
  IoWorkerLimits,
  IpcEventChannels,
  type EditorMenuState,
  type Language,
  type ProjectState,
} from '@ecad/core/contracts';
import { createArticleImport } from './articles/articleImport';
import { createArticleLibraryService, defaultLibraryPath } from './articles/articleLibraryService';
import { articleRequestValidators } from './articles/articleValidators';
import { openDatasheet } from './articles/openDatasheet';
import { createReportTemplateFiles } from './articles/reportTemplateFiles';
import { createComposition } from './composition';
import { createElectronDialogs } from './dialogs';
import { abortExportsWithRenderer, createExportJobs } from './exchange/exportJob';
import { createFileExchange } from './exchange/fileExchange';
import { createProjectJsonFiles } from './exchange/projectJsonFiles';
import { createFatalErrorHandler } from './fatalError';
import hostSource from '../plugin-sandbox/host.js?raw';
import hullSource from '../plugin-sandbox/hull.js?raw';
import { createMainI18n, type MainI18n } from './i18n/mainI18n';
import {
  registerIpc,
  type DocumentIpcHandlers,
  type ArticleIpcHandlers,
  type ExchangeIpcHandlers,
  type QualityIpcHandlers,
  type IpcHandlers,
  type PlcIpcHandlers,
  type ReportIpcHandlers,
  type SymbolIpcHandlers,
  type WiringIpcHandlers,
} from './ipc/register';
import { exchangeRequestValidators } from './ipc/exchangeValidators';
import { qualityRequestValidators } from './ipc/qualityValidators';
import { extensionRequestValidators } from './ipc/extensionValidators';
import {
  createElectronSandbox,
  disableUnusedGraphics,
  registerPluginScheme,
  sharedProcessMemoryBytes,
} from './plugins/electronSandbox';
import { createExtensionHandlers } from './plugins/extensionHandlers';
import { createMacroDialogs } from './macros/macroDialogs';
import { createMacroExchange } from './macros/macroExchange';
import { createMacroHandlers } from './macros/macroHandlers';
import { createMacroStore } from './macros/macroStore';
import { createPluginDialogs } from './plugins/pluginDialogs';
import { createPluginStore } from './plugins/pluginStore';
import pluginTypes from './plugins/ecad-plugin.d.ts.txt?raw';
import { createSandboxManager } from './plugins/sandboxManager';
import { createScriptStore } from './plugins/scriptStore';
import { createQualityFiles } from './quality/qualityFiles';
import { createRevisionStates } from './quality/revisionStates';
import { reportRequestValidators } from './ipc/reportValidators';
import { plcRequestValidators } from './ipc/plcValidators';
import { createPlcFiles } from './plc/plcFiles';
import { isTrustedRendererUrl } from './ipc/trust';
import {
  documentRequestValidators,
  documentSendValidators,
  requestValidators,
  sendValidators,
  symbolRequestValidators,
  wiringRequestValidators,
} from './ipc/validators';
import { createConsoleSink, createFileSink } from './logging/fileLogger';
import { combineSinks, createLogger, resolveLogLevel } from './logging/logger';
import { createRendererLogForwarder } from './logging/rendererLog';
import { applyMenu } from './menu';
import { createNetlistFiles } from './netlistFiles';
import { FlushCoordinator } from './project/flushCoordinator';
import { ProjectController } from './project/ProjectController';
import { createBundledFontLoader, createReportFiles } from './reports/reportFiles';
import { formatWindowTitle } from './project/windowTitle';
import { createSettingsStore } from './settings/settingsStore';
import { createSymbolLibraryFiles } from './symbolLibraryFiles';
import { createTitleBlockFiles } from './titleBlockFiles';
import { createMainWindow, hardenSession, lockDownWebContents } from './window';
import { createIoWorkerClient } from './worker/client';
import ioWorkerPath from './worker/ioWorker?modulePath';

// --- Pfade und Logging (vor `ready`) ----------------------------------------------------------
const userDataOverride = process.env['ECAD_USER_DATA_DIR'];
// Testpfad nur in Entwicklung/E2E (nicht paketiert), damit eine installierte App nicht umgelenkt werden kann.
if (!app.isPackaged && userDataOverride !== undefined && userDataOverride !== '') {
  app.setPath('userData', userDataOverride);
}
const userDataDir = app.getPath('userData');
const devServerUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];
const isDev = devServerUrl !== undefined;

const sinks = [createFileSink({ dir: join(userDataDir, 'logs') })];
if (isDev) sinks.push(createConsoleSink());
const logger = createLogger({
  sink: combineSinks(...sinks),
  minLevel: resolveLogLevel(process.env['ECAD_LOG_LEVEL'], isDev),
  scope: 'main',
});

let mainI18n: MainI18n | null = null;
process.on(
  'uncaughtException',
  createFatalErrorHandler({
    logger,
    showError: () => {
      const i18n = mainI18n ?? createMainI18n('de');
      dialog.showErrorBox(
        i18n.t('dialog.crash.title'),
        `${i18n.t('dialog.crash.message')}\n\n${i18n.t('dialog.crash.detail')}`,
      );
    },
    // app.exit statt app.quit: kein Unsaved-Dialog, Arbeitskopien bleiben erhalten (ADR 0003).
    exit: (code) => {
      app.exit(code);
    },
  }),
);
// Bewusst nur protokolliert, kein Abbruch: Ein vergessenes Promise (z. B. in einem IPC-Handler oder
// Autosave) soll die Sitzung samt ungespeicherter Arbeitskopie nicht beenden; der Fehler bleibt im Log
// für die Diagnose. Synchrone uncaughtException werden getrennt behandelt.
process.on('unhandledRejection', (cause) => {
  logger.error('unhandled rejection', { cause });
});
app.on('render-process-gone', (_event, _contents, details) => {
  logger.error('render process gone', { reason: details.reason, exitCode: details.exitCode });
});
app.on('child-process-gone', (_event, details) => {
  logger.error('child process gone', { type: details.type, reason: details.reason });
});
app.on('web-contents-created', (_event, contents) => {
  lockDownWebContents(contents, logger);
});

// Schema der Plugin-Sandbox (ADR 0068); muss vor `ready` angemeldet werden.
registerPluginScheme();
disableUnusedGraphics();

if (!app.requestSingleInstanceLock()) {
  logger.info('second instance, quitting');
  app.quit();
} else {
  void start();
}

async function start(): Promise<void> {
  await app.whenReady();
  logger.info('app starting', { version: app.getVersion(), userDataDir, isDev });

  const indexHtmlPath = join(import.meta.dirname, '../renderer/index.html');
  const preloadPath = join(import.meta.dirname, '../preload/index.cjs');
  const trust = { devServerUrl, rendererFileUrl: pathToFileURL(indexHtmlPath).href };

  hardenSession(session.defaultSession, devServerUrl, logger);

  const settings = createSettingsStore(join(userDataDir, 'settings.json'), logger);
  const i18n = createMainI18n(settings.get().language);
  mainI18n = i18n;
  const { store, articleStore } = createComposition({
    workDir: join(userDataDir, 'working'),
    appVersion: app.getVersion(),
    logger,
  });

  let win: BrowserWindow | null = null;
  let lastState: ProjectState = { status: 'none' };
  let allowQuit = false;
  let editorState: EditorMenuState | null = null;
  let menuTimer: ReturnType<typeof setTimeout> | null = null;

  const refreshMenu = (): void => {
    applyMenu(Menu, {
      t: i18n.t,
      language: i18n.language,
      hasProject: lastState.status === 'open',
      editorState,
      isDev,
      actions: {
        newProject: () => void controller.newProject(),
        newFromTemplate: () => void controller.newFromTemplate(),
        editorCommand: (command) => {
          win?.webContents.send(DocumentIpcEventChannels.editorMenuCommand, { command });
        },
        open: () => void controller.open(),
        save: () => void controller.save(),
        saveAs: () => void controller.saveAs(),
        closeProject: () => void controller.close(),
        quit: () => void guardedQuit(),
        setLanguage: (language) => void changeLanguage(language),
      },
    });
  };
  const refreshTitle = (): void => {
    win?.setTitle(formatWindowTitle(lastState, i18n.t('app.title')));
  };

  const flushCoordinator = new FlushCoordinator({
    sendRequest: (requestId) => {
      if (win === null || win.isDestroyed()) return false;
      win.webContents.send(DocumentIpcEventChannels.documentFlushRequested, { requestId });
      return true;
    },
    logger: logger.child('flush'),
  });
  const dialogs = createElectronDialogs(() => win, i18n);
  const titleBlockFiles = createTitleBlockFiles({ dialogs, logger: logger.child('title-block') });
  const symbolLibraryFiles = createSymbolLibraryFiles({
    dialogs,
    logger: logger.child('symbol-library'),
  });

  const netlistFiles = createNetlistFiles({ dialogs, logger: logger.child('netlist') });

  // Ein Worker für alles, was Formate schreibt oder liest (ADR 0055); er startet bei Bedarf.
  const io = createIoWorkerClient({
    spawn: () =>
      new Worker(ioWorkerPath, {
        resourceLimits: { maxOldGenerationSizeMb: IoWorkerLimits.maxOldGenerationSizeMb },
      }),
    logger: logger.child('io-worker'),
  });
  // Nur für die erste Liste einer großen Makrobibliothek: mehrere Prüfer nebeneinander, danach gleich wieder weg.
  const macroReaders = Array.from(
    { length: Math.max(1, Math.min(4, availableParallelism() - 1)) },
    () =>
      createIoWorkerClient({
        spawn: () =>
          new Worker(ioWorkerPath, {
            resourceLimits: { maxOldGenerationSizeMb: IoWorkerLimits.maxOldGenerationSizeMb },
          }),
        logger: logger.child('macro-reader'),
        idleMs: 2_000,
      }),
  );
  const loadFont = createBundledFontLoader(import.meta.dirname);
  const reportFiles = createReportFiles({
    dialogs,
    io,
    loadFont,
    logger: logger.child('report'),
  });

  const articleLibrary = createArticleLibraryService({
    store: articleStore,
    defaultPath: defaultLibraryPath(userDataDir),
    getConfiguredPath: () => settings.get().articleLibraryPath,
    setConfiguredPath: (path) => {
      const updated = settings.setArticleLibraryPath(path);
      win?.webContents.send(IpcEventChannels.settingsChanged, updated);
    },
    dialogs,
    logger: logger.child('article-library'),
  });
  const articleImport = createArticleImport({
    io,
    library: articleLibrary,
    dialogs,
    language: () => i18n.language,
    logger: logger.child('article-import'),
  });
  const plcFiles = createPlcFiles({
    io,
    dialogs,
    appVersion: app.getVersion(),
    logger: logger.child('plc'),
  });
  const reportTemplateFiles = createReportTemplateFiles({
    dialogs,
    logger: logger.child('report-template'),
  });

  const pluginDialogs = createPluginDialogs(() => win, i18n);
  const sandboxes = createSandboxManager({
    createSandbox: createElectronSandbox({
      preloadPath: join(import.meta.dirname, '../preload/plugin-sandbox.cjs'),
      hostSource,
      logger: logger.child('sandbox'),
    }),
    hullSource,
    sharedMemoryBytes: sharedProcessMemoryBytes,
    emitMessage: (event) => {
      if (win === null || win.isDestroyed()) return;
      win.webContents.send(ExtensionIpcEventChannels.pluginMessage, event);
    },
    emitEnded: (event) => {
      if (win === null || win.isDestroyed()) return;
      win.webContents.send(ExtensionIpcEventChannels.pluginEnded, event);
    },
    logger: logger.child('sandbox'),
  });
  const macroStore = createMacroStore({
    dir: join(userDataDir, 'macros'),
    io,
    listReaders: macroReaders,
    trash: (path) => shell.trashItem(path),
    logger: logger.child('macros'),
  });
  const macroExchange = createMacroExchange({
    store: macroStore,
    io,
    dialogs: createMacroDialogs(() => win, i18n),
    logger: logger.child('macros'),
  });
  const extensionHandlers = createExtensionHandlers({
    macros: createMacroHandlers(macroStore, macroExchange),
    plugins: createPluginStore({
      dir: join(userDataDir, 'plugins'),
      dialogs: pluginDialogs,
      logger: logger.child('plugins'),
    }),
    scripts: createScriptStore({
      dir: join(userDataDir, 'scripts'),
      logger: logger.child('scripts'),
    }),
    sandboxes,
    pluginTypes,
    pickTypesPath: (name) => pluginDialogs.pickPluginTypesPath(name),
    language: () => i18n.language,
    logger: logger.child('extensions'),
  });

  const controller = new ProjectController({
    store,
    dialogs,
    flush: () => flushCoordinator.request(),
    onSessionChanged: (event) => {
      editorState = null;
      // Ein Plugin gehört zum offenen Projekt: Beim Wechsel endet es.
      sandboxes.stopAll();
      win?.webContents.send(DocumentIpcEventChannels.documentReset, event);
    },
    logger: logger.child('project'),
    defaultProjectName: () => i18n.t('project.defaultName'),
    onStateChanged: (state) => {
      lastState = state;
      refreshTitle();
      refreshMenu();
      win?.webContents.send(IpcEventChannels.projectStateChanged, state);
    },
  });

  const exportJobs = createExportJobs({
    dialogs,
    io,
    loadFont,
    logger: logger.child('export'),
  });
  const fileExchange = createFileExchange({ dialogs, io, logger: logger.child('exchange') });
  const projectJsonFiles = createProjectJsonFiles({
    dialogs,
    io,
    controller,
    logger: logger.child('project-json'),
  });

  const qualityFiles = createQualityFiles({
    dialogs,
    io,
    csvDialect: () => settings.get().csvDialect,
    logger: logger.child('quality'),
  });
  const revisionStates = createRevisionStates({ controller, io });

  const changeLanguage = (language: Language) => {
    const updated = settings.setLanguage(language);
    i18n.setLanguage(language);
    refreshMenu();
    refreshTitle();
    win?.webContents.send(IpcEventChannels.settingsChanged, updated);
    return Promise.resolve(updated);
  };

  async function guardedQuit(): Promise<void> {
    if (allowQuit) return;
    if (await controller.requestQuit()) {
      allowQuit = true;
      app.quit();
    }
  }

  const handlers: IpcHandlers = {
    'project:get-state': () => controller.getState(),
    'project:new': (request) => controller.newProject(request),
    'project:open': () => controller.open(),
    'project:save': () => controller.save(),
    'project:save-as': () => controller.saveAs(),
    'project:close': () => controller.close(),
    'project:update-info': (patch) => controller.updateInfo(patch),
    'settings:get': () => Promise.resolve(ok(settings.get())),
    'settings:set-language': async (request) => ok(await changeLanguage(request.language)),
  };

  const documentHandlers: DocumentIpcHandlers = {
    'document:get-snapshot': () => controller.getSnapshot(),
    'document:apply-changes': (request) => controller.applyChanges(request),
    'document:flush-completed': (request) => {
      if (!flushCoordinator.complete(request.requestId)) {
        logger.debug('late flush completion ignored', { requestId: request.requestId });
      } else if (request.revision !== controller.getRevision()) {
        logger.warn('flush revision differs from session revision', {
          renderer: request.revision,
          session: controller.getRevision(),
        });
      }
      return Promise.resolve(ok(null));
    },
    'project:new-from-template': (request) => controller.newFromTemplate(request),
    'title-block:import': () => titleBlockFiles.importFile(),
    'title-block:export': async (request) => titleBlockFiles.exportFile(request.file),
  };

  const symbolHandlers: SymbolIpcHandlers = {
    'symbol-library:import': () => symbolLibraryFiles.importFile(),
    'symbol-library:export': (request) => symbolLibraryFiles.exportFile(request.file),
  };

  const wiringHandlers: WiringIpcHandlers = {
    'netlist:export': (request) => netlistFiles.exportFile(request),
  };

  const reportHandlers: ReportIpcHandlers = {
    'report:export-pdf': (request) => reportFiles.exportPdf(request),
    'report:export-csv': (request) => reportFiles.exportCsv(request),
  };

  const plcHandlers: PlcIpcHandlers = {
    'plc:export': (request) => plcFiles.exportFile(request),
    'plc:import': () => plcFiles.importFile(),
  };

  const exchangeHandlers: ExchangeIpcHandlers = {
    'export:begin': (request) => exportJobs.begin(request),
    'export:append': (request) => exportJobs.append(request),
    'export:finish': (request) => exportJobs.finish(request),
    'export:cancel': (request) => exportJobs.cancel(request.token),
    'report:export-xlsx': (request) => fileExchange.exportXlsx(request),
    'dxf:import': () => fileExchange.importDxf(),
    'labels:export': (request) => fileExchange.exportLabels(request),
    'labels:import': () => fileExchange.importLabels(),
    'project-json:export': () => projectJsonFiles.exportFolder(),
    'project-json:import': () => projectJsonFiles.importFolder(),
  };

  const qualityHandlers: QualityIpcHandlers = {
    'revision:archive-state': (request) => revisionStates.archive(request.expectedRevision),
    'revision:load-state': (request) => revisionStates.load(request.checksum),
    'revision:list-states': () => controller.listArchivedStates(),
    'translation:export': (request) => qualityFiles.exportTranslations(request),
    'translation:import': () => qualityFiles.importTranslations(),
    'rules:export': (request) => qualityFiles.exportRules(request),
    'rules:import': () => qualityFiles.importRules(),
    'settings:set-user-name': (request) => {
      const updated = settings.setUserName(request.userName);
      win?.webContents.send(IpcEventChannels.settingsChanged, updated);
      return Promise.resolve(ok(updated));
    },
  };

  const articleHandlers: ArticleIpcHandlers = {
    'article-library:info': () => Promise.resolve(articleLibrary.info()),
    'article-library:search': (request) => Promise.resolve(articleLibrary.search(request)),
    'article-library:get-by-keys': (request) =>
      Promise.resolve(articleLibrary.getByKeys(request.keys)),
    'article-library:upsert': (request) =>
      Promise.resolve(articleLibrary.upsert(request.records, request.mode)),
    'article-library:delete': (request) =>
      Promise.resolve(articleLibrary.deleteByKeys(request.keys)),
    'article-library:list-facets': () => Promise.resolve(articleLibrary.listFacets()),
    'article-library:choose': (request) => articleLibrary.choose(request.mode),
    'article-library:import-open': () => articleImport.open(),
    'article-library:import-preview': (request) => articleImport.preview(request),
    'article-library:import-apply': (request) => articleImport.apply(request),
    'article-library:import-discard': (request) =>
      Promise.resolve(articleImport.discard(request.token)),
    'article:open-datasheet': (request) =>
      openDatasheet(request.url, {
        dialogs,
        opener: { openExternal: (url) => shell.openExternal(url) },
        logger: logger.child('datasheet'),
      }),
    'report-template:import': () => reportTemplateFiles.importFile(),
    'report-template:export': (request) =>
      reportTemplateFiles.exportFile(request.file, request.suggestedName),
    'settings:set-csv-dialect': (request) => {
      const updated = settings.setCsvDialect(request.csvDialect);
      win?.webContents.send(IpcEventChannels.settingsChanged, updated);
      return Promise.resolve(ok(updated));
    },
  };

  registerIpc({
    ipcMain,
    handlers,
    documentHandlers,
    symbolHandlers,
    wiringHandlers,
    reportHandlers,
    articleHandlers,
    plcHandlers,
    exchangeHandlers,
    qualityHandlers,
    extensionHandlers,
    sendHandlers: { 'log:write': createRendererLogForwarder(logger) },
    documentSendHandlers: {
      'editor:menu-state': (state) => {
        editorState = state;
        // Menü-Neuaufbau höchstens alle 100 ms (Contract).
        if (menuTimer !== null) return;
        menuTimer = setTimeout(() => {
          menuTimer = null;
          refreshMenu();
        }, 100);
      },
    },
    validators: requestValidators,
    documentValidators: documentRequestValidators,
    symbolValidators: symbolRequestValidators,
    wiringValidators: wiringRequestValidators,
    reportValidators: reportRequestValidators,
    articleValidators: articleRequestValidators,
    plcValidators: plcRequestValidators,
    exchangeValidators: exchangeRequestValidators,
    qualityValidators: qualityRequestValidators,
    extensionValidators: extensionRequestValidators,
    sendValidators,
    documentSendValidators,
    isTrustedSender: (event) => {
      const frame = event.senderFrame;
      return (
        win !== null &&
        !win.isDestroyed() &&
        event.sender === win.webContents &&
        frame !== null &&
        frame === win.webContents.mainFrame &&
        isTrustedRendererUrl(frame.url, trust)
      );
    },
    logger: logger.child('ipc'),
  });

  win = createMainWindow({
    preloadPath,
    target: { devServerUrl, indexHtmlPath },
    title: i18n.t('app.title'),
    logger,
    // E2E im Hintergrund (Nebenmonitor, ohne Fokus); in der paketierten App wirkungslos.
    background: !app.isPackaged && process.env['ECAD_E2E_WINDOW'] === 'background',
  });
  abortExportsWithRenderer(win.webContents, exportJobs);
  // Neuladen oder Absturz des Fensters: Niemand beantwortet mehr die Anfragen der Sandboxen.
  win.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) sandboxes.stopAll();
  });
  win.webContents.on('render-process-gone', () => {
    sandboxes.stopAll();
  });
  win.on('close', (event) => {
    if (allowQuit) return;
    event.preventDefault();
    void guardedQuit();
  });
  win.on('closed', () => {
    win = null;
    // Sonst hielten die unsichtbaren Sandbox-Fenster die App am Leben (`window-all-closed`).
    sandboxes.stopAll();
    articleLibrary.close();
    void io.dispose();
    for (const reader of macroReaders) void reader.dispose();
  });
  refreshMenu();

  app.on('before-quit', (event) => {
    if (allowQuit) return;
    event.preventDefault();
    void guardedQuit();
  });
  app.on('second-instance', () => {
    if (win === null) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on('will-quit', () => {
    sandboxes.stopAll();
  });
  app.on('window-all-closed', () => {
    app.quit();
  });
}
