import type { DocumentState } from './commands';
import type { EcadResult } from './errors';
import type { PlcAssignmentModel } from './plc';
import type { PlcExchangeModel, PlcImportProblem, PlcReadResult } from './plcExchange';

/**
 * AutomationML nach der Application Recommendation „Automation Project Configuration“ (AR APC) 1.4.0 des
 * AutomationML e. V. (M9 T9). Entscheidung und Fundstellen: docs/adr/0057-automationml-ar-apc.md.
 *
 * Drei Schritte, damit jedes Paket nur seinen Teil kennt:
 * - `PlcApcModel` bildet die Datei fachlich ab: Namen, Nummern und Texte der Datei, keine XML-Begriffe.
 * - io schreibt und liest nur `PlcApcModel`; Roundtrip ist verlustfrei.
 * - core übersetzt Projekt → `PlcApcModel` (`BuildPlcApc`) und `PlcApcModel` → `PlcExchangeModel`
 *   (`ResolvePlcApc`) und meldet, was dabei verloren geht. Vorschau und Befehl sind danach dieselben wie
 *   bisher (`planPlcImport`, `createPlcImportCommand`); gelöscht wird nie.
 */

/**
 * Profile einer `.aml`-Datei. `ecadStudio` bleibt Vorgabe: Es ist verlustfrei. `arApc` ist für SPS-Programme und
 * lässt weg, was die Empfehlung nicht kennt.
 */
export const PlcAmlProfiles = ['ecadStudio', 'arApc'] as const;
export type PlcAmlProfile = (typeof PlcAmlProfiles)[number];

/** Fest in ausgegebenen Dateien. Klassenpfade immer ohne Alias (AR APC 5.2.8 schließt `@` aus). */
export const PlcApcNames = {
  documentIdentifier: 'AR APC',
  version: '1.4.0',
  /** Fassung der veröffentlichten Bibliothek. Der Leser nimmt auch 3.0. */
  caexSchemaVersion: '2.15',
  automationMlVersion: '2.0',
  /** Nur Verweis; die Datei liegt ECAD Studio nicht bei (Auflage des AutomationML e. V.). */
  libraryFile: 'AutomationML_ARAPC_Libraries_AMLEd1_1.4.0.aml',
  roleClassLib: 'AutomationProjectConfigurationRoleClassLib',
  interfaceClassLib: 'AutomationProjectConfigurationInterfaceClassLib',
  ethernetRoleClassLib: 'AutomationProjectConfigurationEthernetRoleClassLib',
  instanceHierarchy: 'AutomationProjectConfiguration',
  tagTable: 'EcadStudioTags',
  /** Platzhalter für eine unbekannte Typkennung (AR APC Tabelle 6). */
  unknownType: '*',
  orderNumberPrefix: 'OrderNumber:',
  genericRackType: 'System:Rack.Generic',
} as const;

// ---------------------------------------------------------------------------
// Modell der Datei
// ---------------------------------------------------------------------------

export type PlcApcIoType = 'input' | 'output';

export interface PlcApcTag {
  readonly name: string;
  /** Nach IEC 61131, z. B. `BOOL`, `WORD`. */
  readonly dataType: string;
  /** `null` = nicht angegeben (Dateien nach AR APC 1.0). */
  readonly ioType: PlcApcIoType | null;
  /** Wortlaut der Datei; '' = nicht angegeben. Geschrieben ohne Richtung: `0.3`, `W64`. */
  readonly logicalAddress: string;
  /** Fehlt = nicht angegeben. */
  readonly comment?: string | undefined;
}

export interface PlcApcChannel {
  readonly name: string;
  readonly type: 'digital' | 'analog';
  readonly ioType: PlcApcIoType;
  /** Ab 0, eindeutig je Baugruppe, `type` und `ioType`. */
  readonly number: number;
  /** Bit; `null` = nicht angegeben. */
  readonly length: number | null;
  readonly tag: PlcApcTag | null;
}

/** Adressbereich einer Baugruppe. */
export interface PlcApcAddress {
  readonly ioType: PlcApcIoType;
  /** Byteadresse. */
  readonly startAddress: number;
  /** 0..7, Vorgabe 0. */
  readonly bitOffset: number;
  /** Wir schreiben Bit. In fremden Dateien herstellerabhängig, deshalb nur Hinweis; `null` = fehlt. */
  readonly length: number | null;
}

