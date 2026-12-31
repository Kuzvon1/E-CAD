import { DrawingAidsIpcChannels, type AppSettingsExtensionM13 } from './drawingAids';
import { TourIpcChannels, type AppSettingsExtensionTour } from './tour';
import type { AppSettingsExtensionM6 } from './articleIpc';
import type { EcadResult } from './errors';
import type { LogContext, LogLevel } from './logger';
import type { MigrationReport } from './migration';
import type { Language, ProjectInfo, ProjectInfoPatch } from './project';
import type { AppSettingsExtensionM10 } from './qualityIpc';
import type { AppSettingsExtensionM12 } from './delivery';

/**
 * IPC-Contract zwischen Electron-Main und Renderer (über Preload, contextBridge).
 *
 * Sicherheitsregeln (docs/adr/0004-electron-build-und-sicherheit.md):
 * - Der Renderer ist nicht vertrauenswürdig. Main validiert JEDEN Payload zur Laufzeit
 *   (siehe `IpcRequestValidators`) und prüft den Absender (`event.senderFrame`, nur eigene App-URL).
 * - Der Renderer übergibt NIE Dateipfade. Dateiauswahl erfolgt ausschließlich in Main
 *   (native Dialoge). Damit kann ein kompromittierter Renderer keine beliebigen Dateien lesen/schreiben.
 * - Alle Payloads sind structured-clone-fähig (keine Funktionen, Klassen, Errors).
 * - Antworten sind immer `EcadResult<T>`; Main wirft nie über IPC.
 *
 * Abläufe mit Rückfragen (ungespeicherte Änderungen, Überschreiben, externe Änderung) laufen
 * vollständig in Main mit nativen Dialogen. Der Renderer erfährt das Ergebnis über die Antwort
 * bzw. das Event `project:state-changed`. Abbruch durch Anwender → Fehlercode `CANCELLED`.
 */

/** Kanäle für Request/Response (`ipcRenderer.invoke` / `ipcMain.handle`). */
export const IpcInvokeChannels = {
  projectGetState: 'project:get-state',
  projectNew: 'project:new',
  projectOpen: 'project:open',
  projectSave: 'project:save',
  projectSaveAs: 'project:save-as',
  projectClose: 'project:close',
  projectUpdateInfo: 'project:update-info',
  settingsGet: 'settings:get',
  settingsSetLanguage: 'settings:set-language',
  // M13 (Integration nach drawingAids.ts)
  settingsSetAutoConnect: DrawingAidsIpcChannels.setAutoConnect,
  settingsSetTourSeen: TourIpcChannels.setSeen,
} as const;

/** Kanäle Renderer → Main ohne Antwort (`ipcRenderer.send` / `ipcMain.on`). */
export const IpcSendChannels = {
  logWrite: 'log:write',
} as const;

/** Events Main → Renderer (`webContents.send` / `ipcRenderer.on`). */
export const IpcEventChannels = {
  projectStateChanged: 'project:state-changed',
  settingsChanged: 'settings:changed',
} as const;

export type IpcInvokeChannel = (typeof IpcInvokeChannels)[keyof typeof IpcInvokeChannels];
export type IpcSendChannel = (typeof IpcSendChannels)[keyof typeof IpcSendChannels];
export type IpcEventChannel = (typeof IpcEventChannels)[keyof typeof IpcEventChannels];

// ---------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------

/** Leerer Payload. Main akzeptiert `undefined` oder `{}`; alles andere ist VALIDATION_FAILED. */
export type EmptyPayload = Readonly<Record<string, never>> | undefined;

/** Zustand des aktuell geöffneten Projekts, wie ihn der Renderer sieht. */
export type ProjectState =
  | { readonly status: 'none' }
  | {
      readonly status: 'open';
      readonly info: ProjectInfo;
      /** Absoluter Pfad oder `null` (noch nie gespeichert). Nur zur Anzeige. */
      readonly filePath: string | null;
      /** Dateiname mit Endung (z. B. 'Anlage 1.ecad') oder `null`. Für Titelleiste. */
      readonly fileName: string | null;
      readonly isDirty: boolean;
      readonly schemaVersion: number;
      /** Migration beim letzten Öffnen, für einen einmaligen Hinweis in der UI; sonst `null`. */
      readonly lastMigration: MigrationReport | null;
    };

export interface NewProjectRequest {
  /** Optionaler Name; fehlt er, setzt Main den übersetzten Standardnamen (`project.defaultName`). */
  readonly name?: string;
}

export interface AppSettings
  extends
    AppSettingsExtensionM6,
    AppSettingsExtensionM10,
    AppSettingsExtensionM12,
    AppSettingsExtensionM13,
    AppSettingsExtensionTour {
  readonly language: Language;
}

export interface SetLanguageRequest {
  readonly language: Language;
}

/** Logeintrag aus dem Renderer. Main ergänzt Zeit und Scope 'renderer'. */
export interface RendererLogRequest {
  readonly level: LogLevel;
  /** Max. `IpcLimits.logMessageMaxLength` Zeichen. */
  readonly message: string;
  /** JSON-serialisiert max. `IpcLimits.logContextMaxBytes`. */
  readonly context?: LogContext;
}

