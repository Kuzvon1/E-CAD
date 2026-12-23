import type { EcadResult } from './errors';
import type { EcadRendererApiM9 } from './exchangeIpc';
import type { AppSettings } from './ipc';
import type { Language } from './project';
import type { ProjectJsonContent, ProjectJsonFile } from './projectJson';
import type { ArchivedState, ArchivedStateInfo } from './revision';
import type { RuleFile } from './ruleConfig';
import type { TranslationReadOutcome, TranslationTable } from './translation';

/**
 * IPC-Erweiterung M10. Es gelten alle Regeln aus ipc.ts: strenge Prüfung in Main, Pfade nur aus Main-Dialogen,
 * Antworten als `EcadResult`. Packen, Prüfsumme und Lesen fremder Dateien laufen im Worker (ADR 0055).
 */
export const QualityIpcInvokeChannels = {
  archiveState: 'revision:archive-state',
  loadState: 'revision:load-state',
  listStates: 'revision:list-states',
  deleteStates: 'revision:delete-states',
  saveHandoverCopy: 'exchange:save-copy',
  mergeOpen: 'merge:open',
  mergeLoadBase: 'merge:load-base',
  mergeAdoptStates: 'merge:adopt-states',
  mergeClose: 'merge:close',
  exportTranslations: 'translation:export',
  importTranslations: 'translation:import',
  exportRules: 'rules:export',
  importRules: 'rules:import',
  setUserName: 'settings:set-user-name',
} as const;
export type QualityIpcInvokeChannel =
  (typeof QualityIpcInvokeChannels)[keyof typeof QualityIpcInvokeChannels];

export interface MergeOpenResponse {
  /** Gültig bis `merge:close`, zum nächsten `merge:open` oder Projektwechsel. */
  readonly token: string;
  readonly fileName: string;
  readonly content: ProjectJsonContent;
  /** `projectId` stimmt überein; `null` beim JSON-Ordner (enthält keine). `false` → deutliche Rückfrage. */
  readonly sameProject: boolean | null;
  /** Stände, die Main laden kann: aus dem offenen Projekt oder aus der gewählten Datei. */
  readonly availableChecksums: readonly string[];
}

export interface QualityIpcInvokeMap {
  /**
   * Stand des offenen Projekts ablegen (Flush wie beim Speichern). Weicht die Revision der Sitzung von
   * `expectedRevision` ab → `REVISION_CONFLICT`, nichts abgelegt. Danach verweist der Renderer per Befehl darauf.
   */
  'revision:archive-state': {
    request: { readonly expectedRevision: number };
    response: ArchivedStateInfo;
  };
  'revision:load-state': {
    request: { readonly checksum: string };
    response: ProjectJsonContent;
  };
  'revision:list-states': { request: undefined; response: readonly ArchivedStateInfo[] };
  'revision:delete-states': { request: { readonly checksums: readonly string[] }; response: null };
  /** Der Austauschstand ist schon im Dokument. Dialog, dann `saveCopy`; nie über die offene Datei. */
  'exchange:save-copy': { request: { readonly suggestedName: string }; response: null };
  /** Fremde Datei nur lesen; sie wird nie verändert. Ältere Stände werden in einer Arbeitskopie umgesetzt. */
  'merge:open': {
    request: { readonly source: 'file' | 'jsonFolder' };
    response: MergeOpenResponse;
  };
  /** `checksum = null`: Ausgangsstand als Datei wählen. */
  'merge:load-base': {
    request: { readonly token: string; readonly checksum: string | null };
    response: ProjectJsonContent;
  };
  /**
   * Vor dem Befehl: Stand von `theirs` und verlangte Stände seiner Revisionen in das Projekt übernehmen. Liefert
   * die Prüfsumme für den Austauschstand `merged`. Fehlende Stände stehen in `missing` (Hinweis, kein Abbruch).
   */
  'merge:adopt-states': {
    request: { readonly token: string; readonly checksums: readonly string[] };
    response: { readonly theirsChecksum: string; readonly missing: readonly string[] };
  };
  'merge:close': { request: { readonly token: string }; response: null };
  'translation:export': {
    request: {
      readonly table: TranslationTable;
      readonly format: 'csv' | 'xlsx';
      readonly language: Language;
      readonly suggestedName: string;
    };
    response: null;
  };
  'translation:import': {
    request: undefined;
    response: { readonly fileName: string; readonly outcome: TranslationReadOutcome };
  };
  'rules:export': {
    request: { readonly file: RuleFile; readonly suggestedName: string };
    response: null;
  };
  'rules:import': {
    request: undefined;
    response: {
      readonly fileName: string;
      readonly file: RuleFile;
      readonly warnings: readonly string[];
    };
  };
  'settings:set-user-name': { request: { readonly userName: string }; response: AppSettings };
}

