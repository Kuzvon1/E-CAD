import type { EcadResult } from './errors';
import type { EcadAsyncResult } from './persistence';
import type { EcadRendererApiM11 } from './extensionIpc';
import type { ProjectDocumentSession } from './documentPersistence';

/**
 * Auslieferung M12 (ADR 0071 bis 0074, 0076, 0080). Regeln aus ipc.ts gelten: strenge Prüfung in Main, Pfade nur aus
 * Main, Antworten als `EcadResult`.
 *
 * Integrationsliste, genau in diesem Umfang (docs/plans/M12.md):
 * T1 (core-engine): qualityIpc.ts – `QualityWorkerTaskMap.packState.input` wird `PackStateInput`;
 *   `ProjectDocumentStore` der db erfüllt zusätzlich `ProjectRecoveryStore`,
 *   `ProjectDocumentSession` zusätzlich `WorkCopyAccess`.
 * T4 (import-export, Main): ipc.ts – `AppSettings` erweitert `AppSettingsExtensionM12`; `global.d.ts` und Preload auf
 *   `EcadRendererApiM12`; documentIpc.ts – `EditorMenuCommands` um `...DeliveryMenuCommands`.
 * T5 (reports-bom): ruleCheck.ts – `RuleCodes` um `...CabinetMaterialRuleCodes` (cabinetMaterial.ts).
 * Jeweils am Ende. Keine neue Entität, keine Migration, kein neuer Dateistand.
 */

// --- Wiederherstellung (ADR 0073) -------------------------------------------------------------------

/**
 * Begleitdatei `<workDir>/<sessionId>.session.json`, atomar geschrieben beim Anlegen der Sitzung, nach dem Speichern
 * und wenn sich `dirty` ändert. Fehlt sie oder ist sie unlesbar, gilt die Kopie als geändert und ohne Dateipfad.
 */
export interface WorkCopyDescriptor {
  readonly formatVersion: 1;
  readonly sessionId: string;
  readonly filePath: string | null;
  /** Stand der Originaldatei beim letzten Abgleich; danach geändert → Rückfrage beim Speichern wie sonst. */
  readonly knownStat: { readonly mtimeMs: number; readonly size: number } | null;
  readonly dirty: boolean;
  /** Offene Sicherungskopie einer Migration (ADR 0003): darf durch einen Absturz nicht verloren gehen. */
  readonly pendingBackup: { readonly fromVersion: number; readonly sourcePath: string } | null;
}

export interface RecoverableProject {
  readonly sessionId: string;
  /** Projektname aus der Arbeitskopie; `null` = Kopie nicht lesbar. */
  readonly projectName: string | null;
  /** Nur zur Anzeige in Main. */
  readonly filePath: string | null;
  /** ISO-Zeit der jüngsten Datei der Sitzung (samt `-wal`). */
  readonly lastModified: string;
}

/** Erweiterung des Stores in `@ecad/db`. */
export interface ProjectRecoveryStore {
  /** Verwaiste Kopien mit ungespeicherten Änderungen, jüngste zuerst. Verändert nichts. */
  listRecoverable(): EcadAsyncResult<readonly RecoverableProject[]>;
  /**
   * Übernimmt die Kopie als Sitzung: gleicher Dateipfad, `isDirty() === true`. Die Kopie wird vorher geprüft wie eine
   * fremde Datei. Bei Fehlern bleibt sie liegen.
   */
  recover(sessionId: string): EcadAsyncResult<ProjectDocumentSession>;
  /** Löscht die Dateien genau dieser Sitzung. */
  discardRecoverable(sessionId: string): EcadAsyncResult<null>;
}

// --- Stand im Worker packen (ADR 0076) --------------------------------------------------------------

/** Der Worker liest die Arbeitskopie selbst, nur lesend und in einer Lesetransaktion. Main liest nichts mehr vor. */
export interface PackStateInput {
  readonly workCopyPath: string;
  readonly documentVersion: number;
}

export interface WorkCopyAccess {
  /** Führt `read` aus, während keine Änderung geschrieben wird; der Pfad gilt nur bis zum Ende von `read`. */
  withWorkCopy<T>(read: (workCopyPath: string) => EcadAsyncResult<T>): EcadAsyncResult<T>;
}

// --- Diagnose und Selbsttest (ADR 0074) -------------------------------------------------------------

/**
 * Inhalt des Diagnosepakets (eine JSON-Datei). Positivliste: Was hier nicht steht, kommt nicht hinein, vor allem keine
 * Pfade, Dateinamen, Projekt- und Anwendernamen und keine Absturzabbilder.
 */
