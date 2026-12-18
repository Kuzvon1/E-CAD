import type { AsyncResult } from './result';
import type { EcadError } from './errors';
import type { Logger } from './logger';
import type { MigrationReport } from './migration';
import type { NewProjectInput, ProjectInfo, ProjectInfoPatch } from './project';

/**
 * Persistenz-Contract für die Projektdatei `.ecad`. Implementiert von `@ecad/db`.
 *
 * Speicher-Semantik (docs/adr/0003-speichersemantik-ecad.md):
 * - Die App arbeitet NIE direkt auf der .ecad-Datei, sondern auf einer Arbeitskopie in `workDir`.
 * - Öffnen: Datei prüfen → in Arbeitskopie kopieren → ggf. Arbeitskopie migrieren.
 *   Die Originaldatei bleibt bis zum Speichern unverändert.
 * - Speichern: konsistenter Schnappschuss der Arbeitskopie in eine Temp-Datei im Zielordner
 *   → atomar per Rename über die Zieldatei. Bei Fehlern bleibt die Zieldatei unverändert.
 * - Wurde beim Öffnen migriert, wird vor dem ersten Überschreiben der Originaldatei ein Backup
 *   `<name>.v<alteVersion>-backup.ecad` daneben angelegt (existiert es schon: mit Zeitstempel).
 * - Schließen verwirft die Arbeitskopie.
 */

export const EcadFile = {
  /** Dateiendung ohne Punkt. */
  extension: 'ecad',
  /** SQLite `PRAGMA application_id` aller .ecad-Dateien ('ECAD' als ASCII, 0x45434144). */
  applicationId: 0x45434144,
} as const;

export type EcadAsyncResult<T> = AsyncResult<T, EcadError>;

export interface ProjectStoreOptions {
  /** Verzeichnis für Arbeitskopien (gehört der App, z. B. `<userData>/working`). Wird bei Bedarf angelegt. */
  readonly workDir: string;
  /** Version der laufenden App, wird in Metadaten und Migrationsprotokoll geschrieben. */
  readonly appVersion: string;
  readonly logger: Logger;
  /** Uhr für deterministische Tests. Standard: `() => new Date()`. */
  readonly clock?: () => Date;
  /** ID-Erzeuger (UUID v4) für deterministische Tests. Standard: `crypto.randomUUID`. */
  readonly generateId?: () => string;
}

export interface SaveOptions {
  /**
   * Zieldatei wurde seit dem Öffnen/letzten Speichern extern geändert (mtime/Größe weichen ab):
   * ohne dieses Flag liefert `save` den Fehler `FILE_CHANGED_EXTERNALLY`, der Aufrufer fragt nach
   * und ruft erneut mit `overwriteExternalChanges: true` auf.
   */
  readonly overwriteExternalChanges?: boolean;
}

export interface SaveReport {
  /** Absoluter Pfad der geschriebenen Datei. */
  readonly filePath: string;
  /** ISO-8601 UTC. */
  readonly savedAt: string;
  /** Pfad des vor dem Überschreiben angelegten Migrations-Backups, sonst `null`. */
  readonly backupPath: string | null;
}

export interface OpenedProject {
  readonly session: ProjectSession;
  /** Gesetzt, wenn die Datei beim Öffnen migriert wurde; sonst `null`. */
  readonly migration: MigrationReport | null;
}

/**
 * Einstiegspunkt der Persistenz. Eine Instanz pro App-Prozess.
 * Mehrere gleichzeitig offene Sitzungen sind technisch erlaubt; die App nutzt in M0 genau eine.
 */
export interface ProjectStore {
  /** Schemaversion, die diese Implementierung schreibt (= höchste bekannte Migration). */
  readonly currentSchemaVersion: number;

  /** Legt ein neues, noch nicht gespeichertes Projekt an (`filePath === null`, nicht dirty). */
  createNew(input: NewProjectInput): EcadAsyncResult<ProjectSession>;

  /**
   * Öffnet eine .ecad-Datei (absoluter Pfad).
   * Fehler: FILE_NOT_FOUND, FILE_ACCESS_DENIED, NOT_AN_ECAD_FILE, FILE_CORRUPT,
   * SCHEMA_TOO_NEW (params: fileVersion, appVersion), MIGRATION_FAILED.
   */
  open(filePath: string): EcadAsyncResult<OpenedProject>;
}

/**
 * Eine geöffnete Projektsitzung (Arbeitskopie).
 * Operationen werden intern serialisiert; Aufrufer dürfen trotzdem parallel aufrufen.
 * Nach `close()` liefern alle Operationen `NO_PROJECT_OPEN`.
 */
export interface ProjectSession {
  /** Zufällige ID der Sitzung (nicht die Projekt-ID). */
  readonly sessionId: string;

  /** Absoluter Pfad der zugehörigen .ecad-Datei oder `null`, wenn nie gespeichert. */
  getFilePath(): string | null;

  /** Aktuelle Schemaversion der Arbeitskopie (nach Migration = currentSchemaVersion). */
  getSchemaVersion(): number;

  /** true, wenn seit Anlage/Öffnen/letztem Speichern inhaltlich geändert wurde. Migration allein macht nicht dirty. */
  isDirty(): boolean;

  getInfo(): EcadAsyncResult<ProjectInfo>;

  /** Ändert Metadaten, setzt `modifiedAt` und dirty. Fehler: VALIDATION_FAILED (Länge, leerer Name). */
  updateInfo(patch: ProjectInfoPatch): EcadAsyncResult<ProjectInfo>;

  /** Speichert an `getFilePath()`. Fehler: NO_FILE_PATH, FILE_CHANGED_EXTERNALLY, SAVE_FAILED, FILE_ACCESS_DENIED. */
  save(options?: SaveOptions): EcadAsyncResult<SaveReport>;

  /**
   * Speichert unter neuem Pfad (absolut, Endung .ecad wird ergänzt, falls sie fehlt) und
   * macht ihn zum aktuellen Pfad der Sitzung. Überschreibt eine bestehende Datei (Rückfrage ist Sache der UI).
   */
  saveAs(filePath: string, options?: SaveOptions): EcadAsyncResult<SaveReport>;

  /** Schließt die Sitzung und löscht die Arbeitskopie. Ungespeicherte Änderungen gehen verloren (Rückfrage ist Sache der UI). Idempotent. */
  close(): Promise<void>;
}

/**
 * Fabrik, die `@ecad/db` exportieren MUSS:
 * `export const createProjectStore: ProjectStoreFactory`.
 * apps/desktop bindet sie ausschließlich in seiner Composition Root ein.
 */
export type ProjectStoreFactory = (options: ProjectStoreOptions) => ProjectStore;
