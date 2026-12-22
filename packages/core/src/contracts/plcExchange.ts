import type { Command, DocumentState } from './commands';
import type { EcadResult } from './errors';
import type { CsvDialect } from './exportFormats';
import type { PlcAddress, PlcAddressStyle, PlcSignalType } from './plc';
import type { Language } from './project';

/**
 * Austausch der SPS-Belegung als CSV und AutomationML (M7). Entscheidung:
 * docs/adr/0042-sps-austausch-csv-automationml.md.
 *
 * - `PlcExchangeModel` ist das neutrale Bindeglied: core baut es aus dem Projekt und erzeugt daraus den
 *   Importbefehl; io schreibt und liest nur dieses Modell. Kein Herstellerformat.
 * - Abgleich beim Import über Namen (Station, vollständiges Kennzeichen, Kanal), nie über IDs.
 * - Roundtrip: `read(write(m))` ist gleich `m` (AML) bzw. `plcCsvScope(m)` (CSV).
 */

/** Kennzeichen in Teilen, Codes ohne Präfix von oben nach unten (wie `ParsedDeviceDesignation`). */
export interface PlcExchangeDesignation {
  readonly functionCodes: readonly string[];
  readonly locationCodes: readonly string[];
  readonly productCode: string;
}

export interface PlcExchangeChannel {
  readonly name: string;
  readonly signalType: PlcSignalType;
  readonly address: PlcAddress | null;
  readonly tagName: string;
  readonly comment: string;
  readonly signal: string;
  readonly terminals: readonly string[];
}

/** Fehlende optionale Felder kennt die Datei nicht; der Import lässt vorhandene Werte dann unverändert. */
export interface PlcExchangeModule {
  readonly designation: PlcExchangeDesignation;
  readonly description?: string | undefined;
  readonly typeLabel?: string | undefined;
  readonly rack: number;
  readonly slot: number;
  /** In Kanalreihenfolge. */
  readonly channels: readonly PlcExchangeChannel[];
}

export interface PlcExchangeStation {
  /** '' = Baugruppen ohne Station (höchstens eine solche Gruppe, zuletzt). */
  readonly name: string;
  readonly description?: string | undefined;
  /** Name der Steuerung oder `null`. */
  readonly controller: string | null;
  readonly modules: readonly PlcExchangeModule[];
}

export interface PlcExchangeNetwork {
  readonly name: string;
  readonly protocol: string;
  readonly description: string;
  readonly nodes: readonly {
    readonly designation: PlcExchangeDesignation;
    readonly address: string;
    readonly nodeName: string;
  }[];
}

export interface PlcExchangeModel {
  /** Reihenfolge wie `PlcAssignmentModel.moduleIds`; leere Stationen an ihrer Namensposition. */
  readonly stations: readonly PlcExchangeStation[];
  /** Fehlt bei CSV. Netzwerke nach Name, Teilnehmer nach Kennzeichen natürlich sortiert. */
  readonly networks?: readonly PlcExchangeNetwork[] | undefined;
}

/** Nur zur Information in der CSV (Import ignoriert sie): Feldgeräte und Seite je Kanal. */
export interface PlcExchangeChannelInfo {
  readonly fieldDevices: string;
  readonly path: string;
}

/** Schlüssel für `PlcExchangeChannelInfo`: vollständiges Kennzeichen + `|` + Kanalname. */
export type PlcExchangeInfoMap = Readonly<Record<string, PlcExchangeChannelInfo>>;

/** core `buildPlcExchange`. */
export type BuildPlcExchange = (state: DocumentState) => PlcExchangeModel;

/** core `validatePlcExchange`: Form, Grenzen (`PlcLimits`), eindeutige Namen. Für io-Leser und Main. */
export type ValidatePlcExchange = (payload: unknown) => EcadResult<PlcExchangeModel>;