export const IpcLimits = {
  logMessageMaxLength: 2000,
  logContextMaxBytes: 8192,
  /** Renderer-Logs pro Sekunde; darüber verwirft Main und loggt eine Warnung. */
  logRatePerSecond: 50,
} as const;

// ---------------------------------------------------------------------------
// Kanal → Typ-Zuordnung
// ---------------------------------------------------------------------------

export interface IpcInvokeMap {
  'project:get-state': { request: EmptyPayload; response: ProjectState };
  /** Fragt bei ungespeicherten Änderungen nach (Speichern/Nicht speichern/Abbrechen). */
  'project:new': { request: NewProjectRequest | undefined; response: ProjectState };
  /** Fragt ggf. nach ungespeicherten Änderungen, zeigt dann den Öffnen-Dialog (Filter *.ecad). */
  'project:open': { request: EmptyPayload; response: ProjectState };
  /** Ohne Dateipfad verhält sich Speichern wie Speichern unter. */
  'project:save': { request: EmptyPayload; response: ProjectState };
  'project:save-as': { request: EmptyPayload; response: ProjectState };
  /** Fragt ggf. nach ungespeicherten Änderungen. Danach status 'none'. */
  'project:close': { request: EmptyPayload; response: ProjectState };
  'project:update-info': { request: ProjectInfoPatch; response: ProjectState };
  'settings:get': { request: EmptyPayload; response: AppSettings };
  'settings:set-language': { request: SetLanguageRequest; response: AppSettings };
  'settings:set-auto-connect': { request: boolean; response: AppSettings };
  'settings:set-tour-seen': { request: EmptyPayload; response: AppSettings };
}

export interface IpcSendMap {
  'log:write': RendererLogRequest;
}

export interface IpcEventMap {
  'project:state-changed': ProjectState;
  'settings:changed': AppSettings;
}

export type IpcRequest<C extends IpcInvokeChannel> = IpcInvokeMap[C]['request'];
export type IpcResponse<C extends IpcInvokeChannel> = EcadResult<IpcInvokeMap[C]['response']>;

/**
 * Laufzeitvalidierung in Main: pro Kanal eine Funktion `unknown → EcadResult<Request>`.
 * Die Implementierung (apps/desktop/src/main/ipc) MUSS diesen Typ erfüllen, damit kein Kanal
 * ohne Validierung registriert werden kann. Fehler → Code `VALIDATION_FAILED`.
 * Unbekannte Zusatzfelder werden abgelehnt (strikt), Strings werden auf Limits geprüft.
 */
export type IpcRequestValidators = {
  readonly [C in IpcInvokeChannel]: (payload: unknown) => EcadResult<IpcRequest<C>>;
};

export type IpcSendValidators = {
  readonly [C in IpcSendChannel]: (payload: unknown) => EcadResult<IpcSendMap[C]>;
};

// ---------------------------------------------------------------------------
// API im Renderer (vom Preload per contextBridge als `window.ecad` bereitgestellt)
// ---------------------------------------------------------------------------

/** Abmeldefunktion für Event-Listener. */
export type Unsubscribe = () => void;

export interface EcadProjectApi {
  getState(): Promise<IpcResponse<'project:get-state'>>;
  newProject(request?: NewProjectRequest): Promise<IpcResponse<'project:new'>>;
  open(): Promise<IpcResponse<'project:open'>>;
  save(): Promise<IpcResponse<'project:save'>>;
  saveAs(): Promise<IpcResponse<'project:save-as'>>;
  close(): Promise<IpcResponse<'project:close'>>;
  updateInfo(patch: ProjectInfoPatch): Promise<IpcResponse<'project:update-info'>>;
  onStateChanged(listener: (state: ProjectState) => void): Unsubscribe;
}

export interface EcadSettingsApi {
  get(): Promise<IpcResponse<'settings:get'>>;
  setLanguage(language: Language): Promise<IpcResponse<'settings:set-language'>>;
  /** M13: „Automatisch verbinden“ (Knopf der Werkzeugleiste). */
  setAutoConnect(enabled: boolean): Promise<IpcResponse<'settings:set-auto-connect'>>;
  /** Führung beendet oder übersprungen: Sie erscheint nicht mehr von selbst. */
  setTourSeen(): Promise<IpcResponse<'settings:set-tour-seen'>>;
  onChanged(listener: (settings: AppSettings) => void): Unsubscribe;
}

export interface EcadLogApi {
  write(level: LogLevel, message: string, context?: LogContext): void;
}

/** Gesamte Renderer-API. Der Preload exponiert genau dieses Objekt (eingefroren) als `window.ecad`. */
export interface EcadApi {
  readonly project: EcadProjectApi;
  readonly settings: EcadSettingsApi;
  readonly log: EcadLogApi;
}

/** Name des globalen Objekts im Renderer. */
export const RendererApiKey = 'ecad' as const;
