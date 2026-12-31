import { ArticleFunctionMenuCommands } from './articleFunctionAids';
import { DrawingAidsMenuCommands, type EditorMenuStateM13 } from './drawingAids';
import { TourMenuCommands } from './tour';
import type { ApplyChangesRequest, ApplyChangesResult } from './documentPersistence';
import type { DocumentSnapshot } from './document';
import type { EcadResult } from './errors';
import type { EcadApi, EmptyPayload, NewProjectRequest, ProjectState, Unsubscribe } from './ipc';
import { OutputMenuCommands } from './outputModel';
import type { TitleBlockTemplateFile } from './titleBlock';
import { ArticleMenuCommands } from './articleModel';
import { PlcMenuCommands } from './plcModel';
import { CabinetMenuCommands } from './cabinetModel';
import { ExchangeMenuCommands } from './exchangeIpc';
import { QualityMenuCommands } from './qualityModel';
import { TerminalCableMenuCommands } from './terminalCableModel';

import { ExtensionMenuCommands } from './extensionModel';
import { DeliveryMenuCommands } from './delivery';
/**
 * IPC-Erweiterung M1: Dokumentmodell (docs/adr/0013-datenfluss-dokument-main-renderer.md).
 *
 * Eigene Kanalgruppe mit eigener Validator-Map, damit die M0-Gruppe (ipc.ts) unverändert bleibt.
 * Main MUSS beide Gruppen vollständig registrieren (`IpcRequestValidators` und
 * `DocumentIpcRequestValidators`). Es gelten alle Regeln aus ipc.ts (Renderer nicht vertrauenswürdig,
 * strikte Validierung, keine Dateipfade aus dem Renderer, Antworten als EcadResult).
 *
 * Datenfluss:
 * - Das Modell (DocumentEditor) lebt im Renderer. Nach `document:reset` holt der Renderer den
 *   Schnappschuss (`document:get-snapshot`) und baut daraus den DocumentState.
 * - Jedes abgeschlossene ChangeSet (`onCommitted`) schickt der Renderer sofort und streng
 *   nacheinander per `document:apply-changes`. Fehler → Renderer lädt neu (Resync) und meldet den Fehler.
 * - Vor Speichern/Schließen/Beenden sendet Main `document:flush-requested`; der Renderer beendet bzw.
 *   verwirft offene Werkzeug-Transaktionen (Rollback), wartet auf ausstehende `apply-changes` und
 *   antwortet mit `document:flush-completed`. Main wartet höchstens `DocumentIpcLimits.flushTimeoutMs`;
 *   bei Zeitüberschreitung wird trotzdem gespeichert und eine Warnung geloggt.
 */

export const DocumentIpcInvokeChannels = {
  documentGetSnapshot: 'document:get-snapshot',
  documentApplyChanges: 'document:apply-changes',
  documentFlushCompleted: 'document:flush-completed',
  /** Öffnet Dialog „Projektvorlage wählen“ (*.ecad), fragt vorher nach ungespeicherten Änderungen. */
  projectNewFromTemplate: 'project:new-from-template',
  /** Öffnet Dialog, liest/prüft `*.ecadframe.json`, liefert die Vorlage; Hinzufügen macht der Renderer per ChangeSet. */
  titleBlockImport: 'title-block:import',
  /** Speichern-Dialog, schreibt die übergebene Vorlage als `*.ecadframe.json`. */
  titleBlockExport: 'title-block:export',
} as const;

export const DocumentIpcEventChannels = {
  /** Neue Sitzung oder Sitzung geschlossen: Renderer verwirft Modell und Undo und lädt ggf. neu. */
  documentReset: 'document:reset',
  documentFlushRequested: 'document:flush-requested',
  /** Menüeintrag/Tastenkürzel aus dem nativen Menü, das der Renderer ausführt (Undo lebt im Renderer). */
  editorMenuCommand: 'editor:menu-command',
} as const;

/** Renderer → Main ohne Antwort. */
export const DocumentIpcSendChannels = {
  /** Zustand für Menüeinträge (aktiv/inaktiv, Undo-Beschriftung). Main baut das Menü daraus neu. */
  editorMenuState: 'editor:menu-state',
} as const;

export type DocumentIpcSendChannel =
  (typeof DocumentIpcSendChannels)[keyof typeof DocumentIpcSendChannels];

