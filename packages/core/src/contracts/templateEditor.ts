import type { Command, DocumentState } from './commands';
import type { EntityId, PageFormatId, PageOrientation } from './document';
import type { EcadResult } from './errors';
import type { Box, Point } from './geometry';
import type { Unsubscribe } from './ipc';
import type {
  FrameDefinition,
  TemplateField,
  TemplateGraphic,
  TitleBlockDefinition,
  TitleBlockFieldSource,
} from './titleBlock';

/**
 * Schriftfeld-Editor (M15). Entscheidung: docs/adr/0096-schriftfeld-editor.md. Entwurf mit eigenem Undo wie beim
 * Symbol-Editor; das Projekt ändert sich genau einmal, beim Speichern.
 */
export type TemplateElementRef =
  | { readonly type: 'graphic'; readonly index: number }
  | { readonly type: 'field'; readonly key: string };

/** core `titleblock/editor`: gleiche Form wie `SymbolDraftEditor`. */
export interface TemplateDraftEditor {
  getDraft(): TitleBlockDefinition;
  /** Ungültiges Ergebnis → Fehler, Entwurf unverändert. */
  apply(
    labelKey: string,
    update: (draft: TitleBlockDefinition) => TitleBlockDefinition,
  ): EcadResult<void>;
  undo(): boolean;
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  onChanged(listener: (draft: TitleBlockDefinition) => void): Unsubscribe;
}

/** Reine Änderungen in core; Koordinaten lokal zum Schriftfeld. Jede liefert einen neuen Entwurf. */
export interface TemplateDraftOperations {
  addGraphic(draft: TitleBlockDefinition, graphic: TemplateGraphic): TitleBlockDefinition;
  addField(draft: TitleBlockDefinition, field: Omit<TemplateField, 'key'>): TitleBlockDefinition;
  updateElement(
    draft: TitleBlockDefinition,
    ref: TemplateElementRef,
    patch: Partial<TemplateGraphic> | Partial<Omit<TemplateField, 'key'>>,
  ): TitleBlockDefinition;
  moveElements(
    draft: TitleBlockDefinition,
    refs: readonly TemplateElementRef[],
    delta: Point,
  ): TitleBlockDefinition;
  /** Neue Größe über den umschließenden Kasten; Texthöhen bleiben, Bilder behalten ihr Seitenverhältnis. */
  resizeElement(
    draft: TitleBlockDefinition,
    ref: TemplateElementRef,
    box: Box,
  ): TitleBlockDefinition;
  deleteElements(
    draft: TitleBlockDefinition,
    refs: readonly TemplateElementRef[],
  ): TitleBlockDefinition;
  setFrame(draft: TitleBlockDefinition, patch: Partial<FrameDefinition>): TitleBlockDefinition;
  setSize(draft: TitleBlockDefinition, width: number, height: number): TitleBlockDefinition;
}

/** Auswahlliste der Feldquellen. Texte `templateEditor.source.<Quelle>`, bei Eigenschaften der Schlüssel. */
export interface TemplateSourceChoice {
  readonly source: TitleBlockFieldSource;
  readonly group: 'project' | 'page' | 'structure' | 'revision' | 'custom';
  /** Wert auf der Beispielseite; leer = im Projekt nicht gefüllt. */
  readonly example: string;
}

/** Wo die Vorlage wirkt; steht vor dem Speichern im Dialog. */
export interface TemplateUsage {
  readonly pageIds: readonly EntityId[];
  /** Vorgabe für neue Seiten bzw. Berichtsseiten. */
  readonly projectDefault: boolean;
  readonly reports: boolean;
  /** Seiten, auf denen sich Strompfade ändern; ihre Querverweise nennen danach andere Pfade. */
  readonly changedPathPageIds: readonly EntityId[];
  /**
   * Davon Leitungen mit vergebener Nummer, wenn die Nummernvorlage `{column}` enthält. Nummern ändern sich nie von
   * selbst.
   */
  readonly numberedWires: number;
}

/** Blattgrößen, auf denen Rahmen, Schriftfeld oder Berichtsbereich keinen Platz haben. */
export interface TemplateFitProblem {
  readonly format: PageFormatId;
  readonly orientation: PageOrientation;
  readonly reason: 'frame' | 'titleBlock' | 'reportArea';
}

export interface TemplateEditorFunctions {
  createDraftEditor(initial: TitleBlockDefinition): TemplateDraftEditor;
  listSources(state: DocumentState, pageId: EntityId | null): readonly TemplateSourceChoice[];
  /** `next` = Entwurf; verglichen mit der gespeicherten Fassung. */
  getUsage(state: DocumentState, templateId: EntityId, next: TitleBlockDefinition): TemplateUsage;
  /** Geprüft werden die Formate, die im Projekt vorkommen, samt Berichtsformat. */
  checkFit(
    state: DocumentState,
    templateId: EntityId,
    next: TitleBlockDefinition,
  ): readonly TemplateFitProblem[];
  /**
   * Ein ChangeSet. Mitgelieferte → `builtinModify`; Vorlage inzwischen geändert (`expected`) → `templateChanged`; passt
   * auf eine benutzte Blattgröße nicht → `templateDoesNotFit`.
   */
  updateTemplate(
    templateId: EntityId,
    expected: TitleBlockDefinition,
    next: { readonly name: string; readonly definition: TitleBlockDefinition },
  ): Command;
}