export interface PlcApcModule {
  /** Eindeutig in der Datei, für `PlcApcNode.moduleKey`; steht nicht in der Datei. */
  readonly key: string;
  readonly name: string;
  /** Position des Baugruppenträgers; ohne Baugruppenträger 0. */
  readonly rack: number;
  /** `null` = keine Position angegeben. */
  readonly slot: number | null;
  readonly itemType: 'cpu' | 'headModule' | 'other';
  /** Mit Präfix, z. B. `OrderNumber:…`; `null` = fehlt. */
  readonly typeIdentifier: string | null;
  readonly typeName?: string | undefined;
  readonly manufacturer?: string | undefined;
  readonly comment?: string | undefined;
  /** Kennzeichen nach IEC 81346, Wortlaut der Datei. */
  readonly plantDesignation?: string | undefined;
  readonly locationDesignation?: string | undefined;
  readonly productDesignation?: string | undefined;
  /** Reihenfolge der Datei. */
  readonly addresses: readonly PlcApcAddress[];
  /** Reihenfolge der Datei; Kanäle fest eingebauter Unterbaugruppen stehen hier mit. */
  readonly channels: readonly PlcApcChannel[];
}

export interface PlcApcDevice {
  readonly name: string;
  readonly comment?: string | undefined;
  /** Name des Geräts mit dem Master des E/A-Systems; `null` = eigene Steuerung oder unbekannt. */
  readonly controller: string | null;
  readonly modules: readonly PlcApcModule[];
}

export interface PlcApcNode {
  readonly moduleKey: string;
  readonly address: string;
  /** Gerätename aus der Ethernet-Ergänzung. */
  readonly deviceName?: string | undefined;
}

export interface PlcApcSubnet {
  readonly name: string;
  /** Netzart in der Schreibweise der Bus-Ergänzung, z. B. `Ethernet`. */
  readonly type: string;
  readonly nodes: readonly PlcApcNode[];
}

export interface PlcApcModel {
  readonly projectName: string;
  readonly devices: readonly PlcApcDevice[];
  readonly subnets: readonly PlcApcSubnet[];
}

/** core `validatePlcApc`: Form, Grenzen (`PlcLimits`, `PlcApcLimits`), eindeutige Namen und Schlüssel, Verweise. */
export type ValidatePlcApc = (payload: unknown) => EcadResult<PlcApcModel>;

export const PlcApcLimits = {
  /** Texte fremder Dateien; core kürzt danach auf `PlcLimits`. */
  maxTextLength: 1_000,
  maxAddressesPerModule: 256,
  /** Verschachtelung von Geräteordnern und Baugruppen. */
  maxDepth: 32,
} as const;

// ---------------------------------------------------------------------------
// Netzarten
// ---------------------------------------------------------------------------

/**
 * Netzarten der Bus-Ergänzungen, die ein Netz mit Teilnehmern kennen. `keywords`: Stichwörter im freien
 * Protokolltext, ohne Groß-/Kleinschreibung, als ganzes Wort; erster Treffer in dieser Reihenfolge gilt.
 */
export const PlcApcBusTypes = [
  { type: 'Profibus', keywords: ['profibus'] },
  { type: 'Mpi', keywords: ['mpi'] },
  { type: 'Asi', keywords: ['asi', 'as-i', 'as-interface'] },
  { type: 'Ethernet', keywords: ['ethernet', 'profinet', 'ethercat', 'modbus tcp'] },
] as const satisfies readonly { readonly type: string; readonly keywords: readonly string[] }[];

// ---------------------------------------------------------------------------
// Hinweise auf Verluste
// ---------------------------------------------------------------------------