/** Befehle aus dem Menü „Bearbeiten“/„Ansicht“, ausgeführt im Renderer. Nur ergänzen, nie umbenennen. */
export const EditorMenuCommands = [
  'undo',
  'redo',
  'delete',
  'selectAll',
  'zoomToFit',
  'zoomIn',
  'zoomOut',
  'toggleGrid',
  'toggleSnap',
  'projectProperties',
  'pageProperties',
  // M2
  'cut',
  'copy',
  'paste',
  'duplicate',
  'rotate',
  'mirrorHorizontal',
  'mirrorVertical',
  'placeSymbol',
  'properties',
  'renumberDevices',
  'symbolEditor',
  'importSymbolLibrary',
  'exportSymbolLibrary',
  'updateSymbolsFromLibrary',
  // M3 (docs/plans/M3.md, T8/T9)
  'drawWire',
  'placePotentialConnector',
  'placeContinuation',
  'managePotentials',
  'numberWires',
  'rerouteWires',
  'highlightNet',
  'checkProject',
  'exportNetlist',
  'toggleWireColors',
  // M4 (docs/plans/M4.md, T6)
  'followCrossReference',
  'navigateBack',
  'navigateForward',
  // M5 (docs/plans/M5.md, T10; Integration nach terminalCableModel.ts)
  ...TerminalCableMenuCommands,
  // M6 (docs/plans/M6.md, T11; Integration nach articleModel.ts)
  ...ArticleMenuCommands,
  // M7 (docs/plans/M7.md, T8; Integration nach plcModel.ts)
  ...PlcMenuCommands,
  ...CabinetMenuCommands,
  // M9 (docs/plans/M9.md, T6; Integration nach exchangeIpc.ts)
  ...ExchangeMenuCommands,
  // M10 (docs/plans/M10.md, T8; Integration nach qualityModel.ts)
  ...QualityMenuCommands,
  // M11: Makros, Erweiterungen, Skripte
  ...ExtensionMenuCommands,
  // M12 (Integration nach delivery.ts)
  ...DeliveryMenuCommands,
  // M13 (Integration nach drawingAids.ts)
  ...DrawingAidsMenuCommands,
  // M14 (Integration nach articleFunctionAids.ts)
  ...ArticleFunctionMenuCommands,
  // M15 (Integration nach outputModel.ts)
  ...OutputMenuCommands,
  // Führung durch das Programm (Integration nach tour.ts)
  ...TourMenuCommands,
  // M15: „Datei › Speichern“, solange ein Ziel Vorrang hat (ADR 0098); sonst speichert Main selbst.
  'save',
] as const;
export type EditorMenuCommand = (typeof EditorMenuCommands)[number];

export interface EditorMenuCommandEvent {
  readonly command: EditorMenuCommand;
}

export interface EditorMenuState extends EditorMenuStateM13 {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** i18n-Schlüssel des nächsten Undo/Redo-Schritts (für „Rückgängig: Linie zeichnen“) oder `null`. */
  readonly undoLabelKey: string | null;
  readonly redoLabelKey: string | null;
  readonly hasSelection: boolean;
  readonly gridVisible: boolean;
  readonly snapEnabled: boolean;
  /** M2 (optional, damit M1-Sender gültig bleiben): Zwischenablage nicht leer. */
  readonly canPaste?: boolean | undefined;
  /** M2: Auswahl enthält drehbare/spiegelbare Objekte auf nicht gesperrten Layern. */
  readonly canTransform?: boolean | undefined;
  /** M2: Auswahl enthält Symbolinstanzen mit Betriebsmittel (für „Neu kennzeichnen“). */
  readonly hasDeviceSelection?: boolean | undefined;
  /** M3: Auswahl enthält Leitungen (Nummerieren, Neu routen, Attribute). */
  readonly hasWireSelection?: boolean | undefined;
  /** M3: Ansicht „Leitungen in Aderfarbe“ aktiv (Häkchen im Menü). */
  readonly wireColorsVisible?: boolean | undefined;
  /** M4: Auswahl ist genau ein Objekt mit Querverweiszielen („Querverweis folgen“). */
  readonly canFollowCrossReference?: boolean | undefined;
  /** M4: Navigationsverlauf (Sprünge über Querverweise, Navigator, Meldungen) zurück/vor möglich. */
  readonly canNavigateBack?: boolean | undefined;
  readonly canNavigateForward?: boolean | undefined;
  /** M11: `false` auf Übersichtsplan, Fluidplan und Fließbild (kein Potenzial, keine Klemme, kein Kabel). */
  readonly electricalPage?: boolean | undefined;
  /** M14: genau ein Gerät mit gezeichneten Anschlüssen gewählt („Artikel vorschlagen“). */
  readonly canSuggestArticle?: boolean | undefined;
  /** M14: genau ein Gerät mit zugeordnetem Artikel gewählt („Artikel tauschen“). */
  readonly canSwapArticle?: boolean | undefined;
  /** M15: `false` ohne angezeigte Seite (Drucken und Bild einfügen sind dann ausgegraut). */
  readonly hasPage?: boolean | undefined;
  /** M15: Ein Ziel (Makro-Werkstatt) nimmt die Befehle; „Speichern“ gilt ihm, „Speichern unter“ ruht. */
  readonly menuTarget?: boolean | undefined;
}

