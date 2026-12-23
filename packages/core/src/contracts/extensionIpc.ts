import type { EcadResult } from './errors';
import type { Unsubscribe } from './ipc';
import type { Macro, MacroLibraryListing } from './macro';
import type {
  PluginEndReason,
  PluginHostMessage,
  PluginManifest,
  PluginPermission,
  PluginSandboxMessage,
} from './plugin';
import type { EcadRendererApiM10 } from './qualityIpc';

/**
 * IPC-Erweiterung M11. Es gelten alle Regeln aus ipc.ts: strenge Prüfung in Main, Pfade nur aus Main-Dialogen,
 * Antworten als `EcadResult`. Das Sandbox-Fenster ist kein zulässiger Absender für diese Kanäle; es hat nur den
 * eigenen Kanal `PluginSandboxChannel`.
 */
export const ExtensionIpcInvokeChannels = {
  listMacros: 'macro:list',
  getMacro: 'macro:get',
  saveMacro: 'macro:save',
  deleteMacro: 'macro:delete',
  importMacros: 'macro:import',
  exportMacro: 'macro:export',
  listPlugins: 'plugin:list',
  installPlugin: 'plugin:install',
  setPluginEnabled: 'plugin:set-enabled',
  removePlugin: 'plugin:remove',
  startPlugin: 'plugin:start',
  sendToPlugin: 'plugin:send',
  stopPlugin: 'plugin:stop',
  savePluginTypes: 'plugin:save-types',
  listScripts: 'script:list',
  getScript: 'script:get',
  saveScript: 'script:save',
  deleteScript: 'script:delete',
} as const;
export type ExtensionIpcInvokeChannel =
  (typeof ExtensionIpcInvokeChannels)[keyof typeof ExtensionIpcInvokeChannels];

export const ExtensionIpcEventChannels = {
  pluginMessage: 'plugin:message',
  pluginEnded: 'plugin:ended',
} as const;

/** Einziger Kanal zwischen Sandbox-Fenster und Main. */
export const PluginSandboxChannel = 'plugin-sandbox:message' as const;

export interface PluginInfo {
  readonly manifest: PluginManifest;
  /** SHA-256 über Manifest und Code; die Zustimmung gilt nur für diesen Inhalt. */
  readonly checksum: string;
  readonly enabled: boolean;
  /** Dateien weichen von der bestätigten Prüfsumme ab: startet nicht, bis neu installiert. */
  readonly changed: boolean;
}

/** Skript des Anwenders, `<userData>/scripts/<id>.json`. */
export interface UserScript {
  /** UUID. */
  readonly id: string;
  readonly name: string;
  readonly code: string;
  /** Vom Anwender je Skript gesetzt; Vorgabe nur `document:read`. */
  readonly permissions: readonly PluginPermission[];
}

export interface PluginInstance {
  readonly instanceId: string;
  readonly permissions: readonly PluginPermission[];
}

export interface ExtensionIpcInvokeMap {
  'macro:list': { request: undefined; response: MacroLibraryListing };
  'macro:get': { request: { readonly id: string }; response: Macro };
  /** Anlegen oder ersetzen (gleiche ID). */
  'macro:save': { request: { readonly macro: Macro }; response: null };
  /** In den Papierkorb des Betriebssystems. */
  'macro:delete': { request: { readonly id: string }; response: null };
  /** Mehrfachauswahl; gleiche ID → Main fragt: ersetzen, als Kopie, überspringen. */
  'macro:import': {
    request: undefined;
    response: {
      readonly importedIds: readonly string[];
      readonly skipped: readonly { readonly fileName: string; readonly reason: string }[];
      readonly strippedFields: boolean;
    };
  };
  'macro:export': { request: { readonly id: string }; response: null };
  'plugin:list': { request: undefined; response: readonly PluginInfo[] };
  /** Datei `plugin.json` wählen, prüfen, Zustimmung im NATIVEN Dialog mit Rechten im Klartext, dann kopieren. */
  'plugin:install': { request: undefined; response: PluginInfo };
  'plugin:set-enabled': {
    request: { readonly id: string; readonly enabled: boolean };
    response: PluginInfo;
  };
  'plugin:remove': { request: { readonly id: string }; response: null };
  /** Startet eine Sandbox. Skripte laufen mit dem GESPEICHERTEN Inhalt. */
  'plugin:start': {
    request: { readonly source: 'plugin' | 'script'; readonly id: string };
    response: PluginInstance;
  };
  'plugin:send': {
    request: { readonly instanceId: string; readonly message: PluginHostMessage };
    response: null;
  };
  'plugin:stop': { request: { readonly instanceId: string }; response: null };
  /** `ecad-plugin.d.ts` über den Speichern-Dialog. */
  'plugin:save-types': { request: undefined; response: null };
  'script:list': { request: undefined; response: readonly Omit<UserScript, 'code'>[] };
  'script:get': { request: { readonly id: string }; response: UserScript };
  'script:save': { request: { readonly script: UserScript }; response: null };
  'script:delete': { request: { readonly id: string }; response: null };
}

export interface ExtensionIpcEventMap {
  'plugin:message': { readonly instanceId: string; readonly message: PluginSandboxMessage };
  'plugin:ended': { readonly instanceId: string; readonly reason: PluginEndReason };
}

export type ExtensionIpcRequest<C extends ExtensionIpcInvokeChannel> =
  ExtensionIpcInvokeMap[C]['request'];
export type ExtensionIpcResponse<C extends ExtensionIpcInvokeChannel> = EcadResult<
  ExtensionIpcInvokeMap[C]['response']
>;
export type ExtensionIpcRequestValidators = {
  readonly [C in ExtensionIpcInvokeChannel]: (
    payload: unknown,
  ) => EcadResult<ExtensionIpcRequest<C>>;
};

/** Eine Methode je Kanal, benannt wie in `ExtensionIpcInvokeChannels`, dazu die beiden Ereignisse. */
export type EcadExtensionApi = {
  readonly [K in keyof typeof ExtensionIpcInvokeChannels]: (
    request: ExtensionIpcRequest<(typeof ExtensionIpcInvokeChannels)[K]>,
  ) => Promise<ExtensionIpcResponse<(typeof ExtensionIpcInvokeChannels)[K]>>;
} & {
  onPluginMessage(listener: (event: ExtensionIpcEventMap['plugin:message']) => void): Unsubscribe;
  onPluginEnded(listener: (event: ExtensionIpcEventMap['plugin:ended']) => void): Unsubscribe;
};

/** Renderer-API ab M11 (`window.ecad`, `global.d.ts`). */
export interface EcadRendererApiM11 extends EcadRendererApiM10 {
  readonly extensions: EcadExtensionApi;
}

/** Neue Aufgabe des Workers: fremdes JSON lesen und über core `validateMacroFile` prüfen. */
export interface ExtensionWorkerTaskMap {
  readMacro: {
    input: { readonly bytes: Uint8Array; readonly unknownFields: 'reject' | 'strip' };
    output: { readonly macro: Macro; readonly strippedFields: readonly string[] };
  };
}