/** Beim Export, vor dem Schreiben im Dialog gezeigt. i18n `plc.apc.notices.<code>`. */
export const PlcApcExportNoticeCodes = [
  /** Baugruppen ohne Artikel: Typkennung `*`. Das SPS-Programm muss den Typ zuordnen. */
  'typeUnknown',
  /** Baugruppen ohne Station fehlen in der Datei. */
  'moduleWithoutStation',
  /** Zentralbaugruppe der Station nicht eindeutig; `params.module` = angenommene Baugruppe. */
  'cpuAssumed',
  /** Symbolnamen und Kommentare ohne Zentralbaugruppe, die sie aufnehmen könnte. */
  'tagsWithoutCpu',
  /** Symbolname je Steuerung mehrfach: nur der erste steht in der Datei. */
  'duplicateTag',
  /** Kommentar ohne Symbolnamen: die Empfehlung kennt Kommentare nur am Symbol. */
  'commentWithoutTag',
  /** Nicht alle Kanäle einer Richtung haben eine Adresse: Bereich fehlt, Adressen nur am Symbol. */
  'addressPartlyMissing',
  /** Netzart nicht zuordenbar: Netz fehlt in der Datei. */
  'busTypeUnknown',
  /** Teilnehmer ohne Adresse oder ohne ausgegebene Baugruppe fehlt. */
  'nodeSkipped',
  /** Stationsname im Netz nur bei Profinet übertragbar. */
  'nodeNameLost',
  /** Zuordnung zur Steuerung ohne gemeinsames Netz nicht übertragbar. */
  'controllerLinkLost',
] as const;
export type PlcApcExportNoticeCode = (typeof PlcApcExportNoticeCodes)[number];

/** Beim Import, nach dem Lesen in der Vorschau gezeigt. i18n `plc.apc.notices.<code>`. */
export const PlcApcImportNoticeCodes = [
  /** Kein Kennzeichen in der Datei: vorhandene Baugruppe über Station, Rack und Steckplatz gefunden. */
  'matchedBySlot',
  /** Kein Kennzeichen und keine Baugruppe am Platz: neues Kennzeichen vergeben. */
  'designationAssigned',
  /** Typkennungen werden nicht übernommen; Artikel im Projekt zuordnen. */
  'typeNotImported',
  /** Symboladresse und Adressbereich der Baugruppe widersprechen sich; die Symboladresse gilt. */
  'addressMismatch',
  /** Adresse nicht lesbar oder außerhalb der Grenzen: Kanal ohne Adresse, vorhandene bleibt. */
  'addressUnreadable',
  /** Kanalbreite ungleich 1 Bit (digital) bzw. 16 Bit (analog): Kanal nicht übernommen. */
  'channelWidthUnsupported',
  /** Text gekürzt oder Leerzeichen im Symbolnamen durch `_` ersetzt. */
  'textAdjusted',
  /** Baugruppe ohne Steckplatz oder außerhalb der Grenzen: nicht übernommen. */
  'positionUnsupported',
  /** Teilnehmer an einer nicht übernommenen Baugruppe. */
  'nodeSkipped',
] as const;
export type PlcApcImportNoticeCode = (typeof PlcApcImportNoticeCodes)[number];

/** Je Code ein Hinweis mit Anzahl und den ersten Bezügen, damit große Projekte lesbar bleiben. */
export interface PlcApcNotice<Code extends string> {
  readonly code: Code;
  readonly count: number;
  /** Höchstens 10 lesbare Bezüge (Kennzeichen, Kanal, Netz). */
  readonly examples: readonly string[];
  readonly params?: Readonly<Record<string, string | number>> | undefined;
}

// ---------------------------------------------------------------------------
// Übersetzung (core)
// ---------------------------------------------------------------------------

export interface PlcApcBuildInput {
  readonly state: DocumentState;
  readonly projectName: string;
  /** Kommentar am Symbol = `effectiveComment` (eigener Text, sonst Funktionstext des Feldgeräts). */
  readonly assignments: PlcAssignmentModel;
}

/**
 * core `buildPlcApc`. Fehler wie `exportPlcExchange` (`missingProductCode`), dazu `reason` `noStation`: Die
 * Empfehlung verlangt mindestens ein Gerät.
 */
export type BuildPlcApc = (input: PlcApcBuildInput) => EcadResult<{
  readonly model: PlcApcModel;
  readonly notices: readonly PlcApcNotice<PlcApcExportNoticeCode>[];
}>;

/**
 * core `resolvePlcApc`: Datei → Austauschmodell für dieses Projekt.
 * - Baugruppe: Kennzeichen aus den drei IEC-Attributen, sonst aus dem Namen; ohne beides über den Platz, sonst
 *   neues Kennzeichen (nächste freie Nummer, Struktur der übrigen Baugruppen der Station).
 * - Kanal: der `number`-te vorhandene Kanal gleicher Signalart, sonst neu mit dem Namen der Datei.
 * - Was die Datei nicht kennt (Nennsignal, Anschlüsse, Beschreibung des Netzes), kommt aus dem Projekt, damit der
 *   Import nichts leert. Ein Kommentar gleich `effectiveComment` gilt als unverändert, ebenso ein Protokolltext
 *   mit derselben Netzart.
 */
