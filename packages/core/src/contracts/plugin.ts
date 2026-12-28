import type { SymbolLibraryFile } from './symbol';
import type { Command, DocumentState } from './commands';
import type { EntityId } from './document';
import type { EcadResult } from './errors';
import type { Macro, MacroSummary } from './macro';
import type {
  PluginEditResult,
  PluginErrorName,
  PluginOperation,
  PluginQueryResult,
  PluginRecordKind,
  PluginRecords,
} from './pluginApi';

/**
 * Plugins und Skripte: Manifest, Sandbox-Protokoll, Auswertung in core (M11).
 * Entscheidungen: docs/adr/0068-plugin-sandbox.md, 0069-plugin-api-und-skripte.md.
 */

/** Rechte. `document:write` schließt Lesen nicht ein; beides wird einzeln genannt und bestätigt. */
export const PluginPermissions = ['document:read', 'document:write'] as const;
export type PluginPermission = (typeof PluginPermissions)[number];

export const PluginManifestFileName = 'plugin.json';

/** `plugin.json`. Unbekannte Felder werden abgelehnt: Ein Recht darf nie überlesen werden. */
export interface PluginManifest {
  readonly formatVersion: 1;
  /** `^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){0,7}$`, zugleich Ordnername. */
  readonly id: string;
  /** SemVer. */
  readonly version: string;
  /** Benötigte API; gleiche Hauptversion und höchstens die vorhandene Nebenversion. */
  readonly apiVersion: string;
  readonly name: string;
  readonly description: string;
  readonly author: string;
  readonly permissions: readonly PluginPermission[];
  /** Einträge im Fenster „Erweiterungen“. */
  readonly commands: readonly { readonly id: string; readonly title: string }[];
}

export const PluginLimits = {
  manifestMaxBytes: 64 * 1024,
  /** Genau eine Skriptdatei `main.js`, klassisches Skript ohne Importe. */
  codeMaxBytes: 2 * 1024 * 1024,
  maxPlugins: 100,
  maxScripts: 1_000,
  maxCommands: 50,
  textMaxLength: 500,
  /** Gleichzeitig laufende Sandboxen. */
  maxInstances: 4,
  startTimeoutMs: 10_000,
  /** Ohne Nachricht aus der Sandbox während eines Laufs; Wartezeit auf den Anwender zählt nicht. */
  silenceTimeoutMs: 60_000,
  runTimeoutMs: 10 * 60_000,
  /** Arbeitsspeicher des Sandbox-Prozesses, alle `memoryPollMs` geprüft; kurz darüber hinaus ist möglich. */
  maxMemoryBytes: 512 * 1024 * 1024,
  memoryPollMs: 100,
  idleMs: 60_000,
  maxMessageBytes: 4 * 1024 * 1024,
  maxResponseBytes: 32 * 1024 * 1024,
  maxMessagesPerSecond: 2_000,
  maxPendingRequests: 32,
  maxQueryRecords: 20_000,
  maxOperationsPerEdit: 20_000,
  /** Schützt den Undo-Stapel (500 Schritte). */
  maxEditsPerRun: 20,
  maxTableRows: 20_000,
  maxTableColumns: 50,
  maxFormFields: 30,
  maxLogLines: 2_000,
} as const;

// ---------------------------------------------------------------------------
// Protokoll Sandbox ↔ App. Jede Nachricht AUS der Sandbox gilt als feindlich.
// ---------------------------------------------------------------------------

/** Recht je Methode; `null` = ohne Recht. Geprüft in Main UND im Renderer. */
export const PluginMethodPermissions = {
  'project.get': 'document:read',
  'document.query': 'document:read',
  'document.selection': 'document:read',
  'document.edit': 'document:write',
  'macros.list': 'document:read',
  'ui.showMessage': null,
  'ui.showTable': null,
  'ui.askForm': null,
} as const satisfies Readonly<Record<string, PluginPermission | null>>;
export type PluginMethod = keyof typeof PluginMethodPermissions;

export type PluginSandboxMessage =
  | { readonly type: 'ready'; readonly commands: readonly string[] }
  | {
      readonly type: 'request';
      readonly id: number;
      readonly method: PluginMethod;
      readonly params: unknown;
    }
  | { readonly type: 'runDone'; readonly runId: number; readonly error: string | null }
  | { readonly type: 'log'; readonly text: string };

export type PluginHostMessage =
  | { readonly type: 'run'; readonly runId: number; readonly commandId: string }
  | {
      readonly type: 'response';
      readonly id: number;
      readonly result:
        | { readonly ok: true; readonly value: unknown }
        | { readonly ok: false; readonly name: PluginErrorName; readonly message: string };
    };

/** Form, Größe und Methode; `params` prüft die Auswertung. */
export type ValidatePluginSandboxMessage = (raw: unknown) => EcadResult<PluginSandboxMessage>;
export type ValidatePluginManifest = (raw: unknown) => EcadResult<PluginManifest>;

export const PluginEndReasons = [
  'stopped',
  'finished',
  'crashed',
  'memory',
  'timeout',
  'protocol',
] as const;
export type PluginEndReason = (typeof PluginEndReasons)[number];

// ---------------------------------------------------------------------------
// Auswertung in core (`packages/core/src/plugin/`), rein
// ---------------------------------------------------------------------------

/** Flache Datensätze statt Modellentitäten, damit sich das Modell ändern darf, ohne Plugins zu brechen. */
export type QueryPluginRecords = <K extends PluginRecordKind>(
  state: DocumentState,
  kind: K,
  options: { readonly offset: number; readonly limit: number; readonly revision: number },
) => PluginQueryResult<PluginRecords[K]>;

export type ValidatePluginOperations = (raw: unknown) => EcadResult<readonly PluginOperation[]>;

/**
 * EIN Command aus vorhandenen Commands: Jeder Schritt sieht das Ergebnis der vorigen, das Ergebnis ist ein
 * zusammengefasstes ChangeSet. Ausgeführt über `DocumentAdapter.execute`; dort gelten Freigabesperre und
 * Dokumentprüfung wie für jede andere Änderung. `created` ist nach dem Ausführen gefüllt.
 */
export type CreatePluginEditCommand = (input: {
  readonly label: string;
  readonly operations: readonly PluginOperation[];
  readonly macros: ReadonlyMap<string, Macro>;
  /** Für `insertMacro` (contracts/macro.ts `InsertMacroOptions.builtinLibraries`). */
  readonly builtinLibraries: readonly SymbolLibraryFile[];
}) => { readonly command: Command; created(): PluginEditResult['created'] };

/** Dienste, die der Renderer dem Vermittler (`renderer/plugins/broker.ts`) gibt. */
export interface PluginBrokerServices {
  readonly getSelection: () => readonly EntityId[];
  readonly listMacros: () => Promise<EcadResult<readonly MacroSummary[]>>;
  readonly getMacro: (id: string) => Promise<EcadResult<Macro>>;
}
