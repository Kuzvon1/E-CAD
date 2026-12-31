import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  app,
  type BrowserWindow,
  crashReporter,
  dialog,
  ipcMain,
  Menu,
  session,
  shell,
} from 'electron';
import { ok } from '@ecad/core';
import {
  DocumentIpcEventChannels,
  ExtensionIpcEventChannels,
  IoWorkerLimits,
  IpcEventChannels,
  type EditorMenuState,
  type Language,
  type PrintBackend,
  type ProjectState,
  TutorialTopic,
} from '@ecad/core/contracts';
import { createArticleImport } from './articles/articleImport';
import { createArticleLibraryService, defaultLibraryPath } from './articles/articleLibraryService';
import { articleRequestValidators } from './articles/articleValidators';
import { openDatasheet } from './articles/openDatasheet';
import { createReportTemplateFiles } from './articles/reportTemplateFiles';
import { createComposition } from './composition';
import { pruneCrashDumps } from './crash/crashDumps';
import { createRendererCrashHandler } from './crash/rendererCrash';
import { createDeliveryDialogs } from './deliveryDialogs';
import { createElectronDialogs } from './dialogs';
import { createHelpActions } from './help/helpActions';
import { createManualWindow } from './help/manualWindow';
import { deliveryRequestValidators } from './ipc/deliveryValidators';
import { createOutputHandlers } from './ipc/outputHandlers';
import { outputRequestValidators } from './ipc/outputValidators';
import { createImageService } from './images/imageService';
import { createLibraryStore } from './libraries/libraryStore';
import { createMacroDraftStore } from './macros/draftStore';
import { createElectronPrintBackend } from './printing/backend';
import { createPrintJobs } from './printing/printJobs';
import { acceptProjectPath, createOpenQueue, projectPathFromArgv } from './open/openArgs';
import { offerRecovery } from './recovery/recoveryFlow';
import { removeOldSelfTestDirs, SelfTestDirPrefix } from './selfTest/cleanup';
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
import { cancelNativeDialogs, isBackgroundRun, keepHiddenWindowsRunning } from './testWindow';
import { createNetlistFiles } from './netlistFiles';
import { FlushCoordinator } from './project/flushCoordinator';
import { ProjectController } from './project/ProjectController';
import { createBundledFontLoader, createReportFiles } from './reports/reportFiles';
import { formatWindowTitle } from './project/windowTitle';
import { createSettingsStore } from './settings/settingsStore';
import { createAppProtocolHandler, listAppFiles } from './protocol/appProtocol';
import { AppScheme } from './protocol/appUrls';
import { registerSchemes } from './protocol/schemes';
import { createSelfTestProbes } from './selfTest/probes';
import { parseSelfTestTarget, runSelfTest } from './selfTest/report';
import { createSymbolLibraryFiles } from './symbolLibraryFiles';
import { createTitleBlockFiles } from './titleBlockFiles';
import { createMainWindow, hardenSession, lockDownWebContents } from './window';
import { cleanupOrphanedWorkingCopies, createRecoveryOffers, sessionIdsIn } from './workingCopies';
import { createIoWorkerClient } from './worker/client';
import ioWorkerPath from './worker/ioWorker?modulePath';

