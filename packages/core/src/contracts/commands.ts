import type { ChangeSet } from './changes';
import type {
  DocumentSnapshot,
  EntityId,
  Layer,
  Page,
  PageObject,
  ProjectProperty,
  ProjectSettings,
  StructureNode,
} from './document';
import type { EcadResult } from './errors';
import type { DeviceModelStateExtension } from './deviceModel';
import type { WireModelStateExtension } from './wireModel';
import type { ArticleStateExtension } from './articleModel';
import type { TerminalCableStateExtension } from './terminalCableModel';
import type { PlcStateExtension } from './plcModel';
import type { CabinetStateExtension } from './cabinetModel';
import type { Unsubscribe } from './ipc';
import type { QualityStateExtension } from './qualityModel';
import type { TitleBlockTemplate } from './titleBlock';

/**
 * Command-Pattern, Undo/Redo, Transaktionen (docs/adr/0009-dokumentmodell-und-undo.md).
 *
 * Ablauf: UI erzeugt `Command` → `DocumentEditor.execute` → Command berechnet aus dem aktuellen
 * (unveränderlichen) Zustand ein `ChangeSet` → Editor prüft und wendet es an → neuer Zustand,
 * Undo-Eintrag, Ereignisse. Commands verändern nie selbst etwas.
 *
 * Das Modell lebt im Renderer-Prozess (docs/adr/0013-datenfluss-dokument-main-renderer.md);
 * jedes abgeschlossene ChangeSet wird über IPC in die Arbeitskopie geschrieben.
 */

/** Unveränderlicher Dokumentzustand im Speicher (Implementierung in core, z. B. Maps mit Strukturteilung). */
export interface DocumentState
  extends
    DeviceModelStateExtension,
    WireModelStateExtension,
    TerminalCableStateExtension,
    ArticleStateExtension,
    PlcStateExtension,
    CabinetStateExtension,
    QualityStateExtension {
  /** Lokale Revision: steigt mit jeder angewendeten Änderung (auch Transaktionsschritten). */
  readonly revision: number;
  readonly settings: ProjectSettings;
  readonly properties: ReadonlyMap<string, ProjectProperty>;
  readonly structureNodes: ReadonlyMap<EntityId, StructureNode>;
  readonly layers: ReadonlyMap<EntityId, Layer>;
  readonly titleBlockTemplates: ReadonlyMap<EntityId, TitleBlockTemplate>;
  readonly pages: ReadonlyMap<EntityId, Page>;
  readonly pageObjects: ReadonlyMap<EntityId, PageObject>;
  /** Objekt-IDs einer Seite in Zeichenreihenfolge (Layer.sortOrder, dann z, dann id). Leeres Array für unbekannte Seite. */
  getPageObjectIds(pageId: EntityId): readonly EntityId[];
}

/** Erzeugt einen DocumentState aus einem Schnappschuss (core: `createDocumentState`). */
export type DocumentStateFactory = (snapshot: DocumentSnapshot) => EcadResult<DocumentState>;

export interface CommandContext {
  readonly state: DocumentState;
  /** UUID-v4-Erzeuger (injiziert, deterministisch in Tests). */
  readonly generateId: () => EntityId;
}

export interface Command {
  /** i18n-Schlüssel für „Rückgängig: …“, z. B. `commands.drawLine`. */
  readonly labelKey: string;
  /**
   * Gleicher `mergeKey` wie der oberste Undo-Eintrag und innerhalb `mergeWindowMs` → beide werden
   * zu EINEM Undo-Schritt zusammengefasst (z. B. wiederholtes Verschieben per Pfeiltaste).
   */
  readonly mergeKey?: string | undefined;
  /**
   * Berechnet die Änderung. Fehler (z. B. gesperrter Layer, unbekannte ID) → `INVALID_DOCUMENT_CHANGE`.
   * Ein leeres ChangeSet ist erlaubt und erzeugt keinen Undo-Eintrag.
   */
  prepare(context: CommandContext): EcadResult<ChangeSet>;
}

export interface UndoEntry {
  readonly labelKey: string;
  readonly changeSet: ChangeSet;
  readonly mergeKey: string | null;
  /** Zeitpunkt (ms, injizierte Uhr) des letzten zusammengefassten Schritts. */
  readonly timestamp: number;
}

