import {
  approximateTextMetrics,
  assignedWireIds,
  copyToClipboard,
  createPlacementWiringLookup,
  deleteAndCloseWires,
  findWiringNotices,
  planPlacementWiring,
  sequenceCommands,
  wirePlacedObjects,
  createObjects,
  createStateDesignationFormatter,
  createSymbolLayoutResolver,
  updateWires,
  deleteObjects,
  drawWire,
  drawWires,
  getMovableTexts,
  getPageDiscipline,
  hitMovableText,
  insertMacro,
  moveText,
  resetAllTexts,
  resetTexts,
  duplicateObjects,
  ecadError,
  findClipboardDroppedViews,
  FunctionDefinitions,
  getOrderedPages,
  imagePlaceholderCommands,
  moveObjects,
  moveWireSegment,
  pasteObjects,
  placeCabinetView,
  placeCableDefinition,
  placeDeviceFromArticle,
  placeImage,
  placeSymbol,
  resolveStripSlots,
  reconnectWireEnd,
  removeWireNumbers,
  rerouteWires,
  setWireVertices,
  transformObjects,
  updateImage,
  updateJunction,
  wirePoints,
  type BoundPageQueries,
} from '@ecad/core';
import { builtinLibraries } from '@ecad/symbols';
import {
  buildAffectedItems,
  buildObjectItems,
  buildPageDisplayList,
  buildSymbolPreview,
  movableTextOverlayCommands,
  panBy,
  wheelFactor,
  zoomAt,
  type ScreenRenderer,
} from '@ecad/render';
import {
  AutoConnectDefault,
  BuiltinIds,
  type Box,
  type Camera,
  type ChangeSet,
  type Command,
  type CommandStep,
  type PlacementPart,
  type PlacementWiringLookup,
  type PlacementWiringOptions,
  type PlacementWiringPlan,
  type WiringNotice,
  type CrossReferenceHitRegion,
  type CrossReferenceTarget,
  type CrossReferenceUpdate,
  type DeviceAssignment,
  type DocumentState,
  type DrawCommand,
  type EcadError,
  type EcadResult,
  type EntityChange,
  type EntityId,
  type ImageRef,
  type ImagePlacement,
  type PageTabAction,
  type PageTabs,
  type JunctionStyle,
  type Language,
  type MovableText,
  type MovableTextRef,
  type OverlayState,
  type PageObject,
  type PageObjectKind,
  type PotentialAssignment,
  type SnapKind,
  RoutingPerformanceBudget,
  type PageDisplayList,
  type PageRenderer,
  type PasteDesignationMode,
  type ProjectInfo,
  type ProjectPageNumbering,
  type AssignArticleInput,
  type SymbolDefinition,
  type PlaceSymbolInput,
  type SymbolInstanceObject,
  type SymbolPreviewList,
  type SymbolRotation,
  type SymbolSource,
  type Transaction,
  type Unsubscribe,
  type Vec2,
  type ViewOptions,
  type ClipboardPayload,
  type LinePreset,
  type Macro,
  type PageDiscipline,
  LinePresets,
} from '@ecad/core/contracts';
import type { ClipboardStore } from '../clipboard/ClipboardStore';
import { defaultImageSize } from '../images/imageSize';
import {
  hitImageCorner,
  imageGripCommands,
  resizeImageBox,
  type ImageBox,
  type ImageCorner,
} from './imageGrips';
import {
  cabinetViewGhost,
  cabinetViewsOnPage,
  changesCabinetViews,
  isInCabinetView,
} from './cabinetTool';
import {
  cableLinePreview,
  cableLinePreviewCommands,
  type CableLinePreview,
  type CableLineRequest,
} from './cableLineTool';
import { placePlcRepresentation, type PlcPlacement } from './plcPlacement';
import { placeStripRepresentation, stripProbeCommand, type StripPlacement } from './stripPlacement';
import type { CrossReferenceFlushEvent, DocumentAdapter } from '../document/DocumentAdapter';
import {
  CrossReferenceHitIndex,
  crossReferenceTargetsOf,
} from '../navigation/crossReferenceNavigation';
import { EmptyPageTabs, reducePageTabs } from '../tabs/pageTabs';
import { NavigationHistory, type NavigationLocation } from '../navigation/NavigationHistory';
import { gridPivot, translateCommands, translateVecs, unionBoxes } from './commandGeometry';
import {
  connectorGhostCommands,
  nextDirection,
  placeConnectorCommand,
  settlePlacement,
  type ConnectorPlacement,
} from './connectorTool';
import {
  confirmedPlan,
  connectorPart,
  createdSymbolParts,
  moveParts,
  planCommands,
} from './wiringPreview';
import {
  buildObject,
  isDrawingTool,
  previewCommands,
  requiredPoints,
  type DrawingToolKind,
  type ToolKind,
} from './tools';
import { devicePreviewTexts } from './previewTexts';
import type { DraggedFunction } from '../symbols/dragState';
import type { Point } from './types';
import {
  gripCommands,
  hitGrip,
  hitSegment,
  moveVertex,
  polylineCommand,
  segmentOffset,
  shiftSegment,
  type WireGrip,
} from './wireEdit';
import {
  addSweepHit,
  addWaypoint,
  finishAtLastWaypoint,
  finishInput,
  isAnchorHit,
  pairInputs,
  resolveWireTarget,
  sameTarget,
  startWire,
  stretchPreview,
  sweepPreviewCommands,
  updatePreview,
  wirePreviewCommands,
  WirePreviewStroke,
  type WireDrawing,
  type WireTargetHit,
} from './wireTool';
import {
  connectionPoints,
  netHighlightOnPage,
  netOfSeed,
  netPotentialNames,
  openEndPoints,
  seedOfTarget,
  type NetHighlightOverlay,
  type NetSeed,
} from './wiringOverlay';
import { draggedOffset, hasMovedTexts, nudgedOffset, storedOffset } from './textMove';

/** Darstellungen (Objekt-IDs) eines Leisteneintrags vor und nach der Änderung, ohne Duplikate. */
function entryUsage(
  state: DocumentState,
  previous: DocumentState | undefined,
  entryId: EntityId,
): Set<EntityId> {
  const out = new Set<EntityId>();
  for (const u of state.getStripEntryUsage(entryId)) out.add(u.objectId);
  for (const u of previous?.getStripEntryUsage(entryId) ?? []) out.add(u.objectId);
  return out;
}

/** Darstellungen (Objekt-IDs) eines SPS-Kanals vor und nach der Änderung, ohne Duplikate. */
function channelUsage(
  state: DocumentState,
  previous: DocumentState | undefined,
  channelId: EntityId,
): Set<EntityId> {
  const out = new Set<EntityId>();
  for (const u of state.getPlcChannelUsage(channelId)) out.add(u.objectId);
  for (const u of previous?.getPlcChannelUsage(channelId) ?? []) out.add(u.objectId);
  return out;
}

/** 100 % = 1:1 bei 96 dpi: Bildschirmpixel je 1/100 mm. */
export const ScaleAt100Percent = 96 / 25.4 / 100;

/** Pixelabstände für Treffer, Fang und Ziehschwelle. */
/** Bezeichnung eines Objekts für die Ansage der Statuszeile. */
function announcedName(state: DocumentState, object: PageObject): string {
  if (object.kind === 'symbol') {
    const device = object.deviceId === null ? undefined : state.devices.get(object.deviceId);
    return device === undefined
      ? ''
      : createStateDesignationFormatter(state)(device, { mode: 'full' });
  }
  if (object.kind === 'text') return object.content.slice(0, 40);
  if (object.kind === 'wire') return object.attributes.number;
  return '';
}

/** Dasselbe Symbol mit anderen Anschlussnamen, nur für Vorschauen. */
export function withConnectionNames(
  def: SymbolDefinition,
  names: Readonly<Record<string, string>> | undefined,
): SymbolDefinition {
  if (names === undefined || Object.keys(names).length === 0) return def;
  return {
    ...def,
    connections: def.connections.map((c) => ({ ...c, defaultName: names[c.id] ?? c.defaultName })),
  };
}

/** Neu gesetztes Symbol eines ChangeSets. */
function createdSymbol(changeSet: {
  readonly changes: readonly EntityChange[];
}): SymbolInstanceObject | null {
  for (const c of changeSet.changes) {
    if (c.kind === 'pageObject' && c.before === null && c.after?.kind === 'symbol') return c.after;
  }
  return null;
}

/** M14: Gerät aus Artikel, vorher gegebenenfalls das Zubehör ergänzen; ein Undo-Schritt. */
function articleCommand(place: PlaceSymbolInput, article: ArticlePlacement): Command {
  const command = placeDeviceFromArticle({ place, article: article.assign });
  return article.before === undefined
    ? command
    : sequenceCommands(command.labelKey, article.before, () => command);
}

const HitTolerancePx = 6;
/** M13: Trefferradius der Linien des Kontaktspiegels (Textzeilen zählen genau). */
const MirrorLineTolerancePx = 3;
/** M4: Trefferradius der Querverweis-Klickbereiche (kleiner: Zeilen des Kontaktspiegels liegen eng). */
const CrossReferenceTolerancePx = 2;
const SnapRadiusPx = 10;
const DragThresholdPx = 3;
/** Kantenlänge der Griffe an Knickpunkten/Enden einer ausgewählten Leitung. */
const GripSizePx = 8;
/** Ohne neue Suche verlängerte Vorschau, solange die letzte Route das Budget überschritt. */
const SlowRouteRetryMs = 100;
/** Ablagepunkt (Bildschirm) samt der beim Ablegen gehaltenen Zusatztasten (M13). */
export type DropPoint = Vec2 & { readonly ctrl?: boolean; readonly alt?: boolean };

/**
 * M13: Bewegte Objekte samt den Leitungen, die an ihnen hängen (auch nur an einem Ende mitgezogene). Das
 * Einsetzen beim Verschieben übergeht sie.
 */
function movedWith(state: DocumentState, ids: readonly EntityId[]): Set<EntityId> {
  const out = new Set(ids);
  for (const id of ids) for (const wire of state.getAttachedWireIds(id)) out.add(wire);
  return out;
}

/** Dauer der Sprungmarkierung nach „Querverweis folgen“ bzw. Zurück/Vor (M4). */
export const JumpMarkerMs = 1_000;

export interface SelectionAnnouncement {
  readonly kind: PageObjectKind;
  /** Kennzeichen, Text oder Nummer; '' ohne Bezeichnung. */
  readonly name: string;
  readonly index: number;
  readonly count: number;
}

export interface EditorStatus {
  /** M15: offene Reiter. */
  readonly tabs: PageTabs;
  readonly pageId: EntityId | null;
  readonly tool: ToolKind;
  readonly cursor: Vec2 | null;
  readonly zoomPercent: number;
  readonly objectCount: number;
  readonly selectionCount: number;
  readonly gridVisible: boolean;
  readonly snapEnabled: boolean;
  /** Hinweis des aktiven Werkzeugs (Anzahl bisher geklickter Punkte). */
  readonly toolPoints: number;
  /** M2: Symbol wird platziert (Vorschau am Cursor). */
  readonly placing: boolean;
  /** M14: Funktion eines Geräts am Zeiger und Zahl der noch zu setzenden, sonst `null`. */
  readonly placingFunction: { readonly label: string; readonly count: number } | null;
  /** M11: Name des Makros, das gerade am Cursor hängt, bzw. `null`. */
  readonly placingMacro: string | null;
  /** M11: Linienart, mit der auf dieser Seite gezogen wird (nur nicht elektrische Seiten) bzw. `null`. */
  readonly linePreset: LinePreset | null;
  /** M2: Zwischenablage wird eingefügt (Vorschau am Cursor). */
  readonly pasting: boolean;
  /** M2: zählt jede Änderung der Auswahl (für Eigenschaftenfenster und Menüzustand). */
  readonly selectionRevision: number;
  /** M12: per Tastatur gewähltes Objekt (N, Umschalt+N) für die Ansage der Statuszeile, sonst `null`. */
  readonly announcement: SelectionAnnouncement | null;
  /** M3: Ansicht „Leitungen in Aderfarbe“. */
  readonly wireColors: boolean;
  /** M3: hervorgehobenes Netz (Name) bzw. `null`. */
  readonly netName: string | null;
  /** M3: Potenziale des hervorgehobenen Netzes (direkt und weitergegeben). */
  readonly netPotentials: readonly string[];
  /** M3: eine Leitung wird gerade gezogen. */
  readonly wireDrawing: boolean;
  /** M3: Art des aktuell gefangenen Punkts (Fangmarke) bzw. `null`. */
  readonly snapKind: SnapKind | null;
  /** M3: freie Leitungsenden auf der aktuellen Seite (markiert). */
  readonly openEnds: number;
  /** M3 T9: Schwere der auf dieser Seite markierten Meldung der Regelprüfung bzw. `null`. */
  readonly ruleMarker: 'error' | 'warning' | 'info' | null;
  /** M4: Zieltext des Querverweises unter dem Mauszeiger (Hinweis „Doppelklick springt“) oder `null`. */
  readonly crossReferenceHint: string | null;
  /** M4: Navigationsverlauf Zurück/Vor möglich. */
  readonly canNavigateBack: boolean;
  readonly canNavigateForward: boolean;
  /**
   * M5: Vorschau der Kabeldefinitionslinie – gekreuzte Leitungen und davon zuordenbare (Aderzuordnung
   * beim Absetzen) bzw. `null`, solange keine Linie gezogen wird.
   */
  readonly cableLine: { readonly crossed: number; readonly assignable: number } | null;
  /** M8: eine Schrankansicht wird eingefügt (Vorschau am Cursor). */
  readonly placingCabinetView: boolean;
  /** M8: Hinweis der Zeichenfläche (i18n-Schlüssel) bis zum nächsten Klick oder Werkzeugwechsel. */
  readonly notice: EditorNotice | null;
  /** M13: „Löschen und Leitung schließen“ ist wählbar (siehe `canCloseWires`). */
  readonly canCloseWires: boolean;
  /** M13: Hinweis zum gewählten Text (i18n-Schlüssel) bzw. `null` ohne Textwahl. */
  readonly textHint: 'textMove.selected' | 'textMove.deleteIgnored' | null;
  /** M13: Der gewählte Text ist verschoben („Text zurücksetzen“). */
  readonly canResetText: boolean;
  /** M13: Ein ausgewähltes Objekt hat verschobene Texte („Alle Texte … zurücksetzen“). */
  readonly canResetAllTexts: boolean;
}

/** M8: Hinweis der Zeichenfläche, angezeigt von der Statusleiste. */
export interface EditorNotice {
  readonly key: 'cabinet.editor.viewsDropped' | 'cabinet.editor.noDimensionInView';
  /** Anzahl für die Mehrzahlform. */
  readonly count?: number;
}

export interface EditorContext {
  readonly projectInfo: ProjectInfo | null;
  readonly translate: (key: string) => string;
  readonly language: Language;
  /** M6: Blatt x von y einer Schaltplanseite im Projekt inkl. Berichtsseiten (Schriftfeld `page.index`/`page.count`). */
  readonly pageNumbering?: ((pageId: EntityId) => ProjectPageNumbering | undefined) | undefined;
}

/** Ergebnis eines Platzierens: Instanz und Betriebsmittel (für den BMK-Dialog bei abgeschalteter Auto-BMK). */
export interface SymbolPlacedEvent {
  readonly objectId: EntityId;
  readonly deviceId: EntityId | null;
  readonly needsDesignation: boolean;
}

/** Was platziert werden soll. `device: 'auto'` = neues Betriebsmittel bzw. keines (je nach Funktion). */
export interface PlacementRequest {
  readonly source: SymbolSource;
  readonly device: DeviceAssignment | 'auto';
  /**
   * M5: Klemmen-/Steckersymbol einer Leiste zuordnen (Befehl `placeStripSymbol`, ein Undo-Schritt je
   * Klick). Nach dem ersten Absetzen mit neuer Leiste gelten weitere Klicks für diese Leiste.
   */
  readonly strip?: StripPlacement | undefined;
  /**
   * M7: SPS-Symbol an eine Baugruppe setzen (Befehl `placePlcSymbol`, ein Undo-Schritt je Klick). Weitere
   * Klicks belegen die nächsten freien Kanäle.
   */
  readonly plc?: PlcPlacement | undefined;
  /** M14: neues Gerät aus diesem Artikel (`placeDeviceFromArticle`); `device` muss dann `new` sein. */
  readonly article?: ArticlePlacement | undefined;
  /** M14: gewählte Pole des Vorrats (`StockPole.key`), nur mit `existing`. */
  readonly preferredFunctions?: readonly string[] | undefined;
  /** M14: Anschlussnamen der Vorschau am Zeiger, soweit sie von denen des Symbols abweichen. */
  readonly previewNames?: Readonly<Record<string, string>> | undefined;
  /** M14: Folge von Funktionen; nach jedem Absetzen hängt die nächste am Zeiger. */
  readonly sequence?: PlacementSequence | undefined;
}

/** Änderungen, die den Vorrat eines Geräts betreffen können (M14). */
const StockChanges: ReadonlySet<EntityChange['kind']> = new Set([
  'article',
  'articleAssignment',
  'settings',
]);

export interface ArticlePlacement {
  readonly assign: Omit<AssignArticleInput, 'owners'>;
  /** Läuft im selben Undo-Schritt davor (fehlende Angaben am Zubehör ergänzen). */
  readonly before?: Command | undefined;
}

/** M14: Was nach dem Absetzen kommt. Ohne Folge bleibt dasselbe Symbol am Zeiger. */
export interface PlacementSequence {
  /** Funktion am Zeiger, z. B. „Schließer 13/14“; `null` ohne Anzeige. */
  readonly label: string | null;
  /** Noch zu setzende Funktionen, die am Zeiger eingeschlossen. */
  readonly count: number;
  /**
   * Unmittelbar vor dem Absetzen neu bestimmt, weil sich das Gerät geändert haben kann; `null` beendet das Platzieren.
   */
  readonly current?: (() => PlacementRequest | null) | undefined;
  /** Nächster Schritt nach dem Absetzen von `objectId`; `null` = fertig. */
  readonly next: (objectId: EntityId) => PlacementRequest | null;
}

/** M11: Makro, das am Cursor hängt (docs/plans/M11.md, T8). */
export interface MacroPlacement {
  readonly macro: Macro;
  readonly values: Readonly<Record<string, string>>;
  readonly deviceTargets: Readonly<Record<EntityId, EntityId>>;
  readonly plcTargets: Readonly<Record<EntityId, EntityId>>;
  /** Zeichnung relativ zum Bezugspunkt. */
  readonly ghost: readonly DrawCommand[];
}

/** M5: Ergebnis der Kabeldefinitionslinie (Rückmeldung „x von n Leitungen zugeordnet“). */
/** M15: Bild, das am Zeiger hängt. */
export interface ImagePlacementRequest extends Pick<ImagePlacement, 'quarterTurns' | 'mirrored'> {
  readonly image: ImageRef;
}

export interface CableDefinitionPlacedEvent {
  readonly objectId: EntityId | null;
  readonly crossed: number;
  readonly assigned: number;
}

/** M13: Eingaben der Vorschau für `planPlacementWiring`. */
interface WiringJob {
  /** Anhängsel bzw. Ziehen, zu dem der zwischengespeicherte Plan gehört. */
  readonly owner: object;
  /** Lage, Drehung und Schalter. */
  readonly key: string;
  readonly options: PlacementWiringOptions;
  readonly ignoreIds?: ReadonlySet<EntityId>;
  readonly parts: () => readonly PlacementPart[];
  /** Befehl des Klicks für den Probelauf (nur bei Klemmen mit Leistenzuordnung). */
  readonly probe?: (lookup: PlacementWiringLookup) => Command;
}

/** Kennzahlen der Auswahl für Menüs (Aktivierung von Drehen, Neu kennzeichnen …). */
export interface SelectionInfo {
  readonly count: number;
  readonly hasDevice: boolean;
  readonly transformable: boolean;
  readonly symbolCount: number;
  /** M3: ausgewählte Leitungen bzw. Knoten. */
  readonly wireIds: readonly EntityId[];
  readonly junctionIds: readonly EntityId[];
  /** M4: Ziele von „Querverweis folgen“ (nur bei genau einem ausgewählten Objekt, sonst leer). */
  readonly crossReferenceTargets: readonly CrossReferenceTarget[];
  /**
   * M5: ausgewählte lose Klemmen-/Stift-/Buchsensymbole (Slots vorhanden, keine Leistenzuordnung) für
   * „In Klemmenleiste übernehmen“.
   */
  readonly looseTerminalIds: readonly EntityId[];
}

/** M8: Ziel eines Doppelklicks auf eine Schrankansicht. */
export interface CabinetViewTarget {
  readonly cabinetId: EntityId;
  readonly surfaceId: EntityId;
  readonly objectId: EntityId;
}