/** core `plcCsvScope`: Modell auf den Umfang der CSV kürzen (ohne Beschreibungen, Typtext, leere Stationen, Netze). */
export type PlcCsvScope = (model: PlcExchangeModel) => PlcExchangeModel;

// ---------------------------------------------------------------------------
// Import ins Projekt
// ---------------------------------------------------------------------------

/** `updateOnly`: nur Vorhandenes ändern. `addAndUpdate`: Fehlendes anlegen. Gelöscht wird nie. */
export const PlcImportModes = ['updateOnly', 'addAndUpdate'] as const;
export type PlcImportMode = (typeof PlcImportModes)[number];

export const PlcImportActions = ['add', 'update', 'skip', 'conflict', 'missingInFile'] as const;
export type PlcImportAction = (typeof PlcImportActions)[number];

export interface PlcImportItem {
  readonly action: PlcImportAction;
  readonly entity: 'station' | 'module' | 'channel' | 'network' | 'node';
  /** Lesbarer Bezug, z. B. `=A1+S1-A2:3`. */
  readonly label: string;
  /** Geänderte Felder mit formatierten Werten; bei `add` nur Hinweise (neu angelegt, doppelte Adresse, geänderter Text). */
  readonly changes: readonly {
    readonly field: string;
    readonly before: string;
    readonly after: string;
  }[];
  /** Bei `skip`/`conflict`: Grund (i18n `plc.import.reasons.<reason>`), z. B. `channelInUse`, `notAModule`. */
  readonly reason: string | null;
}

export interface PlcImportPlan {
  /** Ohne unveränderte Einträge; `unchangedCount` nennt ihre Zahl. */
  readonly items: readonly PlcImportItem[];
  readonly unchangedCount: number;
}

/** core `planPlcImport`: Vorschau; `conflict`-Einträge überspringt der Befehl. */
export type PlanPlcImport = (
  state: DocumentState,
  model: PlcExchangeModel,
  mode: PlcImportMode,
) => PlcImportPlan;

/** core `createPlcImportCommand`: ein Undo-Schritt, gleiche Logik wie die Vorschau. */
export type CreatePlcImportCommand = (model: PlcExchangeModel, mode: PlcImportMode) => Command;

// ---------------------------------------------------------------------------
// CSV (io)
// ---------------------------------------------------------------------------

/**
 * Spalten der Austausch-CSV in fester Reihenfolge, eine Zeile je Kanal; Baugruppe ohne Kanäle = eine Zeile mit
 * leerem Kanal. Der Leser erkennt die Köpfe beider Sprachen, ohne Groß-/Kleinschreibung, in beliebiger
 * Reihenfolge. `info`-Spalten werden nur geschrieben. Köpfe nie ändern, nur ergänzen.
 */
export const PlcCsvColumns = {
  station: { de: 'Station', en: 'Station', info: false },
  controller: { de: 'Steuerung', en: 'Controller', info: false },
  rack: { de: 'Rack', en: 'Rack', info: false },
  slot: { de: 'Steckplatz', en: 'Slot', info: false },
  module: { de: 'Baugruppe', en: 'Module', info: false },
  channel: { de: 'Kanal', en: 'Channel', info: false },
  /** Signalart: `DI`, `DO`, `AI`, `AO`. */
  signalType: { de: 'Signalart', en: 'Signal type', info: false },
  address: { de: 'Adresse', en: 'Address', info: false },
  tagName: { de: 'Symbolname', en: 'Tag name', info: false },
  comment: { de: 'Kommentar', en: 'Comment', info: false },
  signal: { de: 'Nennsignal', en: 'Rated signal', info: false },
  /** Anschlüsse mit `,` getrennt (`PlcLimits.terminalNamePattern` verbietet das Komma). */
  terminals: { de: 'Anschlüsse', en: 'Terminals', info: false },
  fieldDevices: { de: 'Betriebsmittel', en: 'Devices', info: true },
  path: { de: 'Seite/Pfad', en: 'Page/path', info: true },
} as const satisfies Readonly<
  Record<string, { readonly de: string; readonly en: string; readonly info: boolean }>