/** Undo-/Redo-Stapel. Neuer Eintrag leert Redo. Älteste Einträge fallen über `limit` heraus. */
export interface UndoStack {
  readonly limit: number;
  push(entry: UndoEntry): void;
  /** Ersetzt den obersten Undo-Eintrag (Zusammenfassen). */
  replaceTop(entry: UndoEntry): void;
  peekUndo(): UndoEntry | null;
  peekRedo(): UndoEntry | null;
  /** Nimmt den obersten Undo-Eintrag und legt ihn auf Redo. */
  popUndo(): UndoEntry | null;
  /** Nimmt den obersten Redo-Eintrag und legt ihn auf Undo. */
  popRedo(): UndoEntry | null;
  /** Verwirft den obersten Undo-Eintrag, ohne ihn auf Redo zu legen (z. B. Zusammenfassen ergab leeres ChangeSet). */
  discardTop(): void;
  clear(): void;
  readonly undoSize: number;
  readonly redoSize: number;
}

export const UndoDefaults = {
  limit: 500,
  mergeWindowMs: 1_000,
} as const;

/**
 * Transaktion: mehrere Commands als EIN Undo-Schritt und EIN persistiertes ChangeSet
 * (z. B. „Seite löschen“ als Folge, mehrstufige Werkzeuge). Schritte sind sofort im Zustand sichtbar.
 * Höchstens eine offene Transaktion je Editor; Undo/Redo während offener Transaktion → Fehler.
 */
export interface Transaction {
  readonly labelKey: string;
  execute(command: Command): EcadResult<ChangeSet>;
  /** Fasst alle Schritte zusammen, legt einen Undo-Eintrag an, meldet `onCommitted`. */
  commit(): EcadResult<ChangeSet>;
  /** Nimmt alle Schritte zurück (keine Persistenz, kein Undo-Eintrag). */
  rollback(): void;
  readonly isOpen: boolean;
}

export type ChangeOrigin = 'execute' | 'undo' | 'redo' | 'transaction' | 'rollback' | 'reset';

/** Zustandsänderung für Ansichten (Renderer, Spatial Index, Panels). */
export interface StateChangedEvent {
  readonly state: DocumentState;
  /** Angewendete Teiländerung; bei `reset` leer (alles neu aufbauen). */
  readonly delta: ChangeSet;
  readonly origin: ChangeOrigin;
}

/** Abgeschlossene, zu persistierende Änderung (genau einmal je Execute/Undo/Redo/Commit). */
export interface CommittedEvent {
  readonly changeSet: ChangeSet;
  readonly origin: Exclude<ChangeOrigin, 'rollback' | 'reset'>;
}

export interface DocumentEditorOptions {
  readonly generateId: () => EntityId;
  /** Uhr in ms für Zusammenfassen. Standard `Date.now`. */
  readonly now?: () => number;
  readonly undoLimit?: number;
  readonly mergeWindowMs?: number;
}

/** Editor über einem DocumentState. Implementierung in core (`createDocumentEditor`). */
export interface DocumentEditor {
  getState(): DocumentState;
  execute(command: Command): EcadResult<ChangeSet>;
  beginTransaction(labelKey: string): EcadResult<Transaction>;
  undo(): EcadResult<ChangeSet | null>;
  redo(): EcadResult<ChangeSet | null>;
  canUndo(): boolean;
  canRedo(): boolean;
  /**
   * Das ChangeSet, das `undo()` bzw. `redo()` als Nächstes anwenden würde, ohne etwas zu ändern; `null`, wenn
   * nichts ansteht oder eine Transaktion offen ist. Für `checkEditAllowed` vor Undo und Redo (M10).
   */
  peekUndo(): ChangeSet | null;
  peekRedo(): ChangeSet | null;
  undoLabelKey(): string | null;
  redoLabelKey(): string | null;
  /** Ersetzt den Zustand vollständig (Laden/Resync), leert Undo/Redo, bricht offene Transaktion ab. */
  reset(state: DocumentState): void;
  onStateChanged(listener: (event: StateChangedEvent) => void): Unsubscribe;
  onCommitted(listener: (event: CommittedEvent) => void): Unsubscribe;
}

export type DocumentEditorFactory = (
  state: DocumentState,
  options: DocumentEditorOptions,
) => DocumentEditor;