export type DocumentIpcInvokeChannel =
  (typeof DocumentIpcInvokeChannels)[keyof typeof DocumentIpcInvokeChannels];
export type DocumentIpcEventChannel =
  (typeof DocumentIpcEventChannels)[keyof typeof DocumentIpcEventChannels];

export const DocumentIpcLimits = {
  /** Maximale serialisierte Größe eines apply-changes-Payloads (Bytes, grob über JSON-Länge geprüft). */
  applyChangesMaxBytes: 64 * 1024 * 1024,
  flushTimeoutMs: 2_000,
} as const;

export interface FlushCompletedRequest {
  readonly requestId: string;
  /** Sitzungsrevision nach dem letzten bestätigten apply-changes. */
  readonly revision: number;
}

export interface TitleBlockExportRequest {
  readonly file: TitleBlockTemplateFile;
}

/** Nutzlast von `document:reset`: aktive Sitzung oder `null` (kein Projekt). */
export type DocumentResetEvent = { readonly sessionId: string; readonly revision: number } | null;

export interface FlushRequestedEvent {
  readonly requestId: string;
}

export interface DocumentIpcInvokeMap {
  'document:get-snapshot': { request: EmptyPayload; response: DocumentSnapshot };
  'document:apply-changes': { request: ApplyChangesRequest; response: ApplyChangesResult };
  'document:flush-completed': { request: FlushCompletedRequest; response: null };
  'project:new-from-template': { request: NewProjectRequest | undefined; response: ProjectState };
  'title-block:import': { request: EmptyPayload; response: TitleBlockTemplateFile };
  'title-block:export': { request: TitleBlockExportRequest; response: null };
}

export interface DocumentIpcEventMap {
  'document:reset': DocumentResetEvent;
  'document:flush-requested': FlushRequestedEvent;
  'editor:menu-command': EditorMenuCommandEvent;
}

export interface DocumentIpcSendMap {
  'editor:menu-state': EditorMenuState;
}

export type DocumentIpcRequest<C extends DocumentIpcInvokeChannel> =
  DocumentIpcInvokeMap[C]['request'];
export type DocumentIpcResponse<C extends DocumentIpcInvokeChannel> = EcadResult<
  DocumentIpcInvokeMap[C]['response']
>;

export type DocumentIpcSendValidators = {
  readonly [C in DocumentIpcSendChannel]: (payload: unknown) => EcadResult<DocumentIpcSendMap[C]>;
};

/** Laufzeitvalidierung in Main, vollständig je Kanal (wie `IpcRequestValidators`). ChangeSets prüft core `validateChangeSet`. */
export type DocumentIpcRequestValidators = {
  readonly [C in DocumentIpcInvokeChannel]: (payload: unknown) => EcadResult<DocumentIpcRequest<C>>;
};

export interface EcadDocumentApi {
  getSnapshot(): Promise<DocumentIpcResponse<'document:get-snapshot'>>;
  applyChanges(
    request: ApplyChangesRequest,
  ): Promise<DocumentIpcResponse<'document:apply-changes'>>;
  flushCompleted(
    request: FlushCompletedRequest,
  ): Promise<DocumentIpcResponse<'document:flush-completed'>>;
  newProjectFromTemplate(
    request?: NewProjectRequest,
  ): Promise<DocumentIpcResponse<'project:new-from-template'>>;
  importTitleBlock(): Promise<DocumentIpcResponse<'title-block:import'>>;
  exportTitleBlock(
    request: TitleBlockExportRequest,
  ): Promise<DocumentIpcResponse<'title-block:export'>>;
  onReset(listener: (event: DocumentResetEvent) => void): Unsubscribe;
  onFlushRequested(listener: (event: FlushRequestedEvent) => void): Unsubscribe;
  onMenuCommand(listener: (event: EditorMenuCommandEvent) => void): Unsubscribe;
  /** Fire-and-forget; Main drosselt (höchstens ein Menü-Neuaufbau je 100 ms). */
  sendMenuState(state: EditorMenuState): void;
}

/**
 * Renderer-API ab M1. Der Preload exponiert dieses Objekt (eingefroren) als `window.ecad`;
 * `global.d.ts` typisiert `window.ecad` ab M1 als `EcadRendererApi`.
 */
export interface EcadRendererApi extends EcadApi {
  readonly document: EcadDocumentApi;
}