export type ResolvePlcApc = (
  state: DocumentState,
  model: PlcApcModel,
  assignments: PlcAssignmentModel,
) => EcadResult<{
  readonly model: PlcExchangeModel;
  readonly notices: readonly PlcApcNotice<PlcApcImportNoticeCode>[];
}>;

// ---------------------------------------------------------------------------
// Datei (io)
// ---------------------------------------------------------------------------

export interface PlcApcWriteOptions {
  readonly fileName: string;
  readonly appVersion: string;
  /** ISO 8601 mit Zeitzone; vom Aufrufer. */
  readonly writtenAt: string;
}

/** io `writePlcApc`: CAEX 2.15, UTF-8 ohne BOM, LF, IDs aus dem Namenspfad; gleiche Eingabe → bytegleich. */
export type WritePlcApc = (
  model: PlcApcModel,
  options: PlcApcWriteOptions,
) => EcadResult<Uint8Array>;

/** Zusätzliche `PlcImportProblem.code` des AR-APC-Lesers (i18n `plc.import.problems.<code>`). */
export const PlcApcProblemCodes = [
  /** Fehler: keine Struktur mit der Rolle `AutomationProject` bzw. kein Gerät. */
  'apcNoProject',
  /** Warnung: weitere Projekte in der Datei nicht gelesen. */
  'apcFurtherProjects',
  /** Warnung: Verbindung zeigt auf ein fehlendes Element; `params.count`. */
  'apcBrokenLink',
  /** Warnung: Symbole ohne Kanal nicht gelesen; `params.count`. */
  'apcTagWithoutChannel',
  /** Warnung: Kanäle steckbarer Unterbaugruppen der Baugruppe zugerechnet; `params.element`. */
  'apcSubmoduleMerged',
  /** Warnung: Element nach AR APC, das ECAD Studio nicht abbildet (Ports, Strukturen …); `params.count`. */
  'apcElementIgnored',
] as const;
export type PlcApcProblemCode = (typeof PlcApcProblemCodes)[number];

export type PlcAmlReadOutcome =
  | {
      readonly ok: true;
      readonly value:
        | { readonly profile: 'ecadStudio'; readonly result: PlcReadResult }
        | {
            readonly profile: 'arApc';
            readonly result: {
              readonly model: PlcApcModel;
              readonly warnings: readonly PlcImportProblem[];
            };
          };
    }
  | { readonly ok: false; readonly problems: readonly PlcImportProblem[] };

/**
 * io `readPlcAmlAny`: erkennt das Profil am Inhalt, nie am Dateinamen. Eigene Rollenbibliothek mit
 * `PlcConfiguration` → `ecadStudio` (unverändert `readPlcAml`). Sonst mindestens eine Rolle aus
 * `PlcApcNames.roleClassLib` in einer Instanzhierarchie → `arApc`. Sonst `foreignLibrary`.
 * CAEX 2.15 (ohne Namensraum) und 3.0; Zeichenketten der Empfehlung ohne Groß-/Kleinschreibung (AR APC 3.2.4).
 * Externe Verweise werden nie geladen.
 */
export type ReadPlcAmlAny = (bytes: Uint8Array) => PlcAmlReadOutcome;

/**
 * Integration durch T9b, vom architect freigegeben, genau in diesem Umfang:
 *   plcIpc.ts   – `PlcExportRequest` um den Zweig `PlcApcExportRequest`; der Zweig `{ format: 'aml' }` bleibt das eigene
 *                 Profil. `PlcImportResponse.outcome`: bei `format: 'aml'` `PlcAmlReadOutcome`, bei `csv` wie
 *                 bisher (als Union über `format`).
 *   ioWorker.ts – `readPlc.output` = `PlcReadOutcome | PlcAmlReadOutcome`, je nach `format`.
 */
export interface PlcApcExportRequest {
  readonly format: 'arApc';
  readonly model: PlcApcModel;
  readonly suggestedName: string;
}
