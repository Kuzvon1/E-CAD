import type { ChangeSet } from './changes';
import type { DocumentSnapshot } from './document';
import type { EcadResult } from './errors';
import type { ImageAsset } from './images';
import { QualityDataKeys } from './qualityModel';

/**
 * Projekt als Ordner mit JSON-Dateien für Git (M9). Entscheidung: docs/adr/0054-json-projektformat.md.
 *
 * ```
 * <Name>.ecadjson/
 *   project.json                    Format, Name, Beschreibung, Einstellungen, Eigenschaften
 *   data/<Schlüssel>.json           je Entitätsart eine Datei (`ProjectJsonDataKeys`), auch wenn leer
 *   pages/<Kennung>_<id8>.json      je Seite eine Datei: Seite und ihre Objekte
 *   images/<sha256>.png|.jpg        ab Stand 13: Daten der benutzten Bilder
 * ```
 * Dateinamen der Seiten dienen nur dem Lesen; maßgebend ist der Inhalt. Nicht enthalten: Projekt-ID,
 * Zeitstempel, Programmversion, Sitzung, Revision. Deshalb gilt: Export → Import → Export ist bytegleich.
 */
export const ProjectJsonFormat = {
  id: 'ecad-studio.project-json',
  version: 1,
  directoryExtension: 'ecadjson',
  projectFile: 'project.json',
  dataDirectory: 'data',
  pagesDirectory: 'pages',
  /** M15: `<sha256>.png` bzw. `.jpg`, nur benutzte Bilder. */
  imagesDirectory: 'images',
} as const;

/**
 * Stand des Dokumentmodells = Schemaversion der Datenbank (Test in desktop vergleicht mit
 * `CURRENT_SCHEMA_VERSION`). Der Leser nimmt diesen Stand an und setzt ältere ab Stand 9 um
 * (`UpgradeProjectContent`); zu jeder Migration gehört ein Umsetzschritt für JSON (ADR 0054, 0064).
 */
export const ProjectJsonDocumentVersion = 13;

type SnapshotArrayKey = Exclude<
  keyof DocumentSnapshot,
  'sessionId' | 'revision' | 'settings' | 'properties' | 'pages' | 'pageObjects'
>;

/** Dateien unter `data/`, Name = Schlüssel in `DocumentSnapshot`. Nie umbenennen. */
export const ProjectJsonDataKeys = [
  'structureNodes',
  'layers',
  'titleBlockTemplates',
  'devices',
  'projectSymbols',
  'potentials',
  'terminalTypes',
  'terminalStrips',
  'stripEntries',
  'terminalBridges',
  'cableTypes',
  'cables',
  'cableCores',
  'articles',
  'articleAssignments',
  'reportTemplates',
  'reportDefinitions',
  'plcStations',
  'plcModules',
  'plcChannels',
  'busNetworks',
  'busNodes',
  'cabinets',
  'cabinetSurfaces',
  'cabinetRails',
  'cabinetDucts',
  'cabinetPlacements',
  ...QualityDataKeys,
] as const satisfies readonly SnapshotArrayKey[];
export type ProjectJsonDataKey = (typeof ProjectJsonDataKeys)[number];

/** Übersetzungsfehler, sobald eine neue Entitätsart in `ProjectJsonDataKeys` fehlt (kein stiller Datenverlust). */
type MissingProjectJsonKeys = Exclude<SnapshotArrayKey, ProjectJsonDataKey>;
export const ProjectJsonKeysComplete: [MissingProjectJsonKeys] extends [never] ? true : never =
  true;

export interface ProjectJsonHeader {
  readonly format: typeof ProjectJsonFormat.id;
  readonly formatVersion: number;
  readonly documentVersion: number;
  readonly name: string;
  readonly description: string;
}

/** Pfad relativ zum Ordner, immer mit `/`. */
export interface ProjectJsonFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface ProjectJsonContent {
  readonly name: string;
  readonly description: string;
  /** `sessionId` '' und `revision` 0. */
  readonly snapshot: DocumentSnapshot;
  /** M15 (optional): Bilder des Ordners, `images/<hash>.png` bzw. `.jpg`; fehlt bei abgelegten Ständen. */
  readonly images?: readonly ImageAsset[] | undefined;
}

/**
 * io `writeProjectJson`. UTF-8 ohne BOM, LF, Zeilenende am Schluss, Einzug zwei Leerzeichen, Schlüssel sortiert
 * (außer `format`, `formatVersion`, `documentVersion` zuerst in `project.json`), Arrays von Entitäten nach ID.
 * Objekte und Arrays ohne verschachtelten Inhalt stehen in einer Zeile, wenn sie samt Einzug höchstens
 * 100 Zeichen lang sind. Dateien nach Pfad sortiert.
 */
export type WriteProjectJson = (
  content: ProjectJsonContent,
) => EcadResult<readonly ProjectJsonFile[]>;

/**
 * io `readProjectJson`: strenge Prüfung (Pfade, Format, Versionen, doppelte IDs, Objekte nur auf ihrer Seite), dann
 * core `createDocumentState` für Form und Verweise. `VALIDATION_FAILED` mit `params.reason`: `jsonNotAProject`,
 * `jsonTooNew`, `jsonTooOld`, `jsonMissingFile`, `jsonUnknownFile`, `jsonInvalid` (mit `params.file`).
 * Zusammenführungsmarken von Git (`<<<<<<<`) → `jsonMergeConflict` mit `params.file`.
 */
export type ReadProjectJson = (files: readonly ProjectJsonFile[]) => EcadResult<ProjectJsonContent>;

export const ProjectJsonLimits = {
  maxFiles: 10_000,
  maxFileBytes: 64 * 1024 * 1024,
  maxTotalBytes: 512 * 1024 * 1024,
  /** Verschachtelung in einer Datei. */
  maxDepth: 64,
} as const;

/**
 * core `diffSnapshots`: ChangeSet, das `before` in `after` überführt (rein, sortiert nach Entitätsart und ID).
 * Grundlage des Imports: neues Projekt → Unterschied → `applyChanges`, die Seitenobjekte dabei in Stücken. Mehr als `ChangeSetLimits.maxChanges`
 * Änderungen → `VALIDATION_FAILED` mit `params.reason` `jsonTooLarge`.
 */
export type DiffSnapshots = (
  before: DocumentSnapshot,
  after: DocumentSnapshot,
) => EcadResult<ChangeSet>;