export interface DiagnosticsReport {
  readonly format: 'ecad-studio.diagnostics';
  readonly formatVersion: 1;
  readonly createdAt: string;
  readonly app: { readonly version: string; readonly packaged: boolean; readonly language: string };
  readonly system: {
    readonly platform: string;
    readonly release: string;
    readonly arch: string;
    readonly electron: string;
    readonly chromium: string;
    readonly memoryMb: number;
    readonly displays: readonly {
      readonly width: number;
      readonly height: number;
      readonly scaleFactor: number;
    }[];
    /** `app.getGPUFeatureStatus()`: zeigt, ob mit oder ohne Grafikkarte gezeichnet wird. */
    readonly gpu: Readonly<Record<string, string>>;
  };
  /** Nur Zahlen, keine Inhalte; `null` ohne offenes Projekt. */
  readonly project: {
    readonly pages: number;
    readonly objects: number;
    readonly devices: number;
  } | null;
  readonly crashDumps: readonly { readonly time: string; readonly bytes: number }[];
  readonly log: readonly DiagnosticsLogEntry[];
}

export interface DiagnosticsLogEntry {
  readonly time: string;
  readonly level: string;
  readonly scope: string;
  /** Nur Meldungen aus dem Quelltext von Main; Meldungen des Renderers werden durch `renderer` ersetzt. */
  readonly message: string;
  /** Fehlercode, sofern in `ErrorCodes` enthalten. */
  readonly code?: string;
  /** Stapel nur mit Funktionsname, Zeile und Spalte. */
  readonly frames?: readonly string[];
}

export const DiagnosticsLimits = {
  maxLogEntries: 2_000,
  maxFrames: 30,
  /** Absturzabbilder, die auf der Platte bleiben. */
  maxCrashDumps: 5,
} as const;

/** Prüfpunkte des Selbsttests in dieser Reihenfolge. */
export const SelfTestChecks = [
  'packaged',
  'fuses',
  'renderer',
  'database',
  'worker',
  'font',
  'pdf',
  'pluginSandbox',
  'manual',
  'licenses',
  'network',
  'print',
] as const;
export type SelfTestCheck = (typeof SelfTestChecks)[number];

/**
 * `ECAD Studio.exe --self-test=<Datei>`: unsichtbar, eigenes temporäres Benutzerverzeichnis, schreibt dieses Ergebnis
 * und endet mit 0 (alles bestanden) oder 1. Fasst Projekte und Einstellungen des Anwenders nicht an.
 */
export interface SelfTestReport {
  readonly format: 'ecad-studio.self-test';
  readonly version: string;
  readonly ok: boolean;
  readonly checks: readonly {
    readonly check: SelfTestCheck;
    readonly ok: boolean;
    readonly ms: number;
    readonly detail: string;
  }[];
}

// --- Einstellungen, Menü, IPC -----------------------------------------------------------------------

/** Zoom der Oberfläche in Prozent (`webContents.setZoomFactor`). */
export const UiZoomLevels = [80, 90, 100, 110, 125, 150, 175, 200] as const;
export type UiZoomLevel = (typeof UiZoomLevels)[number];

export interface AppSettingsExtensionM12 {
  readonly uiZoom: UiZoomLevel;
}

/** Vom Renderer ausgeführt. Handbuch, Diagnose, Lizenzen und Zoom erledigt Main selbst. */
export const DeliveryMenuCommands = ['showShortcuts', 'nextArea', 'previousArea'] as const;
export type DeliveryMenuCommand = (typeof DeliveryMenuCommands)[number];

/** Kapitelanker im Handbuch, z. B. `klemmen` oder `klemmen#bruecken`. */
export const ManualTopicPattern = '^[a-z0-9-]{1,64}(?:#[a-z0-9-]{1,64})?$';

export const DeliveryIpcInvokeChannels = {
  openManual: 'help:open-manual',
} as const;
export type DeliveryIpcInvokeChannel =
  (typeof DeliveryIpcInvokeChannels)[keyof typeof DeliveryIpcInvokeChannels];

export interface DeliveryIpcInvokeMap {
  /** Öffnet das Handbuchfenster oder holt es nach vorn; `null` = Inhaltsverzeichnis. */
  'help:open-manual': { request: { readonly topic: string | null }; response: null };
}

export type DeliveryIpcRequestValidators = {
  readonly [C in DeliveryIpcInvokeChannel]: (
    payload: unknown,
  ) => EcadResult<DeliveryIpcInvokeMap[C]['request']>;
};

export interface EcadHelpApi {
  openManual(
    request: DeliveryIpcInvokeMap['help:open-manual']['request'],
  ): Promise<EcadResult<null>>;
}

/** Renderer-API ab M12 (`window.ecad`, `global.d.ts`). */
export interface EcadRendererApiM12 extends EcadRendererApiM11 {
  readonly help: EcadHelpApi;
}