/** M4: Optionen für `revealObject`. */
export interface RevealOptions {
  /** Aktuellen Ort im Navigationsverlauf merken (Standard `true`). */
  readonly record?: boolean;
  /** Zielobjekt kurz markieren (`jumpMarker`, Standard `false`). */
  readonly marker?: boolean;
  /** M15: Seite in einem neuen Reiter zeigen (ADR 0099). */
  readonly newTab?: boolean;
}

export interface EditorCallbacks {
  /** Fragt den Text für das Text-Werkzeug ab; `null` = abgebrochen. */
  promptText(): Promise<string | null>;
  /** Fehler eines Befehls (gesperrter Layer, ungültige Änderung …). */
  onError(error: EcadError): void;
  /** Dialog „Kennzeichen beibehalten / neu vergeben“; `null` = abgebrochen. */
  choosePasteMode?(defaultMode: PasteDesignationMode): Promise<PasteDesignationMode | null>;
  onSymbolPlaced?(event: SymbolPlacedEvent): void;
  /** Eingefügt: Zustand VOR dem Einfügen und die Nutzlast (M6: Hinweis bei abweichenden Artikeln). */
  onPasted?(before: DocumentState, payload: ClipboardPayload): void;
  /** Rechtsklick auf der Zeichenfläche (Bildschirmkoordinaten des Fensters). */
  onContextMenu?(position: { readonly x: number; readonly y: number }): void;
  /**
   * M7: Ein Symbol wurde auf die Zeichenfläche gezogen; `true` = die Oberfläche fragt erst nach (Baugruppe und
   * Kanal) und platziert dann selbst an `at` (`placeOnce`).
   */
  onSymbolDropped?(source: SymbolSource, at: DropPoint): boolean;
  /** M14: freie Funktion eines Geräts auf die Zeichenfläche gezogen; die Oberfläche setzt sie dort (`placeOnce`). */
  onFunctionDropped?(fn: DraggedFunction, at: DropPoint): void;
  /** Taste „I“ im Canvas: Symbolbibliothek zeigen. */
  onShowLibrary?(): void;
  /** M8: Doppelklick auf eine Schrankansicht öffnet das Fenster „Schaltschrankaufbau“. */
  onOpenCabinet?(target: CabinetViewTarget): void;
  /** M5: Kabeldefinitionslinie abgesetzt (Rückmeldung der Aderzuordnung). */
  onCableDefinitionPlaced?(event: CableDefinitionPlacedEvent): void;
  /** M13: Nach Einsetzen oder Schließen gingen Nummern, Adern oder Attribute verloren. */
  onWiringNotices?(notices: readonly WiringNotice[]): void;
  /** M15: Für einen neuen Reiter wurde der am längsten unbenutzte geschlossen. */
  onTabLimit?(): void;
}

export interface EditorControllerDeps {
  readonly adapter: DocumentAdapter;
  readonly renderer: PageRenderer & Partial<Pick<ScreenRenderer, 'setDragging'>>;
  readonly getContext: () => EditorContext;
  readonly callbacks: EditorCallbacks;
  /** Zwischenablage (Speicher des Renderers). */
  readonly clipboard?: ClipboardStore | undefined;
  /** Abstand der Seitenränder zum Rand des Viewports beim Einpassen ist Sache des Renderers. */
  readonly requestFrame?: (cb: () => void) => number;
}

/** Laufendes Platzieren (Vorschau am Cursor). */
interface ActivePlacement {
  request: PlacementRequest;
  readonly def: SymbolDefinition;
  rotation: SymbolRotation;
  mirrored: boolean;
  preview: SymbolPreviewList;
  position: Vec2 | null;
}

type Interaction =
  | { readonly type: 'idle' }
  | { readonly type: 'pan'; lastX: number; lastY: number }
  | {
      readonly type: 'press';
      readonly startPx: Vec2;
      readonly startPage: Vec2;
      readonly hitId: EntityId | null;
      readonly shift: boolean;
      /** M13: Text unter dem Zeiger. */
      readonly text: MovableTextRef | null;
    }
  | {
      /** M13: Text ziehen (Vorschau im Overlay, ein Befehl beim Loslassen). */
      readonly type: 'textDrag';
      readonly text: MovableText;
      readonly startPage: Vec2;
      page: Vec2;
    }
  | {
      readonly type: 'box';
      readonly startPx: Vec2;
      readonly startPage: Vec2;
      readonly shift: boolean;
    }
  | {
      readonly type: 'move';
      readonly tx: Transaction;
      readonly ids: readonly EntityId[];
      /** Stand vor dem Ziehen (M13: Hinweise). */
      readonly before: DocumentState;
      readonly startPage: Vec2;
      applied: Vec2;
    }
  | {
      /** M3: Griff einer ausgewählten Leitung ziehen (Vorschau im Overlay, Befehl beim Loslassen). */
      readonly type: 'grip';
      readonly wireId: EntityId;
      readonly grip: WireGrip;
      readonly points: readonly Point[];
      preview: readonly Point[];
      target: WireTargetHit | null;
    }
  | {
      /** M3: Segment einer ausgewählten Leitung senkrecht verschieben. */
      readonly type: 'segment';
      readonly wireId: EntityId;
      readonly index: number;
      readonly points: readonly Point[];
      readonly startPage: Vec2;
      offset: number;
    }
  | {
      /** M15: Eckgriff eines Bilds ziehen (Vorschau im Overlay, ein Befehl beim Loslassen). */
      readonly type: 'imageResize';
      readonly objectId: EntityId;
      readonly corner: ImageCorner;
      readonly box: ImageBox;
      preview: ImageBox;
    }
  | { readonly type: 'sweep' };

/**
 * Bedienlogik der Zeichenfläche (ohne React): Werkzeuge, Auswahl, Kamera, Fang, Vorschau.
 * Alle Änderungen am Dokument laufen über Commands des `DocumentAdapter`.
 */
