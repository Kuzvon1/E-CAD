import type { ImageStore } from './images';
import type { ChangeSet } from './changes';
import type { ProjectRecoveryStore, WorkCopyAccess } from './delivery';
import type { DocumentSnapshot } from './document';
import type { NewProjectInput } from './project';
import type { ArchivedStateStore } from './revision';
import type {
  EcadAsyncResult,
  OpenedProject,
  ProjectSession,
  ProjectStore,
  ProjectStoreOptions,
} from './persistence';

/**
 * Persistenz des Dokumentmodells (M1), Erweiterung von persistence.ts
 * (docs/adr/0010-persistenz-dokumentmodell.md, 0013-datenfluss-dokument-main-renderer.md).
 *
 * Abwärtskompatibel: `ProjectDocumentSession` ERWEITERT `ProjectSession`, `ProjectDocumentStore`
 * ERWEITERT `ProjectStore`. M0-Consumer (ProjectController, Fakes) bleiben gültig.
 * `@ecad/db` exportiert ab M1: `createProjectStore: ProjectDocumentStoreFactory`.
 *
 * Schreibweg: Jedes abgeschlossene ChangeSet aus dem Renderer wird SOFORT in einer SQLite-Transaktion
 * in die Arbeitskopie geschrieben (setzt dirty). „Speichern“ bleibt der atomare Schnappschuss aus ADR 0003.
 */

export interface ApplyChangesRequest {
  /** Sitzung, für die das ChangeSet erzeugt wurde (Schutz gegen verspätete Nachrichten nach Neu/Öffnen). */
  readonly sessionId: string;
  /** Revision, auf der der Renderer gerechnet hat; muss der aktuellen Sitzungsrevision entsprechen. */
  readonly baseRevision: number;
  readonly changeSet: ChangeSet;
}

export interface ApplyChangesResult {
  /** Neue Sitzungsrevision (= baseRevision + 1). */
  readonly revision: number;
}

export interface ProjectDocumentSession
  extends ProjectSession, ArchivedStateStore, WorkCopyAccess, ImageStore {
  /** Aktuelle Revision (0 nach Anlegen/Öffnen, +1 je erfolgreichem `applyChanges`). */
  getRevision(): number;

  /** Liest das vollständige Dokument der Arbeitskopie (sortiert, deterministisch). */
  loadDocument(): EcadAsyncResult<DocumentSnapshot>;

  /**
   * Prüft (core `validateChangeSet` inkl. Referenzen, `before` muss dem gespeicherten Zustand entsprechen)
   * und schreibt atomar (eine Transaktion). Setzt dirty.
   * Fehler: NO_PROJECT_OPEN, REVISION_CONFLICT (sessionId/baseRevision oder ein `before` passt nicht
   * zum gespeicherten Zustand),
   * INVALID_DOCUMENT_CHANGE (Prüfung fehlgeschlagen; nichts geschrieben), INTERNAL.
   */
  applyChanges(request: ApplyChangesRequest): EcadAsyncResult<ApplyChangesResult>;
}

export interface OpenedDocumentProject extends OpenedProject {
  readonly session: ProjectDocumentSession;
}

export interface ProjectDocumentStore extends ProjectStore, ProjectRecoveryStore {
  /**
   * Neues Projekt: Schema aktuell, mitgelieferte Layer + Standard-Schriftfeldvorlage, Standard-Einstellungen
   * und eine leere Schaltplanseite (Nr. 1, Format/Ausrichtung/Vorlage aus den Einstellungen).
   */
  createNew(input: NewProjectInput): EcadAsyncResult<ProjectDocumentSession>;

  open(filePath: string): EcadAsyncResult<OpenedDocumentProject>;

  /**
   * „Neu aus Vorlage“: Eine Projektvorlage ist eine normale .ecad-Datei. Inhalt wird übernommen
   * (Migration wie beim Öffnen), neue Projekt-ID, Name aus `input`, `createdAt`/`modifiedAt` neu,
   * kein Dateipfad, nicht dirty. Die Vorlagendatei bleibt unverändert.
   * Fehler wie `open`.
   */
  createFromTemplate(
    templateFilePath: string,
    input: NewProjectInput,
  ): EcadAsyncResult<ProjectDocumentSession>;
}

export type ProjectDocumentStoreFactory = (options: ProjectStoreOptions) => ProjectDocumentStore;