// --- Pfade und Logging (vor `ready`) ----------------------------------------------------------
// Selbsttest (ADR 0074): unsichtbar, eigenes temporäres Benutzerverzeichnis, neben einer laufenden App.
const selfTestTarget = parseSelfTestTarget(process.argv, process.cwd());
const userDataOverride = process.env['ECAD_USER_DATA_DIR'];
if (selfTestTarget !== null) {
  app.setPath('userData', mkdtempSync(join(tmpdir(), SelfTestDirPrefix)));
} else if (!app.isPackaged && userDataOverride !== undefined && userDataOverride !== '') {
  // Testpfad nur in Entwicklung/E2E (nicht paketiert), damit eine installierte App nicht umgelenkt werden kann.
  app.setPath('userData', userDataOverride);
} else {
  // Fest und unabhängig vom Produkt- oder Paketnamen (ADR 0071).
  app.setPath('userData', join(app.getPath('appData'), 'ECAD Studio'));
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
      if (selfTestTarget !== null) return;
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
// Absturzabbilder bleiben lokal, nichts wird versendet (ADR 0074). Nicht im Selbsttest: Der Hilfsprozess hielte
// dessen Ordner offen.
const crashDumpDir = join(userDataDir, 'Crashpad');
if (selfTestTarget === null) {
  app.setPath('crashDumps', crashDumpDir);
  // Nur E2E (nicht paketiert): Adresse eines Testservers, der nie angesprochen werden darf. Playwright schaltet die
  // Absturzabbilder ab; dafür wieder an.
  const probeUrl = app.isPackaged ? undefined : process.env['ECAD_E2E_CRASH_URL'];
  if (probeUrl !== undefined) app.commandLine.removeSwitch('disable-breakpad');
  crashReporter.start({
    uploadToServer: false,
    ...(probeUrl === undefined ? {} : { submitURL: probeUrl }),
  });
}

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

// Schemata der Oberfläche (ADR 0072) und der Plugin-Sandbox (ADR 0068); einmal, vor `ready`.
registerSchemes();
disableUnusedGraphics();
// Die Auslieferung lässt sich nicht fernsteuern (M12 N1). Die Testfassung ist nicht paketiert und behält beides.
if (app.isPackaged) {
  app.commandLine.removeSwitch('remote-debugging-port');
  app.commandLine.removeSwitch('remote-debugging-pipe');
}
if (isBackgroundRun()) {
  keepHiddenWindowsRunning();
  cancelNativeDialogs(logger);
}

// Projektdateien aus Aufrufzeile, zweiter Instanz und `open-file`; sie warten, bis die Oberfläche bereit ist.
const openQueue = createOpenQueue((cause) => {
  logger.error('could not open requested project', { cause });
});
/** Holt das Hauptfenster nach vorn; bis `start` es erzeugt hat, ohne Wirkung. */
let focusMainWindow = (): void => undefined;

if (selfTestTarget === null && !app.requestSingleInstanceLock()) {
  logger.info('second instance, quitting');
  app.quit();
} else {
  if (selfTestTarget === null) {
    openQueue.add(projectPathFromArgv(process.argv, process.cwd()));
    app.on('second-instance', (_event, argv, workingDirectory) => {
      focusMainWindow();
      openQueue.add(projectPathFromArgv(argv, workingDirectory));
    });
    app.on('will-finish-launching', () => {
      app.on('open-file', (event, path) => {
        event.preventDefault();
        openQueue.add(acceptProjectPath(path, process.cwd()));
      });
    });
  }
  void start();
}

async function start(): Promise<void> {
  await app.whenReady();
  logger.info('app starting', { version: app.getVersion(), userDataDir, isDev });
  if (selfTestTarget === null) {
    pruneCrashDumps(crashDumpDir, logger);
    removeOldSelfTestDirs(tmpdir(), logger);
  }

  const appFiles = listAppFiles(join(import.meta.dirname, '../renderer'));
  const preloadPath = join(import.meta.dirname, '../preload/index.cjs');
  const trust = { devServerUrl };

  hardenSession(session.defaultSession, devServerUrl, logger);
  // Nur die Standardsitzung bedient `app://`, die Sandbox-Sitzungen nicht.
  session.defaultSession.protocol.handle(AppScheme, createAppProtocolHandler(appFiles));

  const settings = createSettingsStore(join(userDataDir, 'settings.json'), logger);
  const i18n = createMainI18n(settings.get().language);
  mainI18n = i18n;
  const workDir = join(userDataDir, 'working');
  // Vor dem ersten Anlegen merken: Nur diese Sitzungen darf das Aufräumen anfassen.
  const earlierSessions = sessionIdsIn(workDir);
  const { store, articleStore } = createComposition({
    workDir,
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
      uiZoom: settings.get().uiZoom,
      autoConnect: settings.get().autoConnect,
      actions: {
        openManual: () => {
          manual.open(null);
        },
        openTutorial: () => {
          manual.open(TutorialTopic);
        },
        openLogs: () => void help.openLogs(),
        saveDiagnostics: () => void help.saveDiagnostics(),
        showLicenses: () => void help.showLicenses(),
        showAbout: () => void help.showAbout(),
        setUiZoom: (level) => {
          const updated = settings.setUiZoom(level);
          applyZoom();
          refreshMenu();
          win?.webContents.send(IpcEventChannels.settingsChanged, updated);
        },
        setAutoConnect: (enabled) => {
          changeAutoConnect(enabled);
        },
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
  const applyZoom = (): void => {
    win?.webContents.setZoomFactor(settings.get().uiZoom / 100);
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
  // Bilder des offenen Projekts; `controller` entsteht weiter unten, gebraucht wird er erst bei Anfragen.
  const images = createImageService({
    dialogs,
    io,
    controller: {
      getSessionId: () => controller.getSessionId(),
      putImages: (assets, sessionId) => controller.putImages(assets, sessionId),
      getImages: (hashes) => controller.getImages(hashes),
    },
    logger: logger.child('images'),
  });
  const titleBlockFiles = createTitleBlockFiles({
    dialogs,
    images,
    logger: logger.child('title-block'),
  });
  const reportFiles = createReportFiles({
    dialogs,
    io,
    loadFont,
    images: (hashes) => images.available(hashes),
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
  const createSandbox = createElectronSandbox({
    preloadPath: join(import.meta.dirname, '../preload/plugin-sandbox.cjs'),
    hostSource,
    logger: logger.child('sandbox'),
  });
  const sandboxes = createSandboxManager({
    createSandbox,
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
    images: (hashes) => images.available(hashes),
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

  const changeAutoConnect = (autoConnect: boolean) => {
    const updated = settings.setAutoConnect(autoConnect);
    refreshMenu();
    win?.webContents.send(IpcEventChannels.settingsChanged, updated);
    return updated;
  };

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
    'settings:set-auto-connect': (request) => Promise.resolve(ok(changeAutoConnect(request))),
    'settings:set-tour-seen': () => Promise.resolve(ok(settings.setTourSeen())),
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
    'article-library:suggest': (request) =>
      Promise.resolve(articleLibrary.suggest(request.required)),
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

  // E2E im Hintergrund (unsichtbar, ohne Fokus); in der paketierten App wirkungslos.
  const background = isBackgroundRun();
  const deliveryDialogs = createDeliveryDialogs(() => win, i18n);
  const manual = createManualWindow({
    available: appFiles.has('/manual.html'),
    showMissing: () =>
      deliveryDialogs.showMessage(
        i18n.t('delivery.manual.title'),
        i18n.t('delivery.manual.missing'),
      ),
    title: () => i18n.t('delivery.manual.title'),
    background,
    logger: logger.child('manual'),
  });
  const help = createHelpActions({
    getWindow: () => win,
    i18n,
    dialogs: deliveryDialogs,
    getSnapshot: () => controller.getSnapshot(),
    logDir: join(userDataDir, 'logs'),
    crashDumpDir,
    licenseDir: join(import.meta.dirname, '../renderer/licenses'),
    background,
    logger: logger.child('help'),
  });

  const electronPrint = createElectronPrintBackend({
    listContents: () => (win === null || win.isDestroyed() ? null : win.webContents),
    loadFont,
    suppressPrinting: background,
    logger: logger.child('print'),
  });
  // Nur E2E (nicht paketiert): Der Test ersetzt den Druckweg, nichts geht an einen Drucker.
  const printBackend = (): PrintBackend =>
    (app.isPackaged
      ? undefined
      : (globalThis as { ecadPrintBackend?: PrintBackend }).ecadPrintBackend) ?? electronPrint;
  const printJobs = createPrintJobs({
    backend: printBackend,
    dialogs,
    io,
    images: (hashes) => images.available(hashes),
    logger: logger.child('print'),
  });
  const libraries = createLibraryStore({
    dir: join(userDataDir, 'symbol-libraries'),
    io,
    dialogs,
    trash: (path) => shell.trashItem(path),
    logger: logger.child('libraries'),
  });
  const drafts = createMacroDraftStore({
    macroDir: join(userDataDir, 'macros'),
    io,
    logger: logger.child('macro-drafts'),
  });

  registerIpc({
    ipcMain,
    deliveryHandlers: {
      'help:open-manual': (request) => {
        manual.open(request.topic);
        return Promise.resolve(ok(null));
      },
    },
    deliveryValidators: deliveryRequestValidators,
    outputHandlers: createOutputHandlers({ images, print: printJobs, libraries, drafts }),
    outputValidators: outputRequestValidators,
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
    target: { devServerUrl },
    title: i18n.t('app.title'),
    logger,
    background,
    hidden: selfTestTarget !== null,
  });
  abortExportsWithRenderer(win.webContents, {
    abortAll: async () => {
      await Promise.all([exportJobs.abortAll(), printJobs.abortAll()]);
    },
  });
  // Neuladen oder Absturz des Fensters: Niemand beantwortet mehr die Anfragen der Sandboxen.
  win.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) sandboxes.stopAll();
  });
  const handleRendererCrash = createRendererCrashHandler({
    dialogs: deliveryDialogs,
    reload: () => {
      editorState = null;
      refreshMenu();
      win?.webContents.reload();
    },
    // Ohne Schließen: Die Arbeitskopie bleibt liegen und wird beim nächsten Start angeboten.
    exit: () => {
      app.exit(0);
    },
    logger,
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    sandboxes.stopAll();
    if (selfTestTarget !== null || allowQuit) return;
    pruneCrashDumps(crashDumpDir, logger);
    handleRendererCrash(details.reason);
  });
  // Chromium merkt sich den Zoom je Herkunft; die Einstellung gilt nach jedem Laden.
  win.webContents.on('did-finish-load', applyZoom);
  win.on('close', (event) => {
    if (allowQuit) return;
    event.preventDefault();
    void guardedQuit();
  });
  win.on('closed', () => {
    win = null;
    // Sonst hielten die unsichtbaren Sandbox-Fenster die App am Leben (`window-all-closed`).
    sandboxes.stopAll();
    manual.close();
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
  focusMainWindow = () => {
    if (win === null || background) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  };
  app.on('will-quit', () => {
    sandboxes.stopAll();
  });
  app.on('window-all-closed', () => {
    app.quit();
  });

  if (selfTestTarget === null) {
    // Nur E2E (nicht paketiert): erst weitermachen, wenn der Test die nativen Dialoge ersetzt hat.
    const gate =
      !app.isPackaged && process.env['ECAD_E2E_STARTUP_GATE'] === '1'
        ? new Promise<void>((resolve) => {
            (globalThis as { ecadStartupContinue?: () => void }).ecadStartupContinue = resolve;
          })
        : Promise.resolve();
    win.webContents.once('did-finish-load', () => {
      logger.info('gpu status', { ...app.getGPUFeatureStatus() });
      // Erst die Wiederherstellung (ADR 0073), dann das Öffnen aus der Aufrufzeile.
      void gate
        .then(() =>
          offerRecovery({
            store,
            recover: (sessionId) => controller.recover(sessionId),
            dialogs: deliveryDialogs,
            offers: createRecoveryOffers({ workDir, logger: logger.child('recovery') }),
            workDir,
            logger: logger.child('recovery'),
          }),
        )
        // Aufgeräumt wird erst nach dem Angebot (ADR 0073, Nachtrag).
        .then((recoverable) => {
          cleanupOrphanedWorkingCopies({
            workDir,
            logger: logger.child('db'),
            candidates: earlierSessions,
            recoverable,
          });
        })
        .catch((cause: unknown) => {
          logger.error('recovery offer failed', { cause });
        })
        .finally(() => {
          openQueue.start((path) => controller.openPath(path));
        });
    });
  }

  if (selfTestTarget !== null) {
    const report = await runSelfTest(
      createSelfTestProbes({
        packaged: app.isPackaged,
        execPath: process.execPath,
        workDir: userDataDir,
        window: win,
        session: session.defaultSession,
        files: appFiles,
        store,
        io,
        loadFont,
        translate: (key) => i18n.t(key),
        createSandbox,
        hullSource,
        printBackend: electronPrint,
        logger: logger.child('self-test'),
      }),
      app.getVersion(),
    );
    let code = report.ok ? 0 : 1;
    try {
      writeFileSync(selfTestTarget, `${JSON.stringify(report, null, 2)}\n`);
    } catch (cause) {
      logger.error('self test report not written', { cause });
      code = 1;
    }
    allowQuit = true;
    await io.dispose();
    try {
      // Was Chromium noch offen hält, bleibt im Temp-Ordner liegen.
      rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Kein Fehler des Selbsttests.
    }
    app.exit(code);
  }
}