export class EditorController {
  readonly #deps: EditorControllerDeps;
  #tool: ToolKind = 'select';
  #points: Point[] = [];
  #pageId: EntityId | null = null;
  /** M15: Reiter; der aktive zeigt immer `#pageId`. */
  #tabs: PageTabs = EmptyPageTabs;
  /** Reiter, die zuletzt „Ganze Seite“ zeigten: Sie passen beim Aktivieren neu ein. */
  readonly #fitTabs = new Set<EntityId>();
  #selected = new Set<EntityId>();
  #hover: EntityId | null = null;
  #cursor: Vec2 | null = null;
  #cursorPage: Vec2 | null = null;
  #snapMarker: { readonly point: Vec2; readonly kind: SnapKind } | null = null;
  #box: OverlayState['selectionBox'] = null;
  /** Markierung der gewählten Meldung der Regelprüfung (nur auf ihrer Seite sichtbar). */
  #ruleMarker: {
    readonly pageId: EntityId;
    readonly point: Vec2;
    readonly severity: 'error' | 'warning' | 'info';
  } | null = null;
  #interaction: Interaction = { type: 'idle' };
  #gridVisible = true;
  /** Interaktions-LOD läuft im Renderer (`setInteracting`); hier nur der Rückkehr-Timer. */
  #lodActive = false;
  #lodTimer: ReturnType<typeof setTimeout> | null = null;
  #snapEnabled = true;
  #fitMode = true;
  #spaceDown = false;
  #generation = -1;
  #viewport = { width: 0, height: 0, devicePixelRatio: 1 };
  #promptOpen = false;
  #offState: Unsubscribe | null = null;
  #offAdapter: Unsubscribe | null = null;
  readonly #statusListeners = new Set<() => void>();
  #statusScheduled = false;
  #status: EditorStatus;
  #ready = false;
  readonly #readyListeners = new Set<() => void>();
  #selectionRev = 0;
  #placement: ActivePlacement | null = null;
  /** M12: Lage des Anhängsels beim Absetzen per Tastatur (Seitenkoordinaten). */
  #keyGhost: Vec2 | null = null;
  #announce: (SelectionAnnouncement & { readonly revision: number }) | null = null;
  #macro: { readonly placement: MacroPlacement; position: Vec2 | null } | null = null;
  /** M11: gewählte Linienart je Fachrichtung (Schlüssel aus `LinePresets`). */
  readonly #linePresets = new Map<PageDiscipline, string>();
  #paste: {
    readonly payload: NonNullable<ReturnType<ClipboardStore['get']>>;
    readonly ghost: readonly DrawCommand[];
    position: Vec2 | null;
  } | null = null;
  #image: (ImagePlacementRequest & { position: Point | null }) | null = null;
  #symbolLayout: ReturnType<typeof createSymbolLayoutResolver> | null = null;
  // --- M3 ---
  #wireColors = false;
  /** Zustand vor der letzten Änderung (inkrementelle Anzeige erkennt gelöschte/umgehängte Leitungen). */
  #previousState: DocumentState | null = null;
  #wire: WireDrawing | null = null;
  #routeSlow = false;
  #lastRouteAt = 0;
  /** Mehrfachleitung: überstrichene Start- und Zielanker. */
  #sweep: {
    collecting: 'starts' | 'targets';
    starts: WireTargetHit[];
    targets: WireTargetHit[];
  } | null = null;
  #connector: { placement: ConnectorPlacement; position: Point | null } | null = null;
  /** M8: laufendes Einfügen einer Schrankansicht. */
  #cabinetView: {
    readonly surfaceId: EntityId;
    readonly scale: number;
    readonly ghost: readonly DrawCommand[];
    position: Point | null;
  } | null = null;
  #notice: EditorNotice | null = null;
  #netSeed: NetSeed | null = null;
  /** M4: Querverweise – Klickbereiche, Hover (nur hier, nicht im React-Zustand), Sprungmarke, Verlauf. */
  readonly #crossReferenceHits = new CrossReferenceHitIndex();
  #crossReferenceHover: CrossReferenceHitRegion | null = null;
  #jumpMarker: { readonly pageId: EntityId; readonly box: Box } | null = null;
  #jumpTimer: ReturnType<typeof setTimeout> | null = null;
  readonly #history = new NavigationHistory();
  #offCrossReferences: Unsubscribe | null = null;
  #netCache: {
    model: unknown;
    seed: NetSeed;
    pageId: EntityId;
    overlay: NetHighlightOverlay | null;
  } | null = null;
  /** M13: gewählter Text (nur zusammen mit genau seinem Objekt als Auswahl). */
  #textSelection: MovableTextRef | null = null;
  #textDeleteIgnored = false;
  #textCache: {
    readonly state: DocumentState;
    readonly ref: MovableTextRef;
    readonly text: MovableText | null;
  } | null = null;
  /** M13: `Alt` gehörte zum Textziehen; sein Loslassen darf die Menüleiste nicht aktivieren. */
  #altUsed = false;
  /** M5: Kabeldefinitionslinie (Werkzeug `cableDefinition`): Kabelwahl, Anfangspunkt, Vorschau. */
  #cableLine: {
    readonly request: CableLineRequest;
    start: Point | null;
    preview: CableLinePreview | null;
  } | null = null;

  // --- M13: Einsetzen und Verbinden ---
  #autoConnect: boolean = AutoConnectDefault;
  /** Zuletzt gemeldete Zusatztasten: `ctrl` (macOS `Cmd`) und `alt`. */
  #modifiers = { ctrl: false, alt: false };
  #lookup: PlacementWiringLookup | null = null;
  #wiringCache: {
    readonly state: DocumentState;
    readonly owner: object;
    readonly key: string;
    readonly plan: PlacementWiringPlan;
  } | null = null;
  /** Teile, die Einfügen bzw. Makro anlegen würde (Probelauf je Anhängsel), relativ zum Bezugspunkt. */
  readonly #ghostParts = new WeakMap<
    object,
    { readonly parts: readonly PlacementPart[]; readonly strip: boolean }
  >();

  constructor(deps: EditorControllerDeps) {
    this.#deps = deps;
    this.#status = this.#computeStatus();
  }

  // --- Lebenszyklus ------------------------------------------------------------------------

  attach(): void {
    this.#offAdapter = this.#deps.adapter.subscribe(() => {
      this.#syncModel();
    });
    this.#offCrossReferences = this.#deps.adapter.onCrossReferencesFlushed((event) => {
      this.#onCrossReferencesFlushed(event);
    });
    this.#applyViewOptions();
    this.#syncModel();
  }

  detach(): void {
    this.#offAdapter?.();
    this.#offState?.();
    this.#offCrossReferences?.();
    this.#offAdapter = null;
    this.#offState = null;
    this.#offCrossReferences = null;
    this.#clearJumpMarker();
    this.#endLod();
    this.cancel();
  }

  get pageId(): EntityId | null {
    return this.#pageId;
  }

  get tool(): ToolKind {
    return this.#tool;
  }

  get selection(): ReadonlySet<EntityId> {
    return this.#selected;
  }

  get ready(): boolean {
    return this.#ready;
  }

  onReadyChange(listener: () => void): Unsubscribe {
    this.#readyListeners.add(listener);
    return () => {
      this.#readyListeners.delete(listener);
    };
  }

  getStatus = (): EditorStatus => this.#status;

  subscribeStatus = (listener: () => void): Unsubscribe => {
    this.#statusListeners.add(listener);
    return () => {
      this.#statusListeners.delete(listener);
    };
  };

  // --- Ansicht -----------------------------------------------------------------------------

  setViewport(width: number, height: number, devicePixelRatio: number): void {
    this.#viewport = { width, height, devicePixelRatio };
    this.#deps.renderer.setViewport(this.#viewport);
    if (this.#fitMode) this.#deps.renderer.zoomToFit();
    this.#touchStatus();
  }

  zoomToFit(): void {
    this.#fitMode = true;
    this.#deps.renderer.zoomToFit();
    this.#touchStatus();
  }

  zoomStep(direction: 1 | -1): void {
    const { width, height } = this.#viewport;
    this.#zoom({ x: width / 2, y: height / 2 }, wheelFactor(direction));
  }

  toggleGrid(): void {
    this.#gridVisible = !this.#gridVisible;
    this.#applyViewOptions();
    this.#touchStatus();
  }

  toggleSnap(): void {
    this.#snapEnabled = !this.#snapEnabled;
    this.#applyViewOptions();
    this.#touchStatus();
  }

  get gridVisible(): boolean {
    return this.#gridVisible;
  }

  get snapEnabled(): boolean {
    return this.#snapEnabled;
  }

  /** Zeichnet neu, z. B. nach Sprachwechsel oder geändertem Projektnamen. */
  refresh(): void {
    this.#rebuildDisplay();
  }

  // --- Werkzeug und Seite ------------------------------------------------------------------

  setTool(tool: ToolKind): void {
    this.cancel();
    this.#connector = null;
    this.#cableLine = null;
    this.#tool = tool;
    this.#pushOverlay();
    this.#touchStatus();
  }

  /** Im aktiven Reiter; ist die Seite schon offen, wird ihr Reiter aktiv (ADR 0099). */
  setPage(pageId: EntityId | null): void {
    this.#openPage(pageId, 'current');
  }

  // --- M15: Reiter -------------------------------------------------------------------------

  get tabs(): PageTabs {
    return this.#tabs;
  }

  /** Neuer Reiter hinter dem aktiven; über 20 entfällt der am längsten unbenutzte. */
  openPageInNewTab(pageId: EntityId): void {
    this.#openPage(pageId, 'new');
  }

  stepTab(direction: 1 | -1): void {
    this.#changeTabs({ type: 'step', direction });
  }

  /** Der letzte Reiter bleibt. */
  closeTab(pageId: EntityId): void {
    this.#changeTabs({ type: 'close', pageId });
  }

  closeOtherTabs(pageId: EntityId): void {
    this.#changeTabs({ type: 'closeOthers', pageId });
  }

  #openPage(pageId: EntityId | null, where: 'current' | 'new'): void {
    if (pageId === this.#pageId) return;
    this.cancel();
    this.#rememberTab();
    if (pageId !== null) {
      const before = this.#tabs.tabs;
      this.#tabs = reducePageTabs(this.#tabs, { type: 'open', pageId, where });
      // Beim neuen Reiter ersetzt nichts etwas: Fehlt einer, war die Höchstzahl erreicht.
      const open = new Set(this.#tabs.tabs.map((tab) => tab.pageId));
      if (where === 'new' && before.some((tab) => !open.has(tab.pageId))) {
        this.#deps.callbacks.onTabLimit?.();
      }
    }
    this.#showPage(pageId);
  }

  /** Sicht der angezeigten Seite in ihrem Reiter festhalten, vor jedem Wechsel. */
  #rememberTab(): void {
    const pageId = this.#pageId;
    if (pageId === null || this.#tabs.activePageId !== pageId) return;
    if (this.#fitMode) this.#fitTabs.add(pageId);
    else this.#fitTabs.delete(pageId);
    this.#tabs = reducePageTabs(this.#tabs, {
      type: 'remember',
      camera: this.#deps.renderer.getCamera(),
      selectedIds: [...this.#selected],
    });
  }

  #changeTabs(action: PageTabAction): void {
    this.#rememberTab();
    this.#tabs = reducePageTabs(this.#tabs, action);
    const active = this.#tabs.activePageId;
    if (active !== this.#pageId) {
      this.cancel();
      this.#showPage(active);
    } else {
      this.#touchStatus();
    }
  }

  /** Zeigt die Seite mit der Sicht und Auswahl ihres Reiters. */
  #showPage(pageId: EntityId | null): void {
    this.#pageId = pageId;
    // M11: Potenzial- und Netzwerkzeug gibt es nur auf elektrischen Seiten.
    if (this.discipline !== 'electrical' && (this.#connector !== null || this.#tool === 'net')) {
      const kind = this.#connector?.placement.kind;
      if (kind !== 'continuation') this.setTool('select');
    }
    const tab = this.#tabs.tabs.find((candidate) => candidate.pageId === pageId);
    const state = this.#state();
    const selected = (tab?.selectedIds ?? []).filter(
      (id) => state?.pageObjects.get(id)?.pageId === pageId,
    );
    this.#setSelected(new Set(selected));
    this.#hover = null;
    this.#crossReferenceHover = null;
    this.#rebuildDisplay();
    const camera = tab?.camera ?? null;
    if (camera === null || pageId === null || this.#fitTabs.has(pageId)) this.zoomToFit();
    else this.#setCamera(camera);
    this.#pushOverlay();
    this.#touchStatus();
  }

  /** Bricht Werkzeug, Ziehen und offene Transaktion ab (Esc, Flush, Seitenwechsel). */
  cancel(): void {
    const interaction = this.#interaction;
    if (interaction.type === 'move' && interaction.tx.isOpen) interaction.tx.rollback();
    this.#interaction = { type: 'idle' };
    this.#points = [];
    this.#box = null;
    this.#placement = null;
    this.#keyGhost = null;
    this.#macro = null;
    this.#image = null;
    this.#paste = null;
    this.#cabinetView = null;
    this.#notice = null;
    this.#wiringCache = null;
    this.#wire = null;
    this.#sweep = null;
    if (this.#cableLine !== null) {
      this.#cableLine.start = null;
      this.#cableLine.preview = null;
    }
    this.#pushOverlay();
    this.#touchStatus();
  }

  // --- Befehle -----------------------------------------------------------------------------

  undo(): void {
    this.cancel();
    const result = this.#deps.adapter.editor?.undo();
    if (result !== undefined && !result.ok) this.#deps.callbacks.onError(result.error);
  }

  redo(): void {
    this.cancel();
    const result = this.#deps.adapter.editor?.redo();
    if (result !== undefined && !result.ok) this.#deps.callbacks.onError(result.error);
  }

  /** `Entf` und `Bearbeiten → Löschen`: Solange ein Text gewählt ist, wird nichts gelöscht (ADR 0084). */
  deleteSelection(): void {
    if (this.#soleText() !== null) {
      this.#textDeleteIgnored = true;
      this.#touchStatus();
      return;
    }
    this.deleteSelectedObjects();
  }

  /** Löscht die ausgewählten Objekte (Kontextmenü, Ausschneiden), auch bei gewähltem Text. */
  deleteSelectedObjects(): void {
    if (this.#selected.size === 0) return;
    this.run(deleteObjects([...this.#selected]));
  }

  selectAll(): void {
    const state = this.#state();
    const queries = this.#deps.adapter.queries;
    if (state === null || queries === null || this.#pageId === null) return;
    const ids = queries.selectInBox(
      this.#pageId,
      { minX: -1e9, minY: -1e9, maxX: 1e9, maxY: 1e9 },
      'intersect',
    );
    this.#setSelected(new Set(ids));
    this.#pushOverlay();
    this.#touchStatus();
  }

  clearSelection(): void {
    if (this.#selected.size === 0) return;
    this.#setSelected(new Set());
    this.#pushOverlay();
    this.#touchStatus();
  }

  /** Führt einen Command aus und meldet Fehler an die Oberfläche. */
  run(command: Command): EcadResult<unknown> {
    const result = this.#deps.adapter.execute(command);
    if (!result.ok) this.#deps.callbacks.onError(result.error);
    return result;
  }

  // --- M2: Auswahl, Drehen/Spiegeln, Zwischenablage ---------------------------------------

  /** IDs der ausgewählten Objekte (Kopie). */
  getSelectionIds(): EntityId[] {
    return [...this.#selected];
  }

  /** Wählt die genannten Objekte der aktuellen Seite aus. */
  select(ids: readonly EntityId[]): void {
    this.#setSelected(new Set(ids));
    this.#pushOverlay();
    this.#touchStatus();
  }

  selectionInfo(): SelectionInfo {
    const state = this.#state();
    let hasDevice = false;
    let symbolCount = 0;
    let transformable = this.#selected.size > 0;
    const wireIds: EntityId[] = [];
    const junctionIds: EntityId[] = [];
    const looseTerminalIds: EntityId[] = [];
    if (state !== null) {
      for (const id of this.#selected) {
        const object = state.pageObjects.get(id);
        if (object === undefined) continue;
        if (object.kind === 'wire') wireIds.push(id);
        if (object.kind === 'junction') junctionIds.push(id);
        if (object.kind === 'symbol') {
          symbolCount += 1;
          if (object.deviceId !== null) hasDevice = true;
          if (object.stripAssignments === undefined) {
            const def = state.projectSymbols.get(object.symbolId)?.definition;
            if (def !== undefined && resolveStripSlots(def).length > 0) looseTerminalIds.push(id);
          }
        }
        if (state.layers.get(object.layerId)?.locked === true) transformable = false;
      }
    }
    return {
      count: this.#selected.size,
      hasDevice,
      transformable,
      symbolCount,
      wireIds,
      junctionIds,
      crossReferenceTargets: this.crossReferenceTargetsOfSelection(),
      looseTerminalIds,
    };
  }

  /** Drehen (90°) bzw. Spiegeln der Auswahl um die Mitte des Hüllkörpers (auf Raster gerundet). */
  transformSelection(operation: 'rotate' | 'mirrorHorizontal' | 'mirrorVertical'): void {
    if (this.#selected.size === 0) return;
    const pivot = this.#selectionPivot();
    if (pivot === null) return;
    this.run(
      transformObjects({
        objectIds: [...this.#selected],
        pivot,
        operation:
          operation === 'rotate'
            ? { type: 'rotate', quarterTurns: 1 }
            : // „waagerecht spiegeln“ vertauscht links und rechts = Spiegelung an der senkrechten Achse.
              {
                type: 'mirror',
                axis: operation === 'mirrorHorizontal' ? 'vertical' : 'horizontal',
              },
      }),
    );
  }

  copy(): boolean {
    const clipboard = this.#deps.clipboard;
    const state = this.#state();
    const projectId = this.#deps.getContext().projectInfo?.projectId;
    if (clipboard === undefined || state === null || projectId === undefined) return false;
    if (this.#selected.size === 0) return false;
    clipboard.set(copyToClipboard(state, [...this.#selected], projectId));
    return true;
  }

  cut(): void {
    if (this.copy()) this.deleteSelectedObjects();
  }

  /** Startet das Einfügen: Vorschau am Cursor, Klick setzt die Objekte. */
  startPaste(): boolean {
    const payload = this.#deps.clipboard?.get() ?? null;
    const state = this.#state();
    if (payload === null || state === null || this.#pageId === null) return false;
    this.cancel();
    this.#tool = 'select';
    // M8: Ansichten ohne ihre Fläche (anderes Projekt) fallen weg und werden gemeldet (ADR 0047).
    const projectId = this.#deps.getContext().projectInfo?.projectId ?? '';
    const dropped = new Set(findClipboardDroppedViews(state, payload, projectId));
    if (dropped.size > 0) {
      this.#notice = { key: 'cabinet.editor.viewsDropped', count: dropped.size };
      if (dropped.size === payload.objects.length) {
        this.#pushOverlay();
        this.#touchStatus();
        return true;
      }
    }
    const ghost: DrawCommand[] = [];
    const metrics = approximateTextMetrics;
    const language = this.#deps.getContext().language;
    for (const object of payload.objects.slice(0, 500)) {
      const dx = -payload.anchor.x;
      const dy = -payload.anchor.y;
      if (dropped.has(object.id)) continue;
      if (object.kind === 'symbol') {
        const symbol = payload.projectSymbols.find((candidate) => candidate.id === object.symbolId);
        if (symbol === undefined) continue;
        const preview = buildSymbolPreview(symbol.definition, {
          rotation: object.rotation,
          mirrored: object.mirrored,
          color: state.layers.get(BuiltinIds.layers.symbols)?.color,
        });
        ghost.push(
          ...translateCommands(preview.commands, object.position.x + dx, object.position.y + dy),
        );
      } else {
        const context = { state, layers: state.layers, metrics, language };
        for (const item of buildObjectItems(object, context)) {
          ghost.push(...translateCommands(item.commands, dx, dy));
        }
      }
    }
    this.#paste = { payload, ghost, position: null };
    this.#pushOverlay();
    this.#touchStatus();
    return true;
  }

  /**
   * M8: Schrankansicht einfügen – Vorschau am Cursor, ein Klick setzt die linke obere Ecke der Fläche,
   * Esc bricht ab.
   */
  startCabinetView(surfaceId: EntityId, scale: number): boolean {
    const state = this.#state();
    if (state === null || this.#pageId === null || !state.cabinetSurfaces.has(surfaceId)) {
      return false;
    }
    this.cancel();
    this.#connector = null;
    this.#cableLine = null;
    this.#tool = 'select';
    this.#cabinetView = {
      surfaceId,
      scale,
      ghost: cabinetViewGhost(
        state,
        this.#pageId,
        surfaceId,
        scale,
        this.#deps.getContext().language,
      ),
      position: null,
    };
    this.#pushOverlay();
    this.#touchStatus();
    return true;
  }

  #placeCabinetViewAt(page: Vec2): void {
    const pending = this.#cabinetView;
    const pageId = this.#pageId;
    if (pending === null || pageId === null) return;
    const result = this.run(
      placeCabinetView({
        pageId,
        surfaceId: pending.surfaceId,
        position: this.#gridPoint(page),
        scale: pending.scale,
      }),
    );
    if (!result.ok) return;
    this.#cabinetView = null;
    this.#selectCreated(result.value);
  }

  /** Duplizieren mit Versatz um zwei Rasterschritte; die Kopien sind danach ausgewählt. */
  duplicateSelection(): void {
    const state = this.#state();
    if (state === null || this.#selected.size === 0) return;
    const grid = this.#gridSize();
    const mode: PasteDesignationMode = state.settings.designation.renumberOnPaste
      ? 'renumber'
      : 'keep';
    const result = this.run(
      duplicateObjects([...this.#selected], { x: 2 * grid, y: 2 * grid }, { designation: mode }),
    );
    if (result.ok) this.#selectCreated(result.value);
  }

  /** Startet das Platzieren eines Symbols (Vorschau, Drehen, Spiegeln, Fang an Anschlüssen). */
  /** Einmal an der Bildschirmposition `at` absetzen (Ziehen aus der Bibliothek nach Rückfrage). */
  placeOnce(request: PlacementRequest, at: DropPoint): void {
    if (!this.startPlacement(request)) return;
    this.pointerMove(at);
    this.pointerDown({ ...at, button: 0, shift: false });
    this.cancel();
  }

  /** M11: Makro am Cursor; jeder Klick fügt es ein (ein Undo-Schritt), Esc beendet. */
  startMacroPlacement(placement: MacroPlacement): boolean {
    if (this.#pageId === null) return false;
    this.cancel();
    this.#connector = null;
    this.#cableLine = null;
    this.#tool = 'select';
    this.#macro = { placement, position: null };
    this.#pushOverlay();
    this.#touchStatus();
    return true;
  }

  #placeMacroAtGhost(page: Vec2): void {
    const pending = this.#macro;
    const pageId = this.#pageId;
    const before = this.#state();
    if (pending === null || pageId === null || before === null) return;
    // Mit vorhandenem Ziel nur einmal: Ein zweites Mal hinge dieselben Teile doppelt daran.
    const once = Object.keys(pending.placement.deviceTargets).length > 0;
    const created: EntityId[] = [];
    const placed = (value: unknown): void => {
      if (once) this.#macro = null;
      this.#selectIds(created);
      this.#reportNotices(before, value);
    };
    const insert = this.#macroCommand(pending.placement, pageId, this.#gridPoint(page));
    const command = this.#modifiers.ctrl
      ? this.#wired(insert, null, created)
      : this.#wired(insert, this.#options(false), created);
    const result = this.run(command);
    if (result.ok) placed(result.value);
    // Freigegebene Revision: nach „Neue Revision“ wird nachgeholt.
    else this.#deps.adapter.afterUnblock(placed);
  }

  #macroCommand(placement: MacroPlacement, pageId: EntityId, position: Vec2): Command {
    const { macro, values, deviceTargets, plcTargets } = placement;
    return insertMacro(macro, {
      targetPageId: pageId,
      position,
      values,
      deviceTargets,
      plcTargets,
      builtinLibraries,
    });
  }

  // --- M15: Bilder -------------------------------------------------------------------------

  /** Bild am Zeiger; ein Klick setzt es, Esc bricht ab. */
  startImagePlacement(request: ImagePlacementRequest): boolean {
    if (this.#pageId === null) return false;
    this.cancel();
    this.#connector = null;
    this.#cableLine = null;
    this.#tool = 'select';
    this.#image = { ...request, position: null };
    this.#pushOverlay();
    this.#touchStatus();
    return true;
  }

  #imageBox(pending: ImagePlacementRequest, origin: Point): ImageBox {
    return { origin, ...defaultImageSize(pending.image, pending.quarterTurns) };
  }

  #imageGhost(pending: ImagePlacementRequest, box: ImageBox): readonly DrawCommand[] {
    return imagePlaceholderCommands({
      op: 'image',
      x: box.origin.x,
      y: box.origin.y,
      width: box.width,
      height: box.height,
      quarterTurns: pending.quarterTurns,
      mirrored: pending.mirrored,
      image: pending.image,
    });
  }

  #placeImageAt(page: Vec2): void {
    const pending = this.#image;
    const pageId = this.#pageId;
    if (pending === null || pageId === null) return;
    const { image, quarterTurns, mirrored } = pending;
    const box = this.#imageBox(pending, this.#gridPoint(page));
    const placed = (value: unknown): void => {
      this.#image = null;
      this.#selectCreated(value);
    };
    const result = this.run(placeImage({ pageId, image, quarterTurns, mirrored, ...box }));
    if (result.ok) placed(result.value);
    // Freigegebene Revision: nach „Neue Revision“ wird nachgeholt.
    else this.#deps.adapter.afterUnblock(placed);
  }

  /** Das allein gewählte Bild der Seite, wenn es sich ändern lässt. */
  #selectedImage(): { id: EntityId; box: ImageBox } | null {
    if (this.#selected.size !== 1 || this.#tool !== 'select') return null;
    const state = this.#state();
    const [id] = [...this.#selected];
    if (state === null || id === undefined) return null;
    const object = state.pageObjects.get(id);
    if (object?.kind !== 'image' || object.pageId !== this.#pageId) return null;
    if (state.layers.get(object.layerId)?.locked === true) return null;
    return { id, box: { origin: object.origin, width: object.width, height: object.height } };
  }

  #imageResizeAt(page: Vec2): Interaction | null {
    const image = this.#selectedImage();
    if (image === null) return null;
    const corner = hitImageCorner(image.box, page, this.#toleranceFor(GripSizePx));
    return corner === null
      ? null
      : { type: 'imageResize', objectId: image.id, corner, box: image.box, preview: image.box };
  }

  #finishImageResize(interaction: Extract<Interaction, { type: 'imageResize' }>): void {
    const { preview, box } = interaction;
    if (preview.width === box.width && preview.height === box.height) return;
    this.run(updateImage(interaction.objectId, preview));
  }

  /** M11: Der Anwender zeichnet gerade (Werkzeug, Vorschau am Cursor, Ziehen); Plugins ändern dann nichts. */
  get busy(): boolean {
    return (
      (this.#tool !== 'select' && this.#tool !== 'net') ||
      !['idle', 'pan', 'box'].includes(this.#interaction.type) ||
      this.#placement !== null ||
      this.#paste !== null ||
      this.#macro !== null ||
      this.#image !== null ||
      this.#cabinetView !== null ||
      this.#connector !== null ||
      this.#cableLine !== null ||
      this.#wire !== null ||
      this.#promptOpen
    );
  }

  /** M11: Linienarten der aktuellen Seite (leer auf elektrischen Seiten). */
  get linePresets(): readonly LinePreset[] {
    const discipline = this.discipline;
    return LinePresets.filter((p) => p.discipline === discipline);
  }

  /** M11: Fachrichtung der angezeigten Seite. */
  get discipline(): PageDiscipline {
    const state = this.#state();
    return state === null || this.#pageId === null
      ? 'electrical'
      : getPageDiscipline(state, this.#pageId);
  }

  #linePreset(): LinePreset | null {
    const presets = this.linePresets;
    const chosen = this.#linePresets.get(this.discipline);
    return presets.find((p) => p.key === chosen) ?? presets[0] ?? null;
  }

  /** M11: Linienart für neue Linien; ausgewählte Linien werden sofort geändert. */
  setLinePreset(key: string): void {
    const preset = this.linePresets.find((p) => p.key === key);
    if (preset === undefined) return;
    this.#linePresets.set(preset.discipline, preset.key);
    const state = this.#state();
    const wires = [...this.#selected].filter((id) => state?.pageObjects.get(id)?.kind === 'wire');
    if (wires.length > 0) {
      this.run(
        updateWires(wires, {
          stroke: { color: null, width: preset.width, lineType: preset.lineType },
        }),
      );
    }
    this.#touchStatus();
  }

  /** Zieht die Linien und gibt ihnen auf nicht elektrischen Seiten die gewählte Art (ein Undo-Schritt). */
  #drawLines(command: Command): EcadResult<unknown> {
    const preset = this.#linePreset();
    if (preset === null) return this.run(command);
    const tx = this.#deps.adapter.beginTransaction(command.labelKey);
    if (!tx.ok) {
      this.#deps.callbacks.onError(tx.error);
      return tx;
    }
    const drawn = tx.value.execute(command);
    if (!drawn.ok) {
      tx.value.rollback();
      this.#deps.callbacks.onError(drawn.error);
      return drawn;
    }
    const ids = drawn.value.changes.flatMap((c) =>
      c.kind === 'pageObject' && c.before === null && c.after?.kind === 'wire' ? [c.id] : [],
    );
    const styled = tx.value.execute(
      updateWires(ids, { stroke: { color: null, width: preset.width, lineType: preset.lineType } }),
    );
    if (!styled.ok) {
      tx.value.rollback();
      this.#deps.callbacks.onError(styled.error);
      return styled;
    }
    const committed = tx.value.commit();
    if (!committed.ok) this.#deps.callbacks.onError(committed.error);
    return committed;
  }

  startPlacement(request: PlacementRequest): boolean {
    const def = this.#definitionOf(request.source);
    if (def === null || this.#pageId === null) return false;
    this.cancel();
    this.#tool = 'select';
    this.#hang(request, def, 0, false);
    this.#pushOverlay();
    this.#touchStatus();
    return true;
  }

  #hang(
    request: PlacementRequest,
    def: SymbolDefinition,
    rotation: SymbolRotation,
    mirrored: boolean,
  ): void {
    const preview = this.#buildPreview(def, rotation, mirrored, request);
    this.#placement = { request, def, rotation, mirrored, preview, position: null };
  }

  /** M14: nächstes Symbol einer Folge an dieselbe Stelle hängen; Drehung und Spiegelung bleiben. */
  #hangNext(request: PlacementRequest, last: ActivePlacement): void {
    const def = this.#definitionOf(request.source);
    if (def === null || this.#pageId === null) {
      this.cancel();
      return;
    }
    this.#hang(request, def, last.rotation, last.mirrored);
    const at =
      this.#keyGhost ??
      (this.#cursor === null ? null : this.#deps.renderer.screenToPage(this.#cursor));
    if (at === null) {
      this.#pushOverlay();
      this.#touchStatus();
    } else this.#moveGhost(at);
  }

  #advance(placement: ActivePlacement, sequence: PlacementSequence, changeSet: ChangeSet): void {
    // Nach dem Entsperren einer Revision kann das Anhängsel schon weg sein; ein anderes wird nicht verdrängt.
    if (this.#placement !== placement && this.busy) return;
    const symbol = createdSymbol(changeSet);
    const next = symbol === null ? null : sequence.next(symbol.id);
    if (next !== null) this.#hangNext(next, placement);
    else if (this.#placement === placement) this.cancel();
  }

  /**
   * Sprung zu einer Darstellung: Seite wechseln, auswählen, zentrieren (auf `focus`, sonst Objektmitte).
   * Liefert den zentrierten Punkt (`null`, wenn das Objekt nicht existiert).
   */
  revealObject(
    pageId: EntityId,
    objectId: EntityId,
    focus?: Vec2,
    options: RevealOptions = {},
  ): Vec2 | null {
    const state = this.#state();
    const object = state?.pageObjects.get(objectId);
    if (state === null || object === undefined || !state.pages.has(pageId)) return null;
    if (options.record !== false) {
      const here = this.#currentLocation();
      if (here !== null) this.#history.record(here);
    }
    this.#openPage(pageId, options.newTab === true ? 'new' : 'current');
    this.#setSelected(new Set([objectId]));
    const box = this.#queries()?.getBounds(object);
    const center =
      focus ??
      (box === undefined ? null : { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 });
    if (center !== null) {
      const camera = this.#deps.renderer.getCamera();
      this.#fitMode = false;
      this.#deps.renderer.setCamera({
        center,
        scale: Math.max(camera.scale, ScaleAt100Percent * 1.5),
      });
    }
    if (options.marker === true && box !== undefined) this.#showJumpMarker(pageId, box);
    this.#pushOverlay();
    this.#touchStatus();
    return center;
  }

  // --- M4: Querverweise und Navigationsverlauf ---------------------------------------------

  /** Springt zum Ziel eines Querverweises (Seite, zentrieren, auswählen, Sprungmarke, Verlauf). */
  followCrossReference(target: CrossReferenceTarget, newTab = false): boolean {
    const options = { marker: true, newTab };
    return this.revealObject(target.pageId, target.objectId, undefined, options) !== null;
  }

  /** Ziele von „Querverweis folgen“ für die Auswahl (genau ein Objekt), sonst leer. */
  crossReferenceTargetsOfSelection(): readonly CrossReferenceTarget[] {
    if (this.#selected.size !== 1) return [];
    const model = this.#deps.adapter.crossReferences;
    const [id] = this.#selected;
    return model === null || id === undefined ? [] : crossReferenceTargetsOf(model, id);
  }

  get canNavigateBack(): boolean {
    return this.#history.canGoBack;
  }

  get canNavigateForward(): boolean {
    return this.#history.canGoForward;
  }

  /** Verlauf zurück (Alt+←). `false`, wenn es nichts gibt. */
  navigateBack(): boolean {
    const here = this.#currentLocation();
    if (here === null) return false;
    return this.#goTo(this.#history.back(here));
  }

  /** Verlauf vor (Alt+→). `false`, wenn es nichts gibt. */
  navigateForward(): boolean {
    const here = this.#currentLocation();
    if (here === null) return false;
    return this.#goTo(this.#history.forward(here));
  }

  /** Klickbereich des Querverweises unter dem Mauszeiger (Hover) oder `null`; für Tests/Kontextmenü. */
  get crossReferenceHover(): CrossReferenceHitRegion | null {
    return this.#crossReferenceHover;
  }

  #currentLocation(): NavigationLocation | null {
    if (this.#pageId === null) return null;
    const [only] = this.#selected.size === 1 ? this.#selected : [];
    return {
      pageId: this.#pageId,
      camera: this.#deps.renderer.getCamera(),
      objectId: only ?? null,
    };
  }

  #goTo(location: NavigationLocation | null): boolean {
    const state = this.#state();
    if (location === null || state?.pages.has(location.pageId) !== true) {
      this.#touchStatus();
      return false;
    }
    const changedPage = location.pageId !== this.#pageId;
    this.setPage(location.pageId);
    const object =
      location.objectId === null ? undefined : state.pageObjects.get(location.objectId);
    // Der Verlauf bestimmt die Auswahl, nicht der Reiter.
    if (changedPage && object === undefined) this.#setSelected(new Set());
    if (object?.pageId === location.pageId) {
      this.#setSelected(new Set([object.id]));
      const box = this.#queries()?.getBounds(object);
      if (box !== undefined) this.#showJumpMarker(location.pageId, box);
    }
    this.#setCamera(location.camera);
    this.#pushOverlay();
    this.#touchStatus();
    return true;
  }

  #setCamera(camera: Camera): void {
    this.#fitMode = false;
    this.#deps.renderer.setCamera(camera);
  }

  #showJumpMarker(pageId: EntityId, box: Box): void {
    if (this.#jumpTimer !== null) clearTimeout(this.#jumpTimer);
    this.#jumpMarker = { pageId, box };
    this.#jumpTimer = setTimeout(() => {
      this.#jumpTimer = null;
      this.#jumpMarker = null;
      this.#pushOverlay();
    }, JumpMarkerMs);
  }

  #clearJumpMarker(): void {
    if (this.#jumpTimer !== null) clearTimeout(this.#jumpTimer);
    this.#jumpTimer = null;
    this.#jumpMarker = null;
  }

  /** Querverweis-Hover am Seitenpunkt bestimmen (nur Auswahlwerkzeug ohne laufende Aktion). */
  #updateCrossReferenceHover(page: Vec2 | null): void {
    const state = this.#state();
    const model = this.#deps.adapter.crossReferences;
    const pageId = this.#pageId;
    this.#crossReferenceHover =
      page === null || state === null || model === null || pageId === null
        ? null
        : this.#crossReferenceHits.regionAt(
            state,
            model,
            pageId,
            page,
            this.#toleranceFor(CrossReferenceTolerancePx),
            approximateTextMetrics,
          );
  }

  /** Klickbereiche der Querverweise inkrementell nachführen (M4 Review S2; angelegt erst beim Hover). */
  #noteCrossReferenceHits(
    state: DocumentState,
    delta: ChangeSet | null,
    update: CrossReferenceUpdate | null,
  ): void {
    const model = this.#deps.adapter.crossReferences;
    if (model === null) this.#crossReferenceHits.clear();
    else this.#crossReferenceHits.update(state, model, delta, update);
  }

  /** Querverweis-Update nach Abschluss einer Transaktion (z. B. Ziehen beendet): Items nachziehen. */
  #onCrossReferencesFlushed(event: CrossReferenceFlushEvent): void {
    const pageId = this.#pageId;
    if (event.state !== this.#state() || pageId === null) return;
    this.#noteCrossReferenceHits(event.state, null, event.update);
    this.#crossReferenceHover = null;
    this.#updateItems(event.state, {
      crossReferenceObjectIds: event.update.changedObjectIds,
      crossReferencesAll: event.update.all,
    });
    this.#pushOverlay();
    this.#touchStatus();
  }

  /** Inkrementelle Aktualisierung der aktuellen Seite inkl. Querverweis-Items (Modell der Engine). */
  #updateItems(state: DocumentState, change: Parameters<typeof buildAffectedItems>[2]): void {
    const pageId = this.#pageId;
    if (pageId === null) return;
    const context = this.#deps.getContext();
    const affected = buildAffectedItems(
      state,
      {
        language: context.language,
        purpose: 'screen',
        wireColors: this.#wireColors,
        crossReferences: this.#deps.adapter.crossReferences ?? undefined,
      },
      change,
      { pageId, metrics: approximateTextMetrics, symbolLayout: this.#layoutResolver() },
    );
    if (affected.changed.length === 0 && affected.removedObjectIds.length === 0) return;
    this.#deps.renderer.updateItems(affected.changed, affected.removedObjectIds);
  }

  /** Markierung einer Meldung der Regelprüfung setzen oder entfernen (`null`). */
  setRuleMarker(
    marker: {
      readonly pageId: EntityId;
      readonly point: Vec2;
      readonly severity: 'error' | 'warning' | 'info';
    } | null,
  ): void {
    if (marker === null && this.#ruleMarker === null) return;
    this.#ruleMarker = marker;
    this.#pushOverlay();
    this.#touchStatus();
  }

  get ruleMarker(): {
    readonly pageId: EntityId;
    readonly point: Vec2;
    readonly severity: 'error' | 'warning' | 'info';
  } | null {
    return this.#ruleMarker;
  }

  /** Rechtsklick: Objekt unter dem Cursor auswählen, dann Menü anzeigen (oder Platzieren beenden). */
  contextMenuAt(local: Vec2, client: Vec2): void {
    if (
      this.#placement !== null ||
      this.#paste !== null ||
      this.#cabinetView !== null ||
      this.#macro !== null
    ) {
      this.cancel();
      return;
    }
    if (this.#connector !== null || this.#cableLine !== null) {
      this.setTool('select');
      return;
    }
    if (this.#wire !== null) {
      // Rechtsklick beendet die Leitung mit freiem Ende am Cursor.
      this.#finishWire(this.#wireHit(this.#deps.renderer.screenToPage(local)), true);
      return;
    }
    if (this.#sweep !== null) {
      this.cancel();
      return;
    }
    if (this.#pageId === null) return;
    // Liegt ein bereits ausgewähltes Objekt unter dem Zeiger (z. B. Knoten auf Leitungen), bleibt die
    // Auswahl erhalten; sonst wird das oberste getroffene Objekt ausgewählt.
    const queries = this.#queries();
    const page = this.#deps.renderer.screenToPage(local);
    const hits = queries?.hitTest(this.#pageId, page, this.#toleranceFor(HitTolerancePx)) ?? [];
    // M13: Der Text unter dem Zeiger wird mitgewählt; „Text zurücksetzen“ gilt ihm.
    const text = this.#textAt(page);
    const hit = text?.objectId ?? hits[0]?.objectId ?? null;
    if (hit === null) {
      this.#setSelected(new Set());
    } else if (
      text === null ? !hits.some((h) => this.#selected.has(h.objectId)) : !this.#selected.has(hit)
    ) {
      this.#setSelected(new Set([hit]));
    }
    // In einer Mehrfachauswahl bleibt sie erhalten; der Text ist dann nur Ziel des Menüs.
    this.#setTextSelection(text);
    this.#pushOverlay();
    this.#touchStatus();
    this.#deps.callbacks.onContextMenu?.(client);
  }

  // --- M3: Leitungen, Verbinder, Netze -------------------------------------------------------

  get wireColorsVisible(): boolean {
    return this.#wireColors;
  }

  /** Ansicht „Leitungen in Aderfarbe“ (nicht im Dokument). */
  toggleWireColors(): void {
    this.#wireColors = !this.#wireColors;
    this.#rebuildDisplay();
    this.#touchStatus();
  }

  /** Werkzeug Potenzialverbinder mit gewähltem bzw. neu anzulegendem Potenzial. */
  startPotentialConnector(potential: PotentialAssignment): boolean {
    if (this.#pageId === null) return false;
    this.setTool('potentialConnector');
    this.#connector = {
      placement: { kind: 'potentialConnector', potential, direction: 'down' },
      position: null,
    };
    this.#pushOverlay();
    return true;
  }

  /** Werkzeug Unterbrechungsstelle mit Bezeichnung. */
  startContinuation(name: string): boolean {
    if (this.#pageId === null) return false;
    this.setTool('continuation');
    this.#connector = {
      placement: { kind: 'continuation', name, direction: 'down' },
      position: null,
    };
    this.#pushOverlay();
    return true;
  }

  // --- M5: Kabeldefinitionslinie ------------------------------------------------------------

  /**
   * Werkzeug „Kabeldefinitionslinie“: zwei Klicks (Anfang, Ende) über die Leitungen; die Vorschau zeigt
   * die gekreuzten Leitungen mit der Ader, die sie beim Absetzen bekämen. Eine Linie je Start.
   */
  startCableDefinition(request: CableLineRequest): boolean {
    if (this.#pageId === null) return false;
    this.setTool('cableDefinition');
    this.#cableLine = { request, start: null, preview: null };
    this.#pushOverlay();
    this.#touchStatus();
    return true;
  }

  #cableLinePointerDown(page: Vec2): void {
    const line = this.#cableLine;
    const pageId = this.#pageId;
    const state = this.#state();
    if (line === null || pageId === null || state === null) return;
    const point = this.#snap(page).point;
    if (line.start === null) {
      line.start = point;
      line.preview = null;
      this.#updateCableLinePreview(point);
      this.#pushOverlay();
      this.#touchStatus();
      return;
    }
    if (line.start.x === point.x && line.start.y === point.y) return;
    const command = placeCableDefinition({
      pageId,
      start: line.start,
      end: point,
      cable: line.request.cable,
      assignCrossedWires: true,
      strategy: line.request.strategy,
    });
    const crossed = line.preview?.crossed.length ?? 0;
    const result = this.#deps.adapter.execute(command);
    if (!result.ok) {
      this.#deps.callbacks.onError(result.error);
      return;
    }
    const created = result.value.changes.find(
      (c) => c.kind === 'pageObject' && c.before === null && c.after?.kind === 'cableDefinition',
    );
    this.setTool('select');
    if (created !== undefined) this.select([created.id]);
    this.#deps.callbacks.onCableDefinitionPlaced?.({
      objectId: created?.id ?? null,
      crossed,
      assigned: assignedWireIds(result.value).length,
    });
  }

  /** Vorschau neu berechnen (Trockenlauf des Befehls, nur wenn sich der Endpunkt geändert hat). */
  #updateCableLinePreview(end: Point): void {
    const line = this.#cableLine;
    const pageId = this.#pageId;
    const state = this.#state();
    if (line === null || line.start === null || pageId === null || state === null) return;
    if (line.preview?.end.x === end.x && line.preview.end.y === end.y) return;
    line.preview = cableLinePreview(state, pageId, line.start, end, line.request);
  }

  /** „Neu routen“ für die ausgewählten Leitungen (ein Undo-Schritt). */
  rerouteSelection(): void {
    const ids = this.selectionInfo().wireIds;
    if (ids.length > 0) this.run(rerouteWires(ids));
  }

  /** Leitungsnummern der ausgewählten Leitungen entfernen (ein Undo-Schritt). */
  removeWireNumbersOfSelection(): void {
    const ids = this.selectionInfo().wireIds;
    if (ids.length > 0) this.run(removeWireNumbers(ids));
  }

  /** Knotendarstellung der ausgewählten Knoten (ein Undo-Schritt). */
  setJunctionStyle(style: JunctionStyle): void {
    const ids = this.selectionInfo().junctionIds;
    if (ids.length === 0) return;
    if (ids.length === 1 && ids[0] !== undefined) {
      this.run(updateJunction(ids[0], { style }));
      return;
    }
    const tx = this.#deps.adapter.beginTransaction('commands.updateJunction');
    if (!tx.ok) {
      this.#deps.callbacks.onError(tx.error);
      return;
    }
    for (const id of ids) {
      const step = tx.value.execute(updateJunction(id, { style }));
      if (!step.ok) {
        tx.value.rollback();
        this.#deps.callbacks.onError(step.error);
        return;
      }
    }
    const done = tx.value.commit();
    if (!done.ok) this.#deps.callbacks.onError(done.error);
  }

  /**
   * Netz des ersten ausgewählten Leitungsobjekts hervorheben (Leitung, Knoten, Verbinder); ohne solche
   * Auswahl wird das Werkzeug „Netz“ aktiv. `true` = hervorgehoben.
   */
  highlightNetOfSelection(): boolean {
    const state = this.#state();
    if (state === null) return false;
    for (const id of this.#selected) {
      const kind = state.pageObjects.get(id)?.kind;
      if (
        kind === 'wire' ||
        kind === 'junction' ||
        kind === 'potentialConnector' ||
        kind === 'continuation'
      ) {
        return this.highlightNet({ objectId: id });
      }
    }
    this.setTool('net');
    return false;
  }

  /** Hebt das Netz des Ausgangspunkts hervor; ohne Netz wird die Hervorhebung entfernt. */
  highlightNet(seed: NetSeed | null): boolean {
    const model = this.#deps.adapter.connectivity;
    const net = seed === null || model === null ? undefined : netOfSeed(model, seed);
    this.#netSeed = net === undefined ? null : seed;
    this.#netCache = null;
    this.#pushOverlay();
    this.#touchStatus();
    return net !== undefined;
  }

  clearNetHighlight(): void {
    if (this.#netSeed === null) return;
    this.highlightNet(null);
  }

  // --- M13: Einsetzen, Verbinden, Schließen ------------------------------------------------

  get autoConnect(): boolean {
    return this.#autoConnect;
  }

  /** Schalter „Automatisch verbinden“ (App-Einstellung). */
  setAutoConnect(enabled: boolean): void {
    if (this.#autoConnect === enabled) return;
    this.#autoConnect = enabled;
    this.#pushOverlay();
    this.#touchStatus();
  }

  /** Zusatztasten aus Tastatur- und Zeigerereignissen; die Vorschau folgt sofort. */
  setModifiers(next: { readonly ctrl?: boolean; readonly alt?: boolean }): void {
    if (!this.#noteModifiers(next)) return;
    this.#pushOverlay();
    this.#touchStatus();
  }

  get modifiers(): { readonly ctrl: boolean; readonly alt: boolean } {
    return this.#modifiers;
  }

  /** Etwas hängt am Zeiger und lässt sich mit `Eingabe` absetzen. */
  get ghostActive(): boolean {
    return (
      this.#placement !== null ||
      this.#macro !== null ||
      this.#paste !== null ||
      this.#cabinetView !== null
    );
  }

  /**
   * Plan der gerade angezeigten Vorschau (Einsetzen und Verbinden) bzw. `null` ohne Anhängsel oder Ziehen und
   * solange `Strg` gehalten wird.
   */
  wiringPlan(): PlacementWiringPlan | null {
    const state = this.#state();
    const pageId = this.#pageId;
    if (state === null || pageId === null || this.#modifiers.ctrl) return null;
    const job = this.#wiringJob(state, pageId);
    if (job === null) return null;
    const cache = this.#wiringCache;
    if (cache?.state === state && cache.owner === job.owner && cache.key === job.key) {
      return cache.plan;
    }
    const lookup = this.#lookupFor(state);
    if (lookup === null) return null;
    let plan = planPlacementWiring(lookup, {
      pageId,
      parts: job.parts(),
      options: job.options,
      ...(job.ignoreIds === undefined ? {} : { ignoreIds: job.ignoreIds }),
    });
    if (job.probe !== undefined && plan.insertions.length + plan.connections.length > 0) {
      const probed = job.probe(lookup).prepare({ state, generateId: () => crypto.randomUUID() });
      if (probed.ok) plan = confirmedPlan(plan, state, probed.value);
    }
    this.#wiringCache = { state, owner: job.owner, key: job.key, plan };
    return plan;
  }

  /** „Löschen und Leitung schließen“ ist wählbar; ob es geht, entscheidet der Befehl und nennt den Grund. */
  canCloseWires(): boolean {
    const state = this.#state();
    return state !== null && this.#closeCandidate(state);
  }

  /** Löscht die ausgewählten Symbole und verbindet die Leitungen gegenüberliegender Anschlüsse. */
  deleteAndClose(): void {
    const before = this.#state();
    if (before === null || this.#selected.size === 0) return;
    const report = (value: unknown): void => {
      this.#reportNotices(before, value);
    };
    const result = this.run(deleteAndCloseWires([...this.#selected]));
    if (result.ok) report(result.value);
    else this.#deps.adapter.afterUnblock(report);
  }

  // --- M13: Texte verschieben --------------------------------------------------------------

  /** Gewählter Text bzw. `null`. */
  get selectedText(): MovableTextRef | null {
    return this.#textSelection;
  }

  /** Der gewählte Text samt Flächen; `null`, wenn es ihn nicht (mehr) sichtbar gibt. */
  selectedTextGeometry(): MovableText | null {
    const state = this.#state();
    const ref = this.#textSelection;
    if (state === null || ref === null) return null;
    const cache = this.#textCache;
    if (cache?.state === state && cache.ref === ref) return cache.text;
    const text =
      getMovableTexts(
        state,
        this.#deps.adapter.crossReferences,
        ref.objectId,
        approximateTextMetrics,
      ).find((t) => t.kind === ref.kind && t.key === ref.key) ?? null;
    this.#textCache = { state, ref, text };
    return text;
  }

  /** Der gewählte Text ist verschoben. */
  canResetText(): boolean {
    const ref = this.#textSelection;
    const object = ref === null ? undefined : this.#state()?.pageObjects.get(ref.objectId);
    if (ref === null || object === undefined) return false;
    const offset = storedOffset(object, ref);
    return offset.x !== 0 || offset.y !== 0;
  }

  /** Ausgewählte Objekte mit verschobenen Texten auf änderbaren Layern. */
  #movedTextObjects(): EntityId[] {
    const state = this.#state();
    if (state === null) return [];
    return [...this.#selected].filter((id) => {
      const object = state.pageObjects.get(id);
      return (
        object !== undefined &&
        hasMovedTexts(object) &&
        state.layers.get(object.layerId)?.locked !== true
      );
    });
  }

  canResetAllTexts(): boolean {
    return this.#movedTextObjects().length > 0;
  }

  /** „Text zurücksetzen“ für den gewählten Text. */
  resetSelectedText(): void {
    const ref = this.#textSelection;
    if (ref !== null && this.canResetText()) this.run(resetTexts([ref]));
  }

  /** „Alle Texte dieses Symbols zurücksetzen“ für die Auswahl. */
  resetSelectionTexts(): void {
    const ids = this.#movedTextObjects();
    if (ids.length > 0) this.run(resetAllTexts(ids));
  }

  /** `Alt` gehört gerade zum Textziehen (bzw. gehörte bis eben dazu). */
  claimsAlt(): boolean {
    return this.#altUsed || this.#interaction.type === 'textDrag';
  }

  releaseAlt(): void {
    this.#altUsed = false;
  }

  /**
   * Der gewählte Text, wenn er für sich allein bedient wird. In einer Mehrfachauswahl (Rechtsklick) ist er nur
   * Ziel von „Text zurücksetzen“; Tasten gelten dann der ganzen Auswahl.
   */
  #soleText(): MovableTextRef | null {
    return this.#selected.size === 1 ? this.#textSelection : null;
  }

  #setTextSelection(ref: MovableTextRef | null): void {
    this.#textSelection = ref;
    this.#textDeleteIgnored = false;
    this.#touchStatus();
  }

  /** Text unter dem Punkt; Kandidaten aus dem Raumindex und den Querverweis-Layouts. */
  #textAt(page: Vec2): MovableText | null {
    const state = this.#state();
    const queries = this.#queries();
    const pageId = this.#pageId;
    if (state === null || queries === null || pageId === null) return null;
    const model = this.#deps.adapter.crossReferences;
    const tolerance = this.#toleranceFor(MirrorLineTolerancePx);
    const ids = new Set<EntityId>(
      model === null
        ? []
        : this.#crossReferenceHits.objectsAt(
            state,
            model,
            pageId,
            page,
            tolerance,
            approximateTextMetrics,
          ),
    );
    for (const hit of queries.hitTest(pageId, page, this.#toleranceFor(HitTolerancePx))) {
      ids.add(hit.objectId);
    }
    return hitMovableText(state, model, [...ids], page, tolerance, approximateTextMetrics);
  }

  /** Versatz während des Ziehens: `Alt` oder ausgeschalteter Fang = frei. */
  #textDragOffset(drag: Extract<Interaction, { type: 'textDrag' }>): Point {
    return draggedOffset(
      drag.text.offset,
      drag.startPage,
      drag.page,
      this.#snapEnabled && !this.#modifiers.alt,
    );
  }

  #textOverlay(): DrawCommand[] {
    const interaction = this.#interaction;
    if (interaction.type === 'textDrag') {
      return movableTextOverlayCommands(interaction.text, this.#textDragOffset(interaction));
    }
    const text = this.selectedTextGeometry();
    return text === null ? [] : movableTextOverlayCommands(text);
  }

  #finishTextDrag(drag: Extract<Interaction, { type: 'textDrag' }>): void {
    const offset = this.#textDragOffset(drag);
    if (offset.x === drag.text.offset.x && offset.y === drag.text.offset.y) return;
    this.run(moveText(drag.text, offset));
  }

  get netHighlighted(): boolean {
    return this.#netSeed !== null;
  }

  // --- Eingabe -----------------------------------------------------------------------------

  pointerDown(event: {
    x: number;
    y: number;
    button: number;
    shift: boolean;
    ctrl?: boolean;
    alt?: boolean;
  }): void {
    if (this.#promptOpen) return;
    this.#noteModifiers(event);
    const camera = this.#deps.renderer;
    const px = { x: event.x, y: event.y };
    if (event.button === 1 || (event.button === 0 && this.#spaceDown)) {
      this.#interaction = { type: 'pan', lastX: px.x, lastY: px.y };
      return;
    }
    if (event.button !== 0 || this.#pageId === null) return;
    const page = camera.screenToPage(px);
    if (this.#notice !== null) {
      this.#notice = null;
      this.#touchStatus();
    }
    if (this.#cabinetView !== null) {
      this.#placeCabinetViewAt(page);
      return;
    }
    if (this.#macro !== null) {
      this.#placeMacroAtGhost(page);
      return;
    }
    if (this.#image !== null) {
      this.#placeImageAt(page);
      return;
    }
    if (this.#placement !== null) {
      this.#updatePlacementGhost(page);
      this.#placeAtGhost();
      return;
    }
    if (this.#paste !== null) {
      this.#updatePasteGhost(page);
      void this.#pasteAtGhost();
      return;
    }
    if (this.#tool === 'wire') {
      this.#wirePointerDown(page, event.shift);
      return;
    }
    if (this.#connector !== null) {
      this.#placeConnector(page);
      return;
    }
    if (this.#tool === 'net') {
      const hit = this.#wireHit(page);
      const seed = seedOfTarget(hit.target);
      this.highlightNet(seed);
      return;
    }
    if (this.#tool === 'cableDefinition') {
      this.#cableLinePointerDown(page);
      return;
    }
    if (this.#tool === 'select') {
      // Reihenfolge (ADR 0084): Griffe der gewählten Leitung, Text, Segment, Objekt.
      const resize = event.shift ? null : this.#imageResizeAt(page);
      if (resize !== null) {
        this.#interaction = resize;
        this.#pushOverlay();
        return;
      }
      const grip = event.shift ? null : this.#wireEditAt(page, 'grip');
      const text = grip === null ? this.#textAt(page) : null;
      const edit =
        grip ?? (event.shift || text !== null ? null : this.#wireEditAt(page, 'segment'));
      if (edit !== null) {
        this.#setTextSelection(null);
        this.#interaction = edit;
        this.#pushOverlay();
        return;
      }
      const hit = text?.objectId ?? this.#hitAt(page);
      if (event.shift) {
        if (hit !== null) {
          this.#toggle(hit);
        } else {
          this.#interaction = { type: 'box', startPx: px, startPage: page, shift: true };
        }
        return;
      }
      if (hit !== null) {
        if (!this.#selected.has(hit)) this.#setSelected(new Set([hit]));
        this.#setTextSelection(this.#selected.size === 1 ? text : null);
        this.#interaction = {
          type: 'press',
          startPx: px,
          startPage: page,
          hitId: hit,
          shift: false,
          text,
        };
        this.#pushOverlay();
        this.#touchStatus();
      } else {
        this.#interaction = { type: 'box', startPx: px, startPage: page, shift: false };
      }
      return;
    }
    if (!isDrawingTool(this.#tool)) return;
    const point = this.#snap(page).point;
    if (this.#tool === 'dimension' && this.#refuseDimension(point)) return;
    void this.#toolClick(this.#tool, point);
  }

  pointerMove(event: { x: number; y: number; ctrl?: boolean; alt?: boolean }): void {
    this.#noteModifiers(event);
    this.#keyGhost = null;
    const px = { x: event.x, y: event.y };
    const interaction = this.#interaction;
    if (interaction.type === 'pan') {
      this.#fitMode = false;
      this.#beginLod();
      const r = this.#deps.renderer;
      r.setCamera(panBy(r.getCamera(), px.x - interaction.lastX, px.y - interaction.lastY));
      interaction.lastX = px.x;
      interaction.lastY = px.y;
      this.#touchStatus();
      return;
    }
    const page = this.#deps.renderer.screenToPage(px);
    this.#cursor = px;
    if (interaction.type === 'textDrag') {
      interaction.page = page;
      if (this.#modifiers.alt) this.#altUsed = true;
      this.#cursorPage = { x: Math.round(page.x), y: Math.round(page.y) };
      this.#pushOverlay();
      this.#touchStatus();
      return;
    }
    if (this.#macro !== null || this.#image !== null) {
      this.#moveGhost(page);
      return;
    }
    if (interaction.type === 'imageResize') {
      interaction.preview = resizeImageBox(
        interaction.box,
        interaction.corner,
        this.#gridPoint(page),
      );
      this.#pushOverlay();
      this.#touchStatus();
      return;
    }
    if (this.#placement !== null || this.#paste !== null || this.#cabinetView !== null) {
      this.#moveGhost(page);
      return;
    }
    if (
      this.#tool === 'wire' ||
      this.#tool === 'net' ||
      interaction.type === 'grip' ||
      interaction.type === 'segment' ||
      interaction.type === 'sweep'
    ) {
      this.#wirePointerMove(page);
      this.#pushOverlay();
      this.#touchStatus();
      return;
    }
    if (this.#tool === 'cableDefinition') {
      const snapped = this.#snap(page);
      this.#cursorPage = snapped.point;
      this.#snapMarker =
        snapped.kind === null ? null : { point: snapped.point, kind: snapped.kind };
      this.#updateCableLinePreview(snapped.point);
      this.#pushOverlay();
      this.#touchStatus();
      return;
    }
    if (this.#connector !== null) {
      const snapped = this.#snap(page);
      this.#connector.position = snapped.point;
      this.#cursorPage = snapped.point;
      this.#snapMarker =
        snapped.kind === null ? null : { point: snapped.point, kind: snapped.kind };
      this.#pushOverlay();
      this.#touchStatus();
      return;
    }
    const snapped = this.#snap(page);
    this.#cursorPage = snapped.point;
    this.#snapMarker =
      this.#tool !== 'select' || interaction.type === 'move'
        ? snapped.kind === null
          ? null
          : { point: snapped.point, kind: snapped.kind }
        : null;
    if (interaction.type === 'press') {
      if (
        Math.hypot(px.x - interaction.startPx.x, px.y - interaction.startPx.y) >= DragThresholdPx
      ) {
        // Ein Text allein (nicht Teil einer Mehrfachauswahl) wird für sich bewegt.
        const text = this.#selected.size === 1 ? this.selectedTextGeometry() : null;
        if (interaction.text !== null && text !== null) {
          this.#interaction = { type: 'textDrag', text, startPage: interaction.startPage, page };
          if (this.#modifiers.alt) this.#altUsed = true;
        } else this.#beginMove(interaction.startPage);
      }
    } else if (interaction.type === 'box') {
      const start = interaction.startPage;
      const box: Box = {
        minX: Math.min(start.x, page.x),
        minY: Math.min(start.y, page.y),
        maxX: Math.max(start.x, page.x),
        maxY: Math.max(start.y, page.y),
      };
      this.#box = { box, mode: page.x >= start.x ? 'inside' : 'intersect' };
    }
    if (this.#interaction.type === 'move') this.#continueMove(snapped.point);
    if (this.#tool === 'select' && this.#interaction.type === 'idle') {
      this.#hover = this.#hitAt(page);
      this.#updateCrossReferenceHover(page);
    } else if (this.#interaction.type !== 'idle') {
      this.#hover = null;
      this.#crossReferenceHover = null;
    }
    this.#pushOverlay();
    this.#touchStatus();
  }

  pointerUp(event: { x: number; y: number; button: number; ctrl?: boolean; alt?: boolean }): void {
    this.#noteModifiers(event);
    const interaction = this.#interaction;
    if (interaction.type === 'pan') {
      this.#interaction = { type: 'idle' };
      return;
    }
    if (event.button !== 0) return;
    if (interaction.type === 'grip' || interaction.type === 'segment') {
      this.#interaction = { type: 'idle' };
      this.#finishWireEdit(interaction);
    } else if (interaction.type === 'imageResize') {
      this.#interaction = { type: 'idle' };
      this.#finishImageResize(interaction);
    } else if (interaction.type === 'sweep') {
      this.#interaction = { type: 'idle' };
      this.#finishSweep();
    } else if (interaction.type === 'move') {
      this.#finishMove();
    } else if (interaction.type === 'textDrag') {
      interaction.page = this.#deps.renderer.screenToPage({ x: event.x, y: event.y });
      if (this.#modifiers.alt) this.#altUsed = true;
      this.#interaction = { type: 'idle' };
      this.#finishTextDrag(interaction);
    } else if (interaction.type === 'press') {
      // Klick ohne Ziehen auf ein Objekt einer Mehrfachauswahl: nur dieses auswählen.
      if (this.#selected.size > 1 && interaction.hitId !== null) {
        this.#setSelected(new Set([interaction.hitId]));
        this.#setTextSelection(interaction.text);
      }
      this.#interaction = { type: 'idle' };
    } else if (interaction.type === 'box') {
      this.#finishBox(interaction, { x: event.x, y: event.y });
    }
    this.#pushOverlay();
    this.#touchStatus();
  }

  /**
   * Doppelklick. Im Auswahlwerkzeug ohne laufende Aktion: Querverweis unter dem Zeiger folgen (M4,
   * `event` = Bildschirmpunkt; Einfachklick bleibt Auswahl). Liefert `true`, wenn gesprungen wurde.
   */
  doubleClick(event?: { x: number; y: number; ctrl?: boolean }): boolean {
    if (
      event !== undefined &&
      this.#tool === 'select' &&
      this.#placement === null &&
      this.#paste === null &&
      this.#cabinetView === null &&
      this.#macro === null &&
      this.#image === null &&
      this.#connector === null &&
      this.#interaction.type === 'idle' &&
      !this.#promptOpen
    ) {
      this.#updateCrossReferenceHover(this.#deps.renderer.screenToPage(event));
      const region = this.#crossReferenceHover;
      if (region !== null) {
        this.#crossReferenceHover = null;
        return this.followCrossReference(region.target, event.ctrl === true);
      }
      this.#openCabinetAt(this.#deps.renderer.screenToPage(event));
      return false;
    }
    if (this.#tool === 'polyline') this.#finishPolyline();
    if (this.#tool === 'wire' && this.#wire !== null) {
      const input = finishAtLastWaypoint(this.#wire);
      if (input === null) return false;
      const result = this.#drawLines(drawWire(input));
      if (result.ok) this.#wire = null;
      this.#pushOverlay();
      this.#touchStatus();
    }
    return false;
  }

  wheel(event: { x: number; y: number; deltaY: number }): void {
    if (event.deltaY === 0) return;
    const steps = Math.max(-3, Math.min(3, -event.deltaY / 100));
    this.#zoom({ x: event.x, y: event.y }, wheelFactor(steps));
  }

  pointerLeave(): void {
    this.#cursor = null;
    this.#cursorPage = null;
    this.#snapMarker = null;
    this.#hover = null;
    this.#crossReferenceHover = null;
    this.#pushOverlay();
    this.#touchStatus();
  }

  /** Tastatur. Rückgabe `true` = Ereignis verbraucht (preventDefault). */
  keyDown(event: { key: string; shift: boolean; ctrl: boolean; repeat?: boolean }): boolean {
    if (this.#promptOpen) return false;
    if (this.ghostActive) this.#noteModifiers({ ctrl: event.ctrl });
    const ghost = this.#ghostKey(event.key, event.shift);
    if (ghost !== null) return ghost;
    switch (event.key) {
      case 'n':
      case 'N':
        if (event.ctrl) return false;
        return this.selectAdjacent(event.shift ? -1 : 1);
      case 'Escape':
        if (this.#cableLine !== null && this.#interaction.type === 'idle') {
          if (this.#cableLine.start === null) this.setTool('select');
          else this.cancel();
        } else if (this.#connector !== null && this.#interaction.type === 'idle') {
          this.setTool('select');
        } else if (
          this.#interaction.type !== 'idle' ||
          this.#points.length > 0 ||
          this.#placement !== null ||
          this.#paste !== null ||
          this.#cabinetView !== null ||
          this.#macro !== null ||
          this.#image !== null ||
          this.#notice !== null ||
          this.#wire !== null ||
          this.#sweep !== null
        ) {
          this.cancel();
        } else if (this.#soleText() !== null) {
          // M13: erst die Textwahl, beim nächsten Mal das Objekt.
          this.#setTextSelection(null);
          this.#pushOverlay();
        } else if (this.#selected.size > 0) this.clearSelection();
        else if (this.#tool !== 'select') this.setTool('select');
        else if (this.#netSeed !== null) this.clearNetHighlight();
        return true;
      case 'Enter':
        if (this.#tool === 'polyline') {
          this.#finishPolyline();
          return true;
        }
        return false;
      case ' ':
        if (this.#placement !== null) {
          if (event.repeat !== true) this.#rotateGhost();
          return true;
        }
        if (this.#connector !== null) {
          if (event.repeat !== true) {
            const placement = this.#connector.placement;
            this.#connector.placement = {
              ...placement,
              direction: nextDirection(placement.direction),
            };
            this.#pushOverlay();
          }
          return true;
        }
        if (this.#image !== null) {
          if (event.repeat !== true) this.#rotateImageGhost();
          return true;
        }
        if (this.#paste !== null || this.#cabinetView !== null || this.#macro !== null) return true;
        if (this.#interaction.type === 'move') {
          if (event.repeat !== true) this.#rotateDuringMove();
          return true;
        }
        this.#spaceDown = true;
        return true;
      case 'r':
      case 'R':
        if (event.repeat === true) return true;
        if (this.#image !== null) {
          this.#rotateImageGhost();
          return true;
        }
        if (this.#placement !== null) {
          this.#rotateGhost();
          return true;
        }
        if (this.#selected.size === 0) return false;
        this.transformSelection('rotate');
        return true;
      case 'm':
      case 'M':
        if (event.repeat === true) return true;
        if (this.#placement !== null) {
          this.#mirrorGhost();
          return true;
        }
        if (this.#selected.size === 0) return false;
        this.transformSelection(event.shift ? 'mirrorVertical' : 'mirrorHorizontal');
        return true;
      case 'l':
      case 'L':
        if (event.ctrl || this.#pageId === null) return false;
        if (event.repeat !== true && this.#tool !== 'wire') this.setTool('wire');
        return true;
      case 'i':
      case 'I':
        if (this.#deps.callbacks.onShowLibrary === undefined) return false;
        this.#deps.callbacks.onShowLibrary();
        return true;
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown':
        return this.#nudge(event.key, event.shift);
      default:
        return false;
    }
  }

  keyUp(event: { key: string }): void {
    if (event.key === ' ') this.#spaceDown = false;
  }

  // --- M12: ohne Maus -----------------------------------------------------------------------

  /** Wählt das nächste bzw. vorige Objekt der Seite (Lesefolge) und holt es ins Bild. */
  selectAdjacent(direction: 1 | -1): boolean {
    const state = this.#state();
    const queries = this.#queries();
    if (state === null || queries === null || this.#pageId === null) return false;
    const all = { minX: -1e9, minY: -1e9, maxX: 1e9, maxY: 1e9 };
    const entries = queries
      .selectInBox(this.#pageId, all, 'intersect')
      .flatMap((id) => {
        const object = state.pageObjects.get(id);
        return object === undefined ? [] : [{ object, box: queries.getBounds(object) }];
      })
      .sort(
        (a, b) =>
          a.box.minY - b.box.minY ||
          a.box.minX - b.box.minX ||
          (a.object.id < b.object.id ? -1 : 1),
      );
    if (entries.length === 0) return false;
    const current =
      this.#selected.size === 1
        ? entries.findIndex((entry) => this.#selected.has(entry.object.id))
        : -1;
    const index =
      current < 0
        ? direction === 1
          ? 0
          : entries.length - 1
        : (current + direction + entries.length) % entries.length;
    const entry = entries[index];
    if (entry === undefined) return false;
    this.#setSelected(new Set([entry.object.id]));
    const center = {
      x: (entry.box.minX + entry.box.maxX) / 2,
      y: (entry.box.minY + entry.box.maxY) / 2,
    };
    const camera = this.#deps.renderer.getCamera();
    const margin = 24;
    if (
      Math.abs(center.x - camera.center.x) * camera.scale > this.#viewport.width / 2 - margin ||
      Math.abs(center.y - camera.center.y) * camera.scale > this.#viewport.height / 2 - margin
    ) {
      this.#fitMode = false;
      this.#deps.renderer.setCamera({ center, scale: camera.scale });
    }
    this.#announce = {
      kind: entry.object.kind,
      name: announcedName(state, entry.object),
      index: index + 1,
      count: entries.length,
      revision: this.#selectionRev,
    };
    this.#pushOverlay();
    this.#touchStatus();
    return true;
  }

  /** Vorschau unter dem Zeiger bzw. an der Tastaturlage nachführen. */
  #moveGhost(page: Vec2): void {
    if (this.#macro !== null) {
      this.#macro.position = this.#gridPoint(page);
      this.#cursorPage = this.#macro.position;
    } else if (this.#image !== null) {
      this.#image.position = this.#gridPoint(page);
      this.#cursorPage = this.#image.position;
    } else if (this.#placement !== null) this.#updatePlacementGhost(page);
    else if (this.#paste !== null) this.#updatePasteGhost(page);
    else if (this.#cabinetView !== null) {
      this.#cabinetView.position = this.#gridPoint(page);
      this.#cursorPage = this.#cabinetView.position;
    }
    this.#pushOverlay();
    this.#touchStatus();
  }

  /**
   * Absetzen ohne Maus: Pfeiltasten bewegen die Vorschau im Raster (mit Umschalt fünffach), Eingabe setzt sie ab.
   * `null`: Taste nicht zuständig.
   */
  #ghostKey(key: string, shift: boolean): boolean | null {
    const active =
      this.#placement !== null ||
      this.#macro !== null ||
      this.#image !== null ||
      this.#paste !== null ||
      this.#cabinetView !== null;
    if (!active) return null;
    const dx = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0;
    const dy = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
    if (dx === 0 && dy === 0 && key !== 'Enter') return null;
    const step = this.#gridSize() * (shift ? 5 : 1);
    const from = this.#keyGhost ?? this.#gridPoint(this.#deps.renderer.getCamera().center);
    const to = { x: from.x + dx * step, y: from.y + dy * step };
    this.#keyGhost = to;
    this.#moveGhost(to);
    if (key !== 'Enter') return true;
    if (this.#macro !== null) this.#placeMacroAtGhost(to);
    else if (this.#image !== null) this.#placeImageAt(to);
    else if (this.#placement !== null) this.#placeAtGhost();
    else if (this.#paste !== null) void this.#pasteAtGhost();
    else this.#placeCabinetViewAt(to);
    return true;
  }

  // --- intern: Modell und Anzeige ---------------------------------------------------------

  #state(): DocumentState | null {
    return this.#deps.adapter.state;
  }

  #syncModel(): void {
    const adapter = this.#deps.adapter;
    if (adapter.generation === this.#generation) {
      this.#touchStatus();
      return;
    }
    this.#generation = adapter.generation;
    this.#offState?.();
    this.#offState = null;
    this.cancel();
    this.#connector = null;
    this.#netSeed = null;
    this.#netCache = null;
    this.#history.clear();
    this.#crossReferenceHits.clear();
    this.#crossReferenceHover = null;
    this.#clearJumpMarker();
    const state = adapter.state;
    const editor = adapter.editor;
    this.#previousState = state;
    if (state === null || editor === null) {
      this.#tabs = EmptyPageTabs;
      this.#fitTabs.clear();
      this.#pageId = null;
      this.#setSelected(new Set());
      this.#rebuildDisplay();
      this.#setReady(false);
      this.#touchStatus();
      return;
    }
    this.#offState = editor.onStateChanged((event) => {
      this.#onStateChanged(event.state, event.delta, event.origin);
    });
    // Neuladen oder anderes Projekt: Nur Reiter vorhandener Seiten bleiben, sonst gilt die erste Seite.
    this.#pruneTabs(state);
    const keep = this.#pageId !== null && state.pages.has(this.#pageId);
    this.#pageId = keep ? this.#pageId : this.#tabs.activePageId;
    if (this.#pageId !== null) {
      this.#tabs = reducePageTabs(this.#tabs, {
        type: 'open',
        pageId: this.#pageId,
        where: 'current',
      });
    }
    this.#setSelected(new Set());
    this.#rebuildDisplay();
    this.zoomToFit();
    this.#touchStatus();
  }

  #pruneTabs(state: DocumentState): void {
    this.#tabs = reducePageTabs(this.#tabs, {
      type: 'prune',
      pageIds: new Set(state.pages.keys()),
      fallback: getOrderedPages(state)[0]?.id ?? null,
    });
  }

  #onStateChanged(
    state: DocumentState,
    delta: { readonly changes: readonly EntityChange[] },
    origin: string,
  ): void {
    const previous = this.#previousState ?? undefined;
    this.#previousState = state;
    const pageId = this.#pageId;
    // M15: Kommt in ein Projekt ohne Seite wieder eine, wird sie gezeigt (Reiter sind nur ohne Seiten leer).
    if (pageId === null && state.pages.size > 0) {
      this.#pruneTabs(state);
      this.#showPage(this.#tabs.activePageId);
      return;
    }
    if (origin === 'reset' || pageId === null) {
      this.#crossReferenceHits.clear();
      this.#rebuildDisplay();
      return;
    }
    if (!state.pages.has(pageId)) {
      // Aktuelle Seite wurde gelöscht (auch per Undo einer Neuanlage): Ihr Reiter schließt.
      this.#history.prune(
        (id) => state.pages.has(id),
        (id) => state.pageObjects.has(id),
      );
      this.cancel();
      this.#pageId = null;
      this.#pruneTabs(state);
      this.#showPage(this.#tabs.activePageId);
      return;
    }
    if (this.#tabs.tabs.some((tab) => !state.pages.has(tab.pageId))) this.#pruneTabs(state);
    // Querverweise (M4): das Update zu diesem Zustand hat der Adapter schon berechnet (während einer
    // Transaktion `null`: Texte folgen beim Abschluss, die Items wandern mit ihren Objekten).
    const crossReferences = this.#deps.adapter.crossReferenceUpdateFor(state);
    this.#noteCrossReferenceHits(state, delta, crossReferences);
    let rebuild = false;
    const objectIds: EntityId[] = [];
    const deviceIds: EntityId[] = [];
    const projectSymbolIds: EntityId[] = [];
    const potentialIds: EntityId[] = [];
    // M5: Kabel, Kabeltypen und Adern wirken auf die Beschriftung der Kabeldefinitionslinien (render
    // `cableDefinitionIdsFor`, gelöschte über `previous`); Klemmen/Pins auf den Text ihrer Darstellungen.
    const cableIds: EntityId[] = [];
    const cableTypeIds: EntityId[] = [];
    const cableCoreIds: EntityId[] = [];
    let removedAny = false;
    for (const change of delta.changes) {
      if (change.kind === 'device') {
        deviceIds.push(change.id);
        continue;
      }
      if (change.kind === 'cable') {
        cableIds.push(change.id);
        continue;
      }
      if (change.kind === 'cableType') {
        cableTypeIds.push(change.id);
        continue;
      }
      if (change.kind === 'cableCore') {
        cableCoreIds.push(change.id);
        continue;
      }
      if (change.kind === 'stripEntry') {
        for (const usage of entryUsage(state, previous, change.id)) {
          if (state.pageObjects.get(usage)?.pageId === pageId) objectIds.push(usage);
        }
        continue;
      }
      // M7: Adresse, Symbolname usw. stehen als Text an den Darstellungen des Kanals
      if (change.kind === 'plcChannel') {
        for (const usage of channelUsage(state, previous, change.id)) {
          if (state.pageObjects.get(usage)?.pageId === pageId) objectIds.push(usage);
        }
        continue;
      }
      if (
        change.kind === 'plcModule' ||
        change.kind === 'plcStation' ||
        change.kind === 'busNetwork' ||
        change.kind === 'busNode'
      ) {
        continue;
      }
      if (
        change.kind === 'terminalStrip' ||
        change.kind === 'terminalBridge' ||
        change.kind === 'terminalType'
      ) {
        // ohne eigene Darstellung (Kennzeichen über `device`, Klemmentexte über `stripEntry`)
        continue;
      }
      if (change.kind === 'potential') {
        potentialIds.push(change.id);
        continue;
      }
      if (change.kind === 'projectSymbol') {
        projectSymbolIds.push(change.id);
        continue;
      }
      if (change.kind !== 'pageObject') {
        rebuild = true;
        continue;
      }
      const before = change.before;
      const after = change.after;
      const onPage = (after ?? before)?.pageId === pageId;
      if (!onPage) continue;
      if (before !== null && after !== null) {
        if (before.layerId !== after.layerId || before.z !== after.z) rebuild = true;
        else objectIds.push(change.id);
      } else if (after === null) {
        removedAny = true;
        objectIds.push(change.id);
      } else {
        rebuild = true;
      }
    }
    // M8: Schrankansichten hängen am Modell, nicht an ihrem Seitenobjekt
    if (!rebuild && changesCabinetViews(delta.changes)) {
      for (const view of cabinetViewsOnPage(state, pageId)) objectIds.push(view.id);
    }
    // Auswahl bereinigen
    if (removedAny || rebuild) {
      const kept = new Set<EntityId>();
      for (const id of this.#selected) if (state.pageObjects.has(id)) kept.add(id);
      if (kept.size !== this.#selected.size) this.#setSelected(kept);
      if (this.#hover !== null && !state.pageObjects.has(this.#hover)) this.#hover = null;
      this.#history.prune(
        (id) => state.pages.has(id),
        (id) => state.pageObjects.has(id),
      );
    }
    if (deviceIds.length > 0) this.#refreshGhostDevice();
    this.#crossReferenceHover = null;
    if (rebuild) {
      this.#rebuildDisplay();
    } else if (
      objectIds.length > 0 ||
      deviceIds.length > 0 ||
      projectSymbolIds.length > 0 ||
      potentialIds.length > 0 ||
      cableIds.length > 0 ||
      cableTypeIds.length > 0 ||
      cableCoreIds.length > 0 ||
      crossReferences?.all === true ||
      (crossReferences?.changedObjectIds.size ?? 0) > 0
    ) {
      this.#updateItems(state, {
        objectIds,
        deviceIds,
        projectSymbolIds,
        potentialIds,
        cableIds,
        cableTypeIds,
        cableCoreIds,
        previous,
        crossReferenceObjectIds: crossReferences?.changedObjectIds,
        crossReferencesAll: crossReferences?.all === true,
      });
    }
    if (delta.changes.some((c) => StockChanges.has(c.kind))) this.#refreshSequence();
    this.#pushOverlay();
    this.#touchStatus();
  }

  #layoutResolver(): ReturnType<typeof createSymbolLayoutResolver> {
    this.#symbolLayout ??= createSymbolLayoutResolver(() => {
      const state = this.#state();
      if (state === null) throw new Error('kein Dokument geöffnet');
      return state;
    }, approximateTextMetrics);
    return this.#symbolLayout;
  }

  #rebuildDisplay(): void {
    const renderer = this.#deps.renderer;
    const state = this.#state();
    const context = this.#deps.getContext();
    if (state === null || this.#pageId === null || context.projectInfo === null) {
      const empty: PageDisplayList = { pageId: '', sheetWidth: 0, sheetHeight: 0, items: [] };
      renderer.setDisplayList(empty);
      this.#setReady(false);
      return;
    }
    const list = buildPageDisplayList(this.#pageId, {
      state,
      projectInfo: context.projectInfo,
      translate: context.translate,
      language: context.language,
      purpose: 'screen',
      wireColors: this.#wireColors,
      crossReferences: this.#deps.adapter.crossReferences ?? undefined,
      pageNumbering: context.pageNumbering?.(this.#pageId),
    });
    renderer.setLayers([...state.layers.values()]);
    renderer.setDisplayList(list);
    if (this.#fitMode) renderer.zoomToFit();
    this.#applyViewOptions();
    this.#setReady(true);
  }

  #setReady(value: boolean): void {
    if (this.#ready === value) return;
    this.#ready = value;
    for (const listener of [...this.#readyListeners]) listener();
  }

  #gridSize(): number {
    const state = this.#state();
    if (state === null) return 400;
    const page = this.#pageId === null ? undefined : state.pages.get(this.#pageId);
    return page?.gridSize ?? state.settings.gridSize;
  }

  #applyViewOptions(): void {
    const options: ViewOptions = {
      gridVisible: this.#gridVisible,
      snapEnabled: this.#snapEnabled,
      snapRadiusPx: SnapRadiusPx,
    };
    this.#deps.renderer.setViewOptions(options, this.#gridSize());
  }

  #pushOverlay(): void {
    // Jedes Ende des Ziehens (Loslassen, Esc, Fehler, Seitenwechsel) stellt hier das volle Bild her.
    this.#deps.renderer.setDragging?.(this.#interaction.type === 'move');
    const placement = this.#placement;
    const paste = this.#paste;
    let ghost: readonly DrawCommand[] | null = null;
    let markers: readonly Vec2[] | undefined;
    if (placement?.position !== undefined && placement.position !== null) {
      ghost = translateCommands(
        placement.preview.commands,
        placement.position.x,
        placement.position.y,
      );
      markers = translateVecs(
        placement.preview.connections,
        placement.position.x,
        placement.position.y,
      );
    } else if (paste?.position !== undefined && paste.position !== null) {
      ghost = translateCommands(paste.ghost, paste.position.x, paste.position.y);
    } else if (this.#macro !== null && this.#macro.position !== null) {
      const { position } = this.#macro;
      ghost = translateCommands(this.#macro.placement.ghost, position.x, position.y);
    } else if (this.#image !== null && this.#image.position !== null) {
      ghost = this.#imageGhost(this.#image, this.#imageBox(this.#image, this.#image.position));
    } else if (this.#cabinetView !== null && this.#cabinetView.position !== null) {
      const { position } = this.#cabinetView;
      ghost = translateCommands(this.#cabinetView.ghost, position.x, position.y);
    }
    const state = this.#state();
    const pageId = this.#pageId;
    const drawing =
      isDrawingTool(this.#tool) && this.#cursorPage !== null && this.#points.length > 0
        ? previewCommands(
            this.#tool,
            pageId ?? '',
            this.#points,
            { x: Math.round(this.#cursorPage.x), y: Math.round(this.#cursorPage.y) },
            { textHeight: state?.settings.defaultTextHeight ?? 350 },
          )
        : [];
    const wiring = this.wiringPlan();
    const preview = [
      ...(wiring === null ? [] : planCommands(wiring, this.#toleranceFor(1))),
      ...(ghost ?? [...drawing, ...this.#wirePreview(), ...this.#textOverlay()]),
    ];
    if (this.#tool === 'wire' && state !== null && pageId !== null) {
      markers = connectionPoints(state, pageId);
    }
    const openEnds = state === null || pageId === null ? [] : openEndPoints(state, pageId);
    const net = this.#netOverlay();
    const rule = this.#ruleMarker?.pageId === pageId ? this.#ruleMarker : null;
    const jump = this.#jumpMarker?.pageId === pageId ? this.#jumpMarker : null;
    const xrefHover = this.#crossReferenceHover;
    this.#deps.renderer.setOverlay({
      selectedIds: this.#selected,
      hoverId: this.#hover,
      preview,
      selectionBox: this.#box,
      snapMarker: this.#snapMarker,
      ...(markers === undefined ? {} : { connectionMarkers: markers }),
      ...(openEnds.length === 0 ? {} : { openEndMarkers: openEnds }),
      ...(net === null ? {} : { netHighlight: net }),
      ...(rule === null ? {} : { ruleMarker: { point: rule.point, severity: rule.severity } }),
      ...(xrefHover === null ? {} : { crossReferenceHover: xrefHover.box }),
      ...(jump === null ? {} : { jumpMarker: jump.box }),
    });
  }

  /** Vorschau der Leitungswerkzeuge: Leitung, Mehrfachleitung, Verbinder, Griffe und Bearbeitung. */
  #wirePreview(): DrawCommand[] {
    const state = this.#state();
    const pageId = this.#pageId;
    if (state === null || pageId === null) return [];
    const out: DrawCommand[] = [];
    if (this.#wire !== null) out.push(...wirePreviewCommands(this.#wire));
    if (this.#sweep !== null && this.#cursorPage !== null) {
      out.push(...sweepPreviewCommands(this.#sweep.starts, this.#cursorPage));
    }
    const line = this.#cableLine;
    if (line?.start !== undefined && line.start !== null && line.preview !== null) {
      out.push(...cableLinePreviewCommands(line.preview, state.settings.defaultTextHeight));
    }
    const connector = this.#connector;
    if (connector?.position !== undefined && connector.position !== null) {
      out.push(
        ...connectorGhostCommands(
          state,
          connector.placement,
          pageId,
          connector.position,
          this.#deps.getContext().language,
        ),
      );
    }
    const interaction = this.#interaction;
    const image = this.#selectedImage();
    if (interaction.type === 'imageResize') {
      const object = state.pageObjects.get(interaction.objectId);
      if (object?.kind === 'image') out.push(...this.#imageGhost(object, interaction.preview));
    } else if (image !== null) {
      out.push(...imageGripCommands(image.box, this.#toleranceFor(GripSizePx)));
    }
    if (interaction.type === 'grip') {
      out.push(...polylineCommand(interaction.preview, WirePreviewStroke));
    } else if (interaction.type === 'segment') {
      out.push(
        ...polylineCommand(
          shiftSegment(interaction.points, interaction.index, interaction.offset),
          WirePreviewStroke,
        ),
      );
    } else {
      const wire = this.#selectedWire();
      if (wire !== null) {
        out.push(...gripCommands(wire.points, this.#toleranceFor(GripSizePx)));
      }
    }
    return out;
  }

  /** Netz-Hervorhebung der aktuellen Seite (zwischengespeichert je Verbindungsmodell und Seite). */
  #netOverlay(): NetHighlightOverlay | null {
    const seed = this.#netSeed;
    const state = this.#state();
    const pageId = this.#pageId;
    if (seed === null || state === null || pageId === null) return null;
    const model = this.#deps.adapter.connectivity;
    if (model === null) return null;
    const cache = this.#netCache;
    if (cache?.model === model && cache.seed === seed && cache.pageId === pageId) {
      return cache.overlay;
    }
    const net = netOfSeed(model, seed);
    const overlay = net === undefined ? null : netHighlightOnPage(state, net, pageId);
    this.#netCache = { model, seed, pageId, overlay };
    return overlay;
  }

  // --- intern: Kamera ----------------------------------------------------------------------

  /**
   * Während einer Zoom-/Pan-Geste werden Texte vereinfacht (Balken) gezeichnet, damit auch Seiten mit
   * sehr vielen verschiedenen Textgrößen flüssig bleiben. 150 ms nach der letzten Eingabe folgt das
   * volle Bild.
   */
  #beginLod(): void {
    // Messhook der E2E-Tests (volle Darstellung ohne LOD); im Produktivbetrieb nie gesetzt.
    if ((globalThis as { __ECAD_NO_LOD__?: boolean }).__ECAD_NO_LOD__ === true) return;
    if (!this.#lodActive) {
      this.#lodActive = true;
      this.#deps.renderer.setInteracting?.(true);
    }
    if (this.#lodTimer !== null) clearTimeout(this.#lodTimer);
    this.#lodTimer = setTimeout(() => {
      this.#lodTimer = null;
      this.#endLod();
    }, 150);
  }

  #endLod(): void {
    if (this.#lodTimer !== null) {
      clearTimeout(this.#lodTimer);
      this.#lodTimer = null;
    }
    if (!this.#lodActive) return;
    this.#lodActive = false;
    this.#deps.renderer.setInteracting?.(false);
  }

  #zoom(cursor: Vec2, factor: number): void {
    const r = this.#deps.renderer;
    this.#fitMode = false;
    this.#beginLod();
    r.setCamera(zoomAt(r.getCamera(), this.#viewport, cursor, factor));
    this.#touchStatus();
  }

  // --- intern: Fang und Treffer -----------------------------------------------------------

  #queries(): BoundPageQueries | null {
    return this.#deps.adapter.queries;
  }

  #toleranceFor(px: number): number {
    return px / this.#deps.renderer.getCamera().scale;
  }

  #snap(page: Vec2): { point: Point; kind: SnapKind | null } {
    const queries = this.#queries();
    if (queries === null || this.#pageId === null || !this.#snapEnabled) {
      return { point: { x: Math.round(page.x), y: Math.round(page.y) }, kind: null };
    }
    const result = queries.snap(this.#pageId, page, {
      kinds: ['connection', 'endpoint', 'center', 'midpoint', 'quadrant', 'grid'],
      tolerance: this.#toleranceFor(SnapRadiusPx),
      gridSize: this.#gridSize(),
    });
    return { point: result.point, kind: result.kind };
  }

  /** M8: Doppelklick auf eine Ansicht meldet Schrank und Fläche an die Oberfläche. */
  #openCabinetAt(page: Vec2): void {
    const state = this.#state();
    const hit = this.#hitAt(page);
    const object = hit === null ? undefined : state?.pageObjects.get(hit);
    if (object?.kind !== 'cabinetView') return;
    const surface = state?.cabinetSurfaces.get(object.surfaceId);
    if (surface === undefined) return;
    this.#deps.callbacks.onOpenCabinet?.({
      cabinetId: surface.cabinetId,
      surfaceId: surface.id,
      objectId: object.id,
    });
  }

  /**
   * M8 (ADR 0047): In einer Ansicht entsteht kein Handmaß – es zeigte das Blattmaß statt des wirklichen
   * Maßes. Betrifft die beiden Messpunkte, nicht die Lage der Maßlinie.
   */
  #refuseDimension(point: Vec2): boolean {
    const state = this.#state();
    if (state === null || this.#pageId === null || this.#points.length >= 2) return false;
    const { language } = this.#deps.getContext();
    if (!isInCabinetView(state, this.#pageId, point, language)) return false;
    this.#notice = { key: 'cabinet.editor.noDimensionInView' };
    this.#touchStatus();
    return true;
  }

  #hitAt(page: Vec2): EntityId | null {
    const queries = this.#queries();
    if (queries === null || this.#pageId === null) return null;
    return (
      queries.hitTest(this.#pageId, page, this.#toleranceFor(HitTolerancePx))[0]?.objectId ?? null
    );
  }

  #toggle(id: EntityId): void {
    const next = new Set(this.#selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.#setSelected(next);
    this.#pushOverlay();
    this.#touchStatus();
  }

  // --- intern: Zeichenwerkzeuge -----------------------------------------------------------

  async #toolClick(tool: DrawingToolKind, point: Point): Promise<void> {
    const last = this.#points.at(-1);
    if (tool === 'polyline' && last?.x === point.x && last.y === point.y) return;
    const needed = requiredPoints(tool);
    const points = [...this.#points, point];
    if (tool === 'text') {
      this.#promptOpen = true;
      let content: string | null;
      try {
        content = await this.#deps.callbacks.promptText();
      } finally {
        this.#promptOpen = false;
      }
      if (content === null || content.trim().length === 0) return;
      this.#commitObject(tool, [point], content);
      return;
    }
    if (needed !== null && points.length >= needed) {
      const object = this.#build(tool, points);
      if (object === null) return; // z. B. Nullradius: weiter auf gültigen Punkt warten
      this.#commitObject(tool, points);
      return;
    }
    this.#points = points;
    this.#pushOverlay();
    this.#touchStatus();
  }

  #build(tool: DrawingToolKind, points: readonly Point[], content?: string) {
    const state = this.#state();
    return buildObject(tool, this.#pageId ?? '', points, {
      textHeight: state?.settings.defaultTextHeight ?? 350,
      ...(content === undefined ? {} : { content }),
    });
  }

  #commitObject(tool: DrawingToolKind, points: readonly Point[], content?: string): void {
    const object = this.#build(tool, points, content);
    this.#points = [];
    if (object !== null) this.run(createObjects([object]));
    this.#pushOverlay();
    this.#touchStatus();
  }

  #finishPolyline(): void {
    const points = this.#points;
    this.#commitObject('polyline', points);
  }

  // --- intern: Auswahl, Ziehen, Pfeiltasten ------------------------------------------------

  #finishBox(interaction: Extract<Interaction, { type: 'box' }>, px: Vec2): void {
    this.#interaction = { type: 'idle' };
    this.#box = null;
    const queries = this.#queries();
    const moved = Math.hypot(px.x - interaction.startPx.x, px.y - interaction.startPx.y);
    if (moved < DragThresholdPx || queries === null || this.#pageId === null) {
      if (!interaction.shift) this.#setSelected(new Set());
      return;
    }
    const end = this.#deps.renderer.screenToPage(px);
    const start = interaction.startPage;
    const box: Box = {
      minX: Math.min(start.x, end.x),
      minY: Math.min(start.y, end.y),
      maxX: Math.max(start.x, end.x),
      maxY: Math.max(start.y, end.y),
    };
    const mode = end.x >= start.x ? 'inside' : 'intersect';
    const ids = queries.selectInBox(this.#pageId, box, mode);
    const next = interaction.shift ? new Set(this.#selected) : new Set<EntityId>();
    for (const id of ids) next.add(id);
    this.#setSelected(next);
  }

  #beginMove(startPage: Vec2): void {
    if (this.#selected.size === 0) return;
    const tx = this.#deps.adapter.beginTransaction('commands.moveObjects');
    if (!tx.ok) {
      this.#deps.callbacks.onError(tx.error);
      this.#interaction = { type: 'idle' };
      return;
    }
    const before = this.#state();
    if (before === null) return;
    this.#interaction = {
      type: 'move',
      before,
      tx: tx.value,
      ids: [...this.#selected],
      startPage,
      applied: { x: 0, y: 0 },
    };
    // vor dem ersten Schritt, damit schon er nur die betroffenen Kacheln zeichnet
    this.#deps.renderer.setDragging?.(true);
  }

  #continueMove(snappedCursor: Vec2): void {
    const interaction = this.#interaction;
    if (interaction.type !== 'move') return;
    const raw = this.#deps.renderer.screenToPage(this.#cursor ?? snappedCursor);
    let dx = raw.x - interaction.startPage.x;
    let dy = raw.y - interaction.startPage.y;
    if (this.#snapEnabled) {
      const grid = this.#gridSize();
      dx = Math.round(dx / grid) * grid;
      dy = Math.round(dy / grid) * grid;
    } else {
      dx = Math.round(dx);
      dy = Math.round(dy);
    }
    const stepX = dx - interaction.applied.x;
    const stepY = dy - interaction.applied.y;
    if (stepX === 0 && stepY === 0) return;
    const result = interaction.tx.execute(moveObjects(interaction.ids, stepX, stepY));
    if (!result.ok) {
      interaction.tx.rollback();
      this.#interaction = { type: 'idle' };
      this.#deps.callbacks.onError(result.error);
      return;
    }
    interaction.applied = { x: dx, y: dy };
  }

  #finishMove(): void {
    const interaction = this.#interaction;
    if (interaction.type !== 'move' || !interaction.tx.isOpen) {
      this.#interaction = { type: 'idle' };
      return;
    }
    if (interaction.applied.x === 0 && interaction.applied.y === 0) {
      this.#interaction = { type: 'idle' };
      interaction.tx.rollback();
      return;
    }
    // M13: Symbole ohne Leitung werden eingesetzt, wo sie liegen bleiben (nie verbunden); `Strg` verhindert es.
    const plan = this.wiringPlan();
    const state = this.#state();
    const lookup = state === null ? null : this.#lookupFor(state);
    this.#interaction = { type: 'idle' };
    this.#wiringCache = null;
    const wiredNow = plan !== null && plan.insertions.length > 0 && lookup !== null;
    if (wiredNow) {
      const wired = interaction.tx.execute(
        wirePlacedObjects({
          objectIds: this.#freeSymbols(lookup.state, interaction.ids),
          insertIntoWires: true,
          autoConnect: false,
          ignoreIds: movedWith(lookup.state, interaction.ids),
          lookup,
        }),
      );
      if (!wired.ok) this.#deps.callbacks.onError(wired.error);
    }
    const result = interaction.tx.commit();
    if (!result.ok) this.#deps.callbacks.onError(result.error);
    else if (wiredNow) this.#reportNotices(interaction.before, result.value);
  }

  /** Symbole der Auswahl, die an keinem Anschluss eine Leitung haben. */
  #freeSymbols(state: DocumentState, ids: readonly EntityId[]): EntityId[] {
    return ids.filter(
      (id) =>
        state.pageObjects.get(id)?.kind === 'symbol' && state.getAttachedWireIds(id).length === 0,
    );
  }

  // --- intern: M13 Einsetzen und Verbinden ------------------------------------------------

  #noteModifiers(next: { readonly ctrl?: boolean; readonly alt?: boolean }): boolean {
    const ctrl = next.ctrl ?? this.#modifiers.ctrl;
    const alt = next.alt ?? this.#modifiers.alt;
    if (ctrl === this.#modifiers.ctrl && alt === this.#modifiers.alt) return false;
    this.#modifiers = { ctrl, alt };
    return true;
  }

  /** Zweiter Schritt beim Platzieren; beim Einfügen und bei Makros wird nie verbunden. */
  #options(placing: boolean): PlacementWiringOptions {
    return { insertIntoWires: true, autoConnect: placing && this.#autoConnect };
  }

  #lookupFor(state: DocumentState): PlacementWiringLookup | null {
    const queries = this.#queries();
    if (queries === null) return null;
    if (this.#lookup?.state !== state) {
      this.#lookup = createPlacementWiringLookup(state, queries, () => {
        const model = this.#deps.adapter.connectivity;
        if (model === null) throw new Error('kein Dokument geöffnet');
        return model;
      });
    }
    return this.#lookup;
  }

  /**
   * `first` und das Einsetzen bzw. Verbinden als ein Undo-Schritt (`options` null: nur `first`, z. B. mit `Strg`).
   * `created` erhält die von `first` angelegten Objekte der aktuellen Seite.
   */
  #wired(first: Command, options: PlacementWiringOptions | null, created: EntityId[]): Command {
    const pageId = this.#pageId;
    const state = this.#state();
    const lookup = state === null ? null : this.#lookupFor(state);
    const step: CommandStep = (_state, changes) => {
      created.length = 0;
      const parts: EntityId[] = [];
      const all = new Set<EntityId>();
      for (const c of changes.changes) {
        if (c.kind !== 'pageObject' || c.before !== null || c.after === null) continue;
        all.add(c.id);
        if (c.after.pageId === pageId) created.push(c.id);
        const { kind } = c.after;
        if (kind === 'symbol' || kind === 'potentialConnector' || kind === 'continuation') {
          parts.push(c.id);
        }
      }
      if (options === null || parts.length === 0) return null;
      return wirePlacedObjects({
        objectIds: parts,
        ...options,
        ignoreIds: all,
        ...(lookup === null ? {} : { lookup }),
      });
    };
    return sequenceCommands(first.labelKey, first, step);
  }

  /** Was die Vorschau planen soll, je nach Anhängsel bzw. laufendem Ziehen. */
  #wiringJob(state: DocumentState, pageId: EntityId): WiringJob | null {
    const auto = this.#autoConnect;
    const placement = this.#placement;
    if (placement !== null) {
      const { position, rotation, mirrored, request } = placement;
      if (position === null) return null;
      const definition = this.#projectDefinition(request.source, placement.def);
      const probe = request.strip;
      return {
        owner: placement,
        key: `${String(position.x)},${String(position.y)},${String(rotation)},${String(mirrored)},${String(auto)}`,
        options: this.#options(true),
        parts: () => [
          {
            kind: 'symbol',
            ref: 'ghost',
            definition,
            placement: { position, rotation, mirrored },
          },
        ],
        ...(probe === undefined
          ? {}
          : {
              probe: (lookup: PlacementWiringLookup) =>
                stripProbeCommand(
                  state,
                  {
                    pageId,
                    source: request.source,
                    position,
                    rotation,
                    mirrored,
                    strip: probe,
                  },
                  this.#options(true),
                  lookup,
                ),
            }),
      };
    }
    const connector = this.#connector;
    if (connector !== null) {
      const { position } = connector;
      if (position === null) return null;
      return {
        owner: connector.placement,
        key: `${String(position.x)},${String(position.y)},${String(auto)}`,
        options: this.#options(true),
        parts: () => [connectorPart(connector.placement, 'ghost', position)],
      };
    }
    if (this.#paste !== null) {
      const paste = this.#paste;
      const projectId = this.#deps.getContext().projectInfo?.projectId;
      if (paste.position === null || projectId === undefined) return null;
      return this.#insertJob(state, paste, paste.position, (position) =>
        pasteObjects(paste.payload, {
          targetPageId: pageId,
          position,
          designation: 'renumber',
          projectId,
          builtinLibraries,
        }),
      );
    }
    if (this.#macro !== null) {
      const macro = this.#macro;
      if (macro.position === null) return null;
      return this.#insertJob(state, macro, macro.position, (position) =>
        this.#macroCommand(macro.placement, pageId, position),
      );
    }
    const interaction = this.#interaction;
    if (interaction.type !== 'move') return null;
    const symbols = this.#freeSymbols(state, interaction.ids);
    if (symbols.length === 0) return null;
    const ignoreIds = movedWith(state, interaction.ids);
    const options = this.#options(false);
    const strip = symbols.some((id) => {
      const o = state.pageObjects.get(id);
      return o?.kind === 'symbol' && o.stripAssignments !== undefined;
    });
    return {
      owner: interaction,
      key: `${String(interaction.applied.x)},${String(interaction.applied.y)}`,
      options,
      ignoreIds,
      parts: () =>
        symbols.flatMap((id): PlacementPart[] => {
          const o = state.pageObjects.get(id);
          if (o?.kind !== 'symbol') return [];
          const definition = state.projectSymbols.get(o.symbolId)?.definition;
          if (definition === undefined) return [];
          const at = { position: o.position, rotation: o.rotation, mirrored: o.mirrored };
          return [{ kind: 'symbol', ref: o.id, definition, placement: at }];
        }),
      ...(strip
        ? {
            probe: (lookup: PlacementWiringLookup) =>
              wirePlacedObjects({ objectIds: symbols, ...options, ignoreIds, lookup }),
          }
        : {}),
    };
  }

  /** Einfügen und Makro: Teile einmal per Probelauf bestimmen, je Lage nur verschieben. */
  #insertJob(
    state: DocumentState,
    owner: object,
    position: Vec2,
    build: (position: Vec2) => Command,
  ): WiringJob | null {
    let known = this.#ghostParts.get(owner);
    if (known === undefined) {
      const probed = build(position).prepare({ state, generateId: () => crypto.randomUUID() });
      const parts = probed.ok ? createdSymbolParts(state, probed.value, position) : [];
      const strip =
        probed.ok &&
        probed.value.changes.some(
          (c) =>
            c.kind === 'pageObject' &&
            c.after?.kind === 'symbol' &&
            c.after.stripAssignments !== undefined,
        );
      known = { parts, strip };
      this.#ghostParts.set(owner, known);
    }
    const { parts, strip } = known;
    if (parts.length === 0) return null;
    const options = this.#options(false);
    return {
      owner,
      key: `${String(position.x)},${String(position.y)}`,
      options,
      parts: () => moveParts(parts, position),
      ...(strip ? { probe: () => this.#wired(build(position), options, []) } : {}),
    };
  }

  /** Das Projekt setzt seine eigene Fassung eines Bibliothekssymbols (ADR 0014). */
  #projectDefinition(source: SymbolSource, fallback: SymbolDefinition): SymbolDefinition {
    if (source.type !== 'library') return fallback;
    const own = this.#state()?.findProjectSymbol(source.libraryId, source.definition.key);
    return own?.definition ?? fallback;
  }

  #reportNotices(before: DocumentState, changeSet: unknown): void {
    const changes = changeSet as ChangeSet;
    // Hinweise entstehen nur an vorhandenen Leitungen; sonst den Zustand nicht noch einmal aufbauen.
    const touched = changes.changes.some(
      (c) => c.kind === 'pageObject' && c.before?.kind === 'wire',
    );
    if (!touched) return;
    const notices = findWiringNotices(before, changes);
    if (notices.length > 0) this.#deps.callbacks.onWiringNotices?.(notices);
  }

  /** Billige Vorprüfung: nur Symbole ausgewählt, mindestens eines mit Leitungen an zwei Stellen. */
  #closeCandidate(state: DocumentState): boolean {
    let wired = false;
    for (const id of this.#selected) {
      if (state.pageObjects.get(id)?.kind !== 'symbol') return false;
      wired ||= state.getAttachedWireIds(id).length >= 2;
    }
    return wired;
  }

  #nudge(key: string, shift: boolean): boolean {
    if (this.#selected.size === 0 || this.#interaction.type !== 'idle') return false;
    const ref = this.#soleText();
    const text = this.selectedTextGeometry();
    if (ref !== null && text !== null) {
      this.#textDeleteIgnored = false;
      const offset = nudgedOffset(text.offset, key, shift);
      this.run(moveText(ref, offset, `text:${ref.objectId}:${ref.kind}:${ref.key}`));
      return true;
    }
    const step = (this.#snapEnabled ? this.#gridSize() : 100) * (shift ? 5 : 1);
    const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
    const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
    this.run(moveObjects([...this.#selected], dx, dy, 'arrow-move'));
    return true;
  }

  // --- intern: M2 Auswahl, Platzieren, Einfügen -------------------------------------------

  #setSelected(next: Set<EntityId>): void {
    const a = this.#selected;
    let same = a.size === next.size;
    if (same) for (const id of next) if (!a.has(id)) same = false;
    this.#selected = next;
    if (!same) this.#selectionRev += 1;
    const text = this.#textSelection;
    if (text !== null && !same) {
      this.#textSelection = null;
      this.#textDeleteIgnored = false;
    }
  }

  #selectionPivot(): Vec2 | null {
    const state = this.#state();
    const queries = this.#queries();
    if (state === null || queries === null) return null;
    const boxes: Box[] = [];
    for (const id of this.#selected) {
      const object = state.pageObjects.get(id);
      if (object !== undefined) boxes.push(queries.getBounds(object));
    }
    const union = unionBoxes(boxes);
    return union === null ? null : gridPivot(union, this.#gridSize());
  }

  #definitionOf(source: SymbolSource): SymbolDefinition | null {
    if (source.type === 'library') return source.definition;
    return this.#state()?.projectSymbols.get(source.projectSymbolId)?.definition ?? null;
  }

  #buildPreview(
    def: SymbolDefinition,
    rotation: SymbolRotation,
    mirrored: boolean,
    request: PlacementRequest,
  ) {
    const state = this.#state();
    const { device } = request;
    return buildSymbolPreview(withConnectionNames(def, request.previewNames), {
      rotation,
      mirrored,
      color: state?.layers.get(BuiltinIds.layers.symbols)?.color,
      textValues:
        device !== 'auto' && device.type === 'existing'
          ? devicePreviewTexts(state, device.deviceId, this.#pageId, def)
          : undefined,
    });
  }

  #refreshPreview(placement: ActivePlacement): void {
    placement.preview = this.#buildPreview(
      placement.def,
      placement.rotation,
      placement.mirrored,
      placement.request,
    );
  }

  /** Kennzeichen am Zeiger nachführen, wenn sich Betriebsmittel ändern (etwa durch die Rückfrage zum Kennzeichen). */
  #refreshGhostDevice(): void {
    const placement = this.#placement;
    const device = placement?.request.device;
    if (placement === null || device === undefined || device === 'auto') return;
    if (device.type !== 'existing') return;
    if (this.#state()?.devices.has(device.deviceId) === false) {
      // Mit einem anderen Betriebsmittel zusammengelegt: Die Folge gehört jetzt dorthin.
      const fresh = placement.request.sequence?.current?.();
      if (fresh !== null && fresh !== undefined) placement.request = fresh;
    }
    this.#refreshPreview(placement);
  }

  /** Nächste Funktion am Zeiger neu bestimmen, wenn Artikel, Zuordnung oder Variante wechseln (Tausch, Entfernen). */
  #refreshSequence(): void {
    const placement = this.#placement;
    const fresh = placement?.request.sequence?.current?.();
    if (placement === null || fresh === undefined) return;
    if (fresh === null) this.cancel();
    else this.#hangNext(fresh, placement);
  }

  #rotateImageGhost(): void {
    if (this.#image === null) return;
    const quarterTurns = ((this.#image.quarterTurns + 1) % 4) as ImagePlacement['quarterTurns'];
    this.#image = { ...this.#image, quarterTurns };
    this.#pushOverlay();
    this.#touchStatus();
  }

  #rotateGhost(): void {
    const placement = this.#placement;
    if (placement === null) return;
    placement.rotation = ((placement.rotation + 90_000) % 360_000) as SymbolRotation;
    this.#refreshPreview(placement);
    if (this.#cursor !== null) {
      this.#updatePlacementGhost(this.#deps.renderer.screenToPage(this.#cursor));
    }
    this.#pushOverlay();
    this.#touchStatus();
  }

  #mirrorGhost(): void {
    const placement = this.#placement;
    if (placement === null) return;
    placement.mirrored = !placement.mirrored;
    this.#refreshPreview(placement);
    if (this.#cursor !== null) {
      this.#updatePlacementGhost(this.#deps.renderer.screenToPage(this.#cursor));
    }
    this.#pushOverlay();
    this.#touchStatus();
  }

  #rotateDuringMove(): void {
    const interaction = this.#interaction;
    if (interaction.type !== 'move') return;
    const pivot = this.#selectionPivot();
    if (pivot === null) return;
    const rotate = transformObjects({
      objectIds: interaction.ids,
      pivot,
      operation: { type: 'rotate', quarterTurns: 1 },
    });
    // M8: Ansichten lassen sich nicht drehen – melden, das Verschieben läuft weiter.
    const state = this.#state();
    if (
      state !== null &&
      interaction.ids.some((id) => state.pageObjects.get(id)?.kind === 'cabinetView')
    ) {
      const refused = rotate.prepare({ state, generateId: () => '' });
      if (!refused.ok) {
        this.#deps.callbacks.onError(refused.error);
        return;
      }
    }
    const result = interaction.tx.execute(rotate);
    if (!result.ok) {
      interaction.tx.rollback();
      this.#interaction = { type: 'idle' };
      this.#deps.callbacks.onError(result.error);
    }
  }

  /** Rasterpunkt nahe `page`; ohne Fang nur gerundet. */
  #gridPoint(page: Vec2): Vec2 {
    if (!this.#snapEnabled) return { x: Math.round(page.x), y: Math.round(page.y) };
    const grid = this.#gridSize();
    return { x: Math.round(page.x / grid) * grid, y: Math.round(page.y / grid) * grid };
  }

  /** Lage der Platzieren-Vorschau: Raster, dann Fang der eigenen Anschlüsse an vorhandene Anschlüsse. */
  #updatePlacementGhost(page: Vec2): void {
    const placement = this.#placement;
    if (placement === null) return;
    let position = this.#gridPoint(page);
    this.#snapMarker = null;
    const queries = this.#queries();
    if (queries !== null && this.#pageId !== null && this.#snapEnabled) {
      let best: { d: number; position: Vec2; marker: Vec2 } | null = null;
      const tolerance = this.#toleranceFor(SnapRadiusPx);
      for (const c of placement.preview.connections) {
        const probe = { x: position.x + c.x, y: position.y + c.y };
        const hit = queries.snap(this.#pageId, probe, {
          kinds: ['connection'],
          tolerance,
          gridSize: this.#gridSize(),
        });
        if (hit.kind !== 'connection') continue;
        const d = Math.hypot(hit.point.x - probe.x, hit.point.y - probe.y);
        if (best === null || d < best.d) {
          best = {
            d,
            position: { x: hit.point.x - c.x, y: hit.point.y - c.y },
            marker: hit.point,
          };
        }
      }
      if (best !== null) {
        position = best.position;
        this.#snapMarker = { point: best.marker, kind: 'connection' };
      }
    }
    placement.position = position;
    this.#cursorPage = position;
  }

  #updatePasteGhost(page: Vec2): void {
    const paste = this.#paste;
    if (paste === null) return;
    const snapped = this.#snap(page);
    paste.position = snapped.point;
    this.#cursorPage = snapped.point;
    this.#snapMarker = snapped.kind === null ? null : { point: snapped.point, kind: snapped.kind };
  }

  /** Setzt die Symbolinstanz an die Lage der Vorschau (mehrfach, bis Esc; bei einer Folge je Klick die nächste). */
  #placeAtGhost(): void {
    const placement = this.#placement;
    const pageId = this.#pageId;
    if (placement === null || pageId === null || placement.position === null) return;
    const fresh = placement.request.sequence?.current?.();
    if (fresh === null) {
      this.cancel();
      return;
    }
    if (fresh !== undefined) {
      const key = (r: PlacementRequest): string => (r.preferredFunctions ?? []).join('|');
      if (key(fresh) !== key(placement.request)) {
        // Inzwischen anders vergeben: erst zeigen, was jetzt an der Reihe ist.
        this.#hangNext(fresh, placement);
        return;
      }
      placement.request = fresh;
    }
    const request = placement.request;
    if (request.plc !== undefined) {
      this.#placePlcAtGhost(placement, request.plc, pageId, placement.position);
      return;
    }
    if (request.strip !== undefined) {
      this.#placeStripAtGhost(placement, request.strip, pageId, placement.position);
      return;
    }
    const device: DeviceAssignment =
      request.device === 'auto'
        ? FunctionDefinitions[placement.def.functionKind].requiresDevice
          ? { type: 'new' }
          : { type: 'none' }
        : request.device;
    const before = this.#state();
    if (before === null) return;
    const placed = (changeSet: unknown): void => {
      this.#reportPlaced(changeSet as { readonly changes: readonly EntityChange[] });
      this.#reportNotices(before, changeSet);
      if (request.sequence !== undefined) {
        this.#advance(placement, request.sequence, changeSet as ChangeSet);
      }
    };
    const input = {
      pageId,
      source: request.source,
      placement: {
        position: placement.position,
        rotation: placement.rotation,
        mirrored: placement.mirrored,
      },
      device,
      ...(request.preferredFunctions === undefined
        ? {}
        : { preferredFunctions: request.preferredFunctions }),
    };
    const place =
      request.article === undefined ? placeSymbol(input) : articleCommand(input, request.article);
    const result = this.run(
      this.#modifiers.ctrl ? place : this.#wired(place, this.#options(true), []),
    );
    if (result.ok) placed(result.value);
    // An der Freigabesperre gescheitert: nach dem Nachholen dasselbe Folgefenster.
    else this.#deps.adapter.afterUnblock(placed);
  }

  /** Zweiter Schritt innerhalb der Transaktion von Klemmen- und SPS-Symbolen. */
  #wireInTransaction(): ((objectId: EntityId) => Command | null) | undefined {
    if (this.#modifiers.ctrl) return undefined;
    const options = this.#options(true);
    return (objectId) => {
      const state = this.#state();
      const lookup = state === null ? null : this.#lookupFor(state);
      return wirePlacedObjects({
        objectIds: [objectId],
        ...options,
        ...(lookup === null ? {} : { lookup }),
      });
    };
  }

  /** Meldet das neu gesetzte Symbol (Rückfrage zum Kennzeichen). */
  #reportPlaced(changeSet: { readonly changes: readonly EntityChange[] }): void {
    const created = createdSymbol(changeSet);
    if (created === null) return;
    const deviceId = created.deviceId;
    const createdDevice = deviceId === null ? undefined : this.#state()?.devices.get(deviceId);
    this.#deps.callbacks.onSymbolPlaced?.({
      objectId: created.id,
      deviceId,
      needsDesignation: createdDevice?.productCode === '',
    });
  }

  /** M7: SPS-Symbol an die Baugruppe setzen; danach gelten weitere Klicks den nächsten freien Kanälen. */
  #placePlcAtGhost(
    placement: ActivePlacement,
    plc: PlcPlacement,
    pageId: EntityId,
    position: Vec2,
  ): void {
    const before = this.#state();
    const result = placePlcRepresentation(this.#deps.adapter, {
      wire: this.#wireInTransaction(),
      pageId,
      source: placement.request.source,
      position,
      rotation: placement.rotation,
      mirrored: placement.mirrored,
      plc,
    });
    if (!result.ok) {
      this.#deps.callbacks.onError(result.error);
      return;
    }
    if (before !== null) this.#reportNotices(before, result.value.changes);
    placement.request = {
      ...placement.request,
      plc: { moduleId: plc.moduleId, channels: 'nextFree' },
    };
    this.#deps.callbacks.onSymbolPlaced?.({
      objectId: result.value.objectId,
      deviceId: result.value.deviceId,
      needsDesignation: false,
    });
  }

  /** M5: Klemmen-/Steckersymbol mit Leistenzuordnung absetzen; neue Leiste → weitere Klicks dorthin. */
  #placeStripAtGhost(
    placement: ActivePlacement,
    strip: StripPlacement,
    pageId: EntityId,
    position: Vec2,
  ): void {
    const before = this.#state();
    const result = placeStripRepresentation(this.#deps.adapter, {
      wire: this.#wireInTransaction(),
      pageId,
      source: placement.request.source,
      position,
      rotation: placement.rotation,
      mirrored: placement.mirrored,
      strip,
    });
    if (!result.ok) {
      this.#deps.callbacks.onError(result.error);
      return;
    }
    if (before !== null) this.#reportNotices(before, result.value.changes);
    if (strip.target.type === 'new') {
      placement.request = {
        ...placement.request,
        strip: { ...strip, target: { type: 'existing', stripId: result.value.stripId } },
      };
    }
    this.#deps.callbacks.onSymbolPlaced?.({
      objectId: result.value.objectId,
      deviceId: result.value.deviceId,
      needsDesignation: false,
    });
  }

  async #pasteAtGhost(): Promise<void> {
    const paste = this.#paste;
    const pageId = this.#pageId;
    const state = this.#state();
    const projectId = this.#deps.getContext().projectInfo?.projectId;
    if (paste === null || pageId === null || state === null || projectId === undefined) return;
    if (paste.position === null) return;
    const position = paste.position;
    // Stand beim Klick; die Rückfrage darf danach losgelassen werden.
    const plain = this.#modifiers.ctrl;
    let mode: PasteDesignationMode = 'renumber';
    if (paste.payload.devices.length > 0) {
      const fallback: PasteDesignationMode = state.settings.designation.renumberOnPaste
        ? 'renumber'
        : 'keep';
      const callbacks = this.#deps.callbacks;
      if (callbacks.choosePasteMode !== undefined) {
        this.#promptOpen = true;
        let chosen: PasteDesignationMode | null;
        try {
          chosen = await callbacks.choosePasteMode(fallback);
        } finally {
          this.#promptOpen = false;
        }
        if (chosen === null) return;
        mode = chosen;
      } else {
        mode = fallback;
      }
    }
    if (this.#paste !== paste) return;
    // M15: Bilder zuerst ablegen, sonst lehnt das Dokument den Verweis ab.
    const adopt = this.#deps.clipboard?.imageAdopter() ?? null;
    if (adopt !== null) {
      this.#promptOpen = true;
      const adopted = await adopt().finally(() => {
        this.#promptOpen = false;
      });
      if (!adopted.ok) {
        this.#deps.callbacks.onError(adopted.error);
        return;
      }
      if (this.#paste !== paste) return;
    }
    // Der Zustand kann sich während der Rückfrage geändert haben: unmittelbar vor dem Befehl festhalten.
    const before = this.#state();
    const created: EntityId[] = [];
    const result = this.run(
      this.#wired(
        pasteObjects(paste.payload, {
          targetPageId: pageId,
          position,
          designation: mode,
          projectId,
          builtinLibraries,
        }),
        plain ? null : this.#options(false),
        created,
      ),
    );
    if (!result.ok) return;
    this.#paste = null;
    if (before !== null) {
      const count = findClipboardDroppedViews(before, paste.payload, projectId).length;
      if (count > 0) this.#notice = { key: 'cabinet.editor.viewsDropped', count };
      this.#deps.callbacks.onPasted?.(before, paste.payload);
      this.#reportNotices(before, result.value);
    }
    this.#selectIds(created);
  }

  #selectIds(ids: readonly EntityId[]): void {
    this.#setSelected(new Set(ids));
    this.#pushOverlay();
    this.#touchStatus();
  }

  /** Wählt die neu angelegten Objekte der aktuellen Seite aus (nach Einfügen/Duplizieren). */
  #selectCreated(value: unknown): void {
    const changes = (value as { changes?: readonly EntityChange[] }).changes ?? [];
    const ids = new Set<EntityId>();
    for (const c of changes) {
      if (c.kind === 'pageObject' && c.before === null && c.after?.pageId === this.#pageId) {
        ids.add(c.id);
      }
    }
    this.#setSelected(ids);
    this.#pushOverlay();
    this.#touchStatus();
  }

  // --- intern: M3 Leitungswerkzeug, Verbinder, Bearbeiten ---------------------------------

  /** Fang für Leitungsenden (Anschluss > Knoten/Verbinder > Leitung > Raster). */
  #wireHit(page: Vec2, excludeIds?: ReadonlySet<EntityId>): WireTargetHit {
    const state = this.#state();
    const queries = this.#queries();
    const rounded = { x: Math.round(page.x), y: Math.round(page.y) };
    if (state === null || queries === null || this.#pageId === null) {
      return {
        target: { type: 'free', point: rounded },
        point: rounded,
        direction: null,
        kind: null,
      };
    }
    return resolveWireTarget(state, queries, this.#pageId, page, {
      tolerance: this.#toleranceFor(SnapRadiusPx),
      gridSize: this.#gridSize(),
      snapEnabled: this.#snapEnabled,
      excludeIds,
    });
  }

  #wirePointerDown(page: Vec2, shift: boolean): void {
    const state = this.#state();
    const pageId = this.#pageId;
    if (state === null || pageId === null) return;
    const hit = this.#wireHit(page);
    if (this.#wire === null && (shift || this.#sweep !== null)) {
      // Mehrfachleitung: erst Startanker überstreichen, dann ebenso viele Zielanker.
      if (this.#sweep === null) {
        this.#sweep = { collecting: 'starts', starts: addSweepHit([], hit), targets: [] };
      } else {
        this.#sweep.collecting = 'targets';
        this.#sweep.targets = addSweepHit([], hit);
      }
      this.#interaction = { type: 'sweep' };
      this.#pushOverlay();
      this.#touchStatus();
      return;
    }
    if (this.#wire === null) {
      this.#wire = updatePreview(state, startWire(pageId, hit), hit);
    } else if (isAnchorHit(hit)) {
      this.#finishWire(hit, false);
    } else {
      this.#wire = addWaypoint(state, this.#wire, hit.point);
    }
    this.#pushOverlay();
    this.#touchStatus();
  }

  /** Beendet die laufende Leitung an `hit`; `forceFree` = freies Ende am Cursor (Rechtsklick). */
  #finishWire(hit: WireTargetHit, forceFree: boolean): void {
    const state = this.#state();
    const drawing = this.#wire;
    if (state === null || drawing === null) return;
    const to: WireTargetHit = forceFree
      ? {
          target: { type: 'free', point: hit.point },
          point: hit.point,
          direction: null,
          kind: null,
        }
      : hit;
    const input = finishInput(state, drawing, to);
    if (input === null) return;
    const result = this.#drawLines(drawWire(input));
    if (result.ok) this.#wire = null;
    this.#pushOverlay();
    this.#touchStatus();
  }

  #finishSweep(): void {
    const sweep = this.#sweep;
    const pageId = this.#pageId;
    if (sweep === null || pageId === null) return;
    if (sweep.collecting === 'starts') {
      if (sweep.starts.length === 0) this.#sweep = null;
      this.#pushOverlay();
      this.#touchStatus();
      return;
    }
    const inputs = pairInputs(pageId, sweep.starts, sweep.targets);
    this.#sweep = null;
    if (inputs === null) {
      this.#deps.callbacks.onError(
        ecadError('VALIDATION_FAILED', {
          reason: 'wireCountMismatch',
          starts: sweep.starts.length,
          targets: sweep.targets.length,
        }),
      );
    } else {
      this.#drawLines(drawWires(inputs));
    }
    this.#pushOverlay();
    this.#touchStatus();
  }

  #wirePointerMove(page: Vec2): void {
    const interaction = this.#interaction;
    const state = this.#state();
    if (interaction.type === 'segment') {
      const step = this.#snapEnabled ? this.#gridSize() : 1;
      interaction.offset = segmentOffset(
        interaction.points,
        interaction.index,
        interaction.startPage,
        page,
        step,
      );
      this.#snapMarker = null;
      return;
    }
    if (interaction.type === 'grip') {
      if (interaction.grip.type === 'vertex') {
        const point = this.#gridPoint(page);
        this.#cursorPage = point;
        interaction.preview = moveVertex(interaction.points, interaction.grip.index, point);
        this.#snapMarker = null;
        return;
      }
      const hit = this.#wireHit(page, new Set([interaction.wireId]));
      interaction.target = hit;
      this.#cursorPage = hit.point;
      this.#snapMarker = hit.kind === null ? null : { point: hit.point, kind: hit.kind };
      interaction.preview =
        interaction.grip.end === 'to'
          ? [...interaction.points.slice(0, -1), hit.point]
          : [hit.point, ...interaction.points.slice(1)];
      return;
    }
    const hit = this.#wireHit(page);
    this.#cursorPage = hit.point;
    this.#snapMarker = hit.kind === null ? null : { point: hit.point, kind: hit.kind };
    if (interaction.type === 'sweep' && this.#sweep !== null) {
      if (this.#sweep.collecting === 'starts') {
        this.#sweep.starts = addSweepHit(this.#sweep.starts, hit);
      } else {
        this.#sweep.targets = addSweepHit(this.#sweep.targets, hit);
      }
      return;
    }
    const drawing = this.#wire;
    if (drawing === null || state === null) return;
    const last = drawing.hover;
    if (last !== null && sameTarget(last.target, hit.target) && last.point.x === hit.point.x) {
      if (last.point.y === hit.point.y) return;
    }
    // Budget je Mausbewegung (RoutingPerformanceBudget): bei Überschreitung letzte Route behalten.
    const now = performance.now();
    if (this.#routeSlow && now - this.#lastRouteAt < SlowRouteRetryMs) {
      this.#wire = stretchPreview(drawing, hit);
      return;
    }
    this.#wire = updatePreview(state, drawing, hit);
    const took = performance.now() - now;
    this.#routeSlow = took > RoutingPerformanceBudget.interactiveMs;
    this.#lastRouteAt = now;
  }

  #placeConnector(page: Vec2): void {
    const connector = this.#connector;
    const pageId = this.#pageId;
    if (connector === null || pageId === null) return;
    const position = this.#snap(page).point;
    const before = this.#state();
    if (before === null) return;
    // Die Lage des Klicks gilt auch für die Vorschau danach.
    connector.position = position;
    const place = placeConnectorCommand(connector.placement, pageId, position);
    const placed = (value: unknown): void => {
      const state = this.#state();
      if (state !== null) connector.placement = settlePlacement(state, connector.placement);
      this.#reportNotices(before, value);
    };
    const result = this.run(
      this.#modifiers.ctrl ? place : this.#wired(place, this.#options(true), []),
    );
    if (!result.ok) {
      this.#deps.adapter.afterUnblock(placed);
      return;
    }
    placed(result.value);
    this.#pushOverlay();
    this.#touchStatus();
  }

  /** Genau eine ausgewählte Leitung auf der aktuellen Seite (nicht gesperrt) mit ihrem Linienzug. */
  #selectedWire(): { id: EntityId; points: readonly Point[] } | null {
    if (this.#selected.size !== 1 || this.#tool !== 'select') return null;
    const state = this.#state();
    const [id] = [...this.#selected];
    if (state === null || id === undefined) return null;
    const object = state.pageObjects.get(id);
    if (object?.kind !== 'wire' || object.pageId !== this.#pageId) return null;
    if (state.layers.get(object.layerId)?.locked === true) return null;
    return { id, points: wirePoints(state, object) };
  }

  /** Griff oder Segment der ausgewählten Leitung unter dem Punkt → Bearbeitung beginnen. */
  #wireEditAt(page: Vec2, part: 'grip' | 'segment'): Interaction | null {
    const wire = this.#selectedWire();
    if (wire === null) return null;
    if (part === 'grip') {
      const grip = hitGrip(wire.points, page, this.#toleranceFor(GripSizePx));
      return grip === null
        ? null
        : {
            type: 'grip',
            wireId: wire.id,
            grip,
            points: wire.points,
            preview: wire.points,
            target: null,
          };
    }
    const index = hitSegment(wire.points, page, this.#toleranceFor(HitTolerancePx));
    if (index === null) return null;
    return {
      type: 'segment',
      wireId: wire.id,
      index,
      points: wire.points,
      startPage: page,
      offset: 0,
    };
  }

  #finishWireEdit(interaction: Extract<Interaction, { type: 'grip' | 'segment' }>): void {
    if (interaction.type === 'segment') {
      if (interaction.offset !== 0) {
        this.run(moveWireSegment(interaction.wireId, interaction.index, interaction.offset));
      }
      return;
    }
    const grip = interaction.grip;
    if (grip.type === 'vertex') {
      const moved = interaction.preview.some((p, i) => {
        const before = interaction.points[i];
        return p.x !== before?.x || p.y !== before.y;
      });
      if (moved) this.run(setWireVertices(interaction.wireId, interaction.preview.slice(1, -1)));
      return;
    }
    const target = interaction.target;
    if (target === null) return;
    const before = interaction.points[grip.end === 'from' ? 0 : interaction.points.length - 1];
    if (target.point.x === before?.x && target.point.y === before.y && !isAnchorHit(target)) return;
    this.run(reconnectWireEnd(interaction.wireId, grip.end, target.target));
  }

  // --- intern: Status ----------------------------------------------------------------------

  #computeStatus(): EditorStatus {
    const state = this.#deps.adapter.state;
    const camera = this.#deps.renderer.getCamera();
    return {
      pageId: this.#pageId,
      tabs: this.#tabs,
      tool: this.#tool,
      cursor: this.#cursorPage,
      zoomPercent: Math.round((camera.scale / ScaleAt100Percent) * 100),
      objectCount:
        state === null || this.#pageId === null ? 0 : state.getPageObjectIds(this.#pageId).length,
      selectionCount: this.#selected.size,
      gridVisible: this.#gridVisible,
      snapEnabled: this.#snapEnabled,
      toolPoints: this.#wire === null ? this.#points.length : this.#wire.path.length,
      placing: this.#placement !== null,
      placingFunction: this.#functionStatus(),
      placingMacro: this.#macro?.placement.macro.name ?? null,
      linePreset: this.#linePreset(),
      pasting: this.#paste !== null,
      selectionRevision: this.#selectionRev,
      announcement: this.#announce?.revision === this.#selectionRev ? this.#announce : null,
      wireColors: this.#wireColors,
      ...this.#netStatus(),
      wireDrawing: this.#wire !== null,
      snapKind: this.#snapMarker?.kind ?? null,
      openEnds:
        state === null || this.#pageId === null ? 0 : openEndPoints(state, this.#pageId).length,
      ruleMarker:
        this.#ruleMarker !== null && this.#ruleMarker.pageId === this.#pageId
          ? this.#ruleMarker.severity
          : null,
      crossReferenceHint: this.#crossReferenceHover?.target.text ?? null,
      canNavigateBack: this.#history.canGoBack,
      canNavigateForward: this.#history.canGoForward,
      cableLine: this.#cableLineStatus(),
      placingCabinetView: this.#cabinetView !== null,
      notice: this.#notice,
      canCloseWires: this.canCloseWires(),
      textHint:
        this.#soleText() === null
          ? null
          : this.#textDeleteIgnored
            ? 'textMove.deleteIgnored'
            : 'textMove.selected',
      canResetText: this.canResetText(),
      canResetAllTexts: this.canResetAllTexts(),
    };
  }

  #functionStatus(): EditorStatus['placingFunction'] {
    const sequence = this.#placement?.request.sequence;
    return sequence === undefined || sequence.label === null
      ? null
      : { label: sequence.label, count: sequence.count };
  }

  #cableLineStatus(): EditorStatus['cableLine'] {
    const preview = this.#cableLine?.preview ?? null;
    return preview === null
      ? null
      : { crossed: preview.crossed.length, assignable: preview.assigned.size };
  }

  #netStatus(): { netName: string | null; netPotentials: readonly string[] } {
    const seed = this.#netSeed;
    const state = this.#state();
    const model = seed === null ? null : this.#deps.adapter.connectivity;
    const net = seed === null || model === null ? undefined : netOfSeed(model, seed);
    if (net === undefined || state === null) return { netName: null, netPotentials: [] };
    return { netName: net.name, netPotentials: netPotentialNames(state, net) };
  }

  /** Status gebündelt je Animationsframe veröffentlichen (Mausbewegung belastet React nicht). */
  #touchStatus(): void {
    if (this.#statusScheduled) return;
    this.#statusScheduled = true;
    const request = this.#deps.requestFrame ?? ((cb) => requestAnimationFrame(cb));
    request(() => {
      this.#statusScheduled = false;
      const next = this.#computeStatus();
      const prev = this.#status;
      const same =
        prev.pageId === next.pageId &&
        prev.tabs === next.tabs &&
        prev.tool === next.tool &&
        prev.placingMacro === next.placingMacro &&
        prev.linePreset === next.linePreset &&
        prev.cursor?.x === next.cursor?.x &&
        prev.cursor?.y === next.cursor?.y &&
        prev.zoomPercent === next.zoomPercent &&
        prev.objectCount === next.objectCount &&
        prev.selectionCount === next.selectionCount &&
        prev.gridVisible === next.gridVisible &&
        prev.snapEnabled === next.snapEnabled &&
        prev.toolPoints === next.toolPoints &&
        prev.placing === next.placing &&
        prev.placingFunction?.label === next.placingFunction?.label &&
        prev.placingFunction?.count === next.placingFunction?.count &&
        prev.pasting === next.pasting &&
        prev.selectionRevision === next.selectionRevision &&
        prev.announcement === next.announcement &&
        prev.wireColors === next.wireColors &&
        prev.netName === next.netName &&
        prev.netPotentials.join('|') === next.netPotentials.join('|') &&
        prev.wireDrawing === next.wireDrawing &&
        prev.snapKind === next.snapKind &&
        prev.openEnds === next.openEnds &&
        prev.ruleMarker === next.ruleMarker &&
        prev.crossReferenceHint === next.crossReferenceHint &&
        prev.canNavigateBack === next.canNavigateBack &&
        prev.canNavigateForward === next.canNavigateForward &&
        prev.cableLine?.crossed === next.cableLine?.crossed &&
        prev.cableLine?.assignable === next.cableLine?.assignable &&
        prev.placingCabinetView === next.placingCabinetView &&
        prev.notice?.key === next.notice?.key &&
        prev.notice?.count === next.notice?.count &&
        prev.canCloseWires === next.canCloseWires &&
        prev.textHint === next.textHint &&
        prev.canResetText === next.canResetText &&
        prev.canResetAllTexts === next.canResetAllTexts;
      if (same) return;
      this.#status = next;
      for (const listener of [...this.#statusListeners]) listener();
    });
  }
}