export type QualityIpcRequest<C extends QualityIpcInvokeChannel> =
  QualityIpcInvokeMap[C]['request'];
export type QualityIpcResponse<C extends QualityIpcInvokeChannel> = EcadResult<
  QualityIpcInvokeMap[C]['response']
>;
export type QualityIpcRequestValidators = {
  readonly [C in QualityIpcInvokeChannel]: (payload: unknown) => EcadResult<QualityIpcRequest<C>>;
};

/** Eine Methode je Kanal, benannt wie in `QualityIpcInvokeChannels`. */
export type EcadQualityApi = {
  readonly [K in keyof typeof QualityIpcInvokeChannels]: (
    request: QualityIpcRequest<(typeof QualityIpcInvokeChannels)[K]>,
  ) => Promise<QualityIpcResponse<(typeof QualityIpcInvokeChannels)[K]>>;
};

/** Renderer-API ab M10 (`window.ecad`, `global.d.ts`). */
export interface EcadRendererApiM10 extends EcadRendererApiM9 {
  readonly quality: EcadQualityApi;
}

/** Name für Revisionen und Rollen; Selbstauskunft, '' = nicht angegeben. Main schlägt nichts vor. */
export interface AppSettingsExtensionM10 {
  readonly userName: string;
}

/** Neue Aufgaben des Workers (Form wie `IoWorkerTaskMap`). */
export interface QualityWorkerTaskMap {
  packState: {
    input: ArchivedState;
    output: { readonly checksum: string; readonly packed: Uint8Array };
  };
  /** Prüft Prüfsumme und entpackte Größe, setzt ältere Stände um. */
  unpackState: {
    input: { readonly packed: Uint8Array; readonly checksum: string };
    output: ProjectJsonContent;
  };
  writeTranslations: {
    input: {
      readonly table: TranslationTable;
      readonly format: 'csv' | 'xlsx';
      readonly language: Language;
    };
    output: Uint8Array;
  };
  readTranslations: { input: { readonly bytes: Uint8Array }; output: TranslationReadOutcome };
}

/**
 * io `upgradeProjectContent`: rohes JSON (Ordner oder abgelegter Stand) schrittweise auf den aktuellen Stand
 * bringen, vor der Prüfung durch core. Je Migration ab 10 ein Schritt n → n + 1, eingefroren wie die Migration.
 * Ältester Stand: 9 (M9). Schritt 9 → 10: fünf leere Listen, vier Einstellungsgruppen mit Standardwerten.
 */
export type UpgradeProjectContent = (
  documentVersion: number,
  raw: Readonly<Record<string, unknown>>,
) => EcadResult<Readonly<Record<string, unknown>>>;

/** Ältester lesbarer Stand von JSON-Ordner und abgelegten Ständen. */
export const OldestProjectJsonDocumentVersion = 9;

/** Dateien unter `data/`, die in einem Ordner älteren Stands fehlen dürfen: genau die danach eingeführten. */
export type AllowedMissingFiles = (
  documentVersion: number,
  files: readonly ProjectJsonFile[],
) => readonly string[];