>;
export type PlcCsvColumn = keyof typeof PlcCsvColumns;

export interface PlcCsvWriteOptions {
  readonly dialect: CsvDialect;
  readonly language: Language;
  readonly addressStyle: PlcAddressStyle;
  readonly info: PlcExchangeInfoMap;
}

/** Fehler mit Zeilennummer (1-basiert, Kopf = 1). `row = null`: betrifft die Datei. */
export interface PlcImportProblem {
  readonly row: number | null;
  /** i18n `plc.import.problems.<code>`. */
  readonly code: string;
  readonly params: Readonly<Record<string, string | number>>;
}

export interface PlcReadResult {
  readonly model: PlcExchangeModel;
  /** Nicht blockierend: unbekannte Spalten/Elemente, andere Kodierung … */
  readonly warnings: readonly PlcImportProblem[];
}

/** Ganz oder gar nicht: Schon ein fehlerhafter Datensatz verwirft die Datei, alle Fehler werden genannt. */
export type PlcReadOutcome =
  | { readonly ok: true; readonly value: PlcReadResult }
  | { readonly ok: false; readonly problems: readonly PlcImportProblem[] };

/** io `writePlcCsv`: über `serializeCsv` (inkl. Formelschutz). */
export type WritePlcCsv = (
  model: PlcExchangeModel,
  options: PlcCsvWriteOptions,
) => EcadResult<Uint8Array>;

/** io `readPlcCsv`: über `parseCsvFile`; entfernt den Formelschutz (`'` vor `=`, `+`, `-`, `@`). */
export type ReadPlcCsv = (bytes: Uint8Array) => PlcReadOutcome;

// ---------------------------------------------------------------------------
// AutomationML (io)
// ---------------------------------------------------------------------------

/**
 * CAEX-Aufbau (Schemaversion 3.0) mit eigener, in ADR 0042 dokumentierter Rollenbibliothek. Namen nie ändern
 * (stehen in ausgegebenen Dateien), nur ergänzen.
 */
export const PlcAmlNames = {
  caexSchemaVersion: '3.0',
  instanceHierarchy: 'PlcConfiguration',
  roleClassLib: 'EcadStudioPlcRoleClassLib',
  roleClassLibVersion: '1.0.0',
  roles: {
    station: 'Station',
    module: 'Module',
    channel: 'Channel',
    network: 'Network',
    networkNode: 'NetworkNode',
  },
  fileExtension: 'aml',
} as const;

export interface PlcAmlWriteOptions {
  readonly fileName: string;
  readonly appVersion: string;
  /** ISO 8601 mit Zeitzone; vom Aufrufer, damit die Ausgabe bei gleicher Eingabe bytegleich ist. */
  readonly writtenAt: string;
}

/** io `writePlcAml`: UTF-8 ohne BOM, LF; Element-IDs deterministisch aus dem Pfad der Namen gebildet. */
export type WritePlcAml = (
  model: PlcExchangeModel,
  options: PlcAmlWriteOptions,
) => EcadResult<Uint8Array>;

/**
 * io `readPlcAml`: nur Dateien mit der eigenen Rollenbibliothek; fremde AML-Dateien → Problem `foreignLibrary`
 * (Abbildung fremder Bibliotheken: zurückgestellt, ADR 0056). XML über den vorhandenen engen Tokenizer (keine DTD, keine Entitäten);
 * externe Verweise werden nie geladen.
 */
export type ReadPlcAml = (bytes: Uint8Array) => PlcReadOutcome;

export const PlcExchangeLimits = {
  maxFileBytes: 20 * 1024 * 1024,
  /** Danach bricht die Fehlerliste ab. */
  maxProblems: 200,
} as const;
