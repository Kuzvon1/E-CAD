import type { PageDiscipline } from './disciplines';
import type { Article, ArticleAssignment } from './articles';
import type { Cable, CableCore, CableType } from './cables';
import type { StripEntry, TerminalBridge, TerminalStrip, TerminalType } from './terminals';
import type { Command } from './commands';
import type { Device, DeviceRole, SymbolInstanceObject } from './device';
import type { EntityId, PageObject, TextHAlign, TextVAlign } from './document';
import type { Box, Point, Vec2 } from './geometry';
import type { EmbeddedImage } from './images';
import type {
  ConnectionDirection,
  ProjectSymbol,
  SymbolDefinition,
  SymbolGraphic,
  SymbolPlacement,
  SymbolLibraryFile,
} from './symbol';
import type { PotentialDefinition } from './wiring';

/**
 * Bearbeitungsoperationen M2: Symbol platzieren, Betriebsmittel, Drehen/Spiegeln, Zwischenablage
 * (docs/adr/0017-bearbeitung-zwischenablage-symbol-editor.md).
 *
 * Alle Änderungen sind Commands (commands.ts) und damit undo-fähig und persistiert. Die
 * Fabrikfunktionen implementiert core (`packages/core/src/commands/`); die Signaturen hier sind
 * verbindlich für UI (apps/desktop) und Tests. Erwartbare Fehler → `INVALID_DOCUMENT_CHANGE` mit
 * `params.reason` (i18n `commandErrors.<reason>`).
 */

// ---------------------------------------------------------------------------
// Symbol platzieren und Betriebsmittel
// ---------------------------------------------------------------------------

/** Woher das Symbol kommt. Aus der Bibliothek: core legt bei Bedarf ein `ProjectSymbol` an (im selben ChangeSet). */
export type SymbolSource =
  | { readonly type: 'project'; readonly projectSymbolId: EntityId }
  | {
      readonly type: 'library';
      readonly libraryId: string;
      readonly libraryVersion: string;
      readonly connectionGrid: number;
      readonly definition: SymbolDefinition;
    };

/**
 * Zuordnung zum Betriebsmittel beim Platzieren.
 * - `new`: neues Betriebsmittel. Struktur Standard = Struktur der Seite. `productCode` undefined →
 *   Auto-BMK, wenn `DesignationSettings.autoAssignOnPlace`, sonst ''.
 * - `existing`: weitere Darstellung eines vorhandenen Betriebsmittels.
 * - `none`: nur für Funktionen ohne Betriebsmittel (Erde, Schirm, Grafik).
 */
export type DeviceAssignment =
  | {
      readonly type: 'new';
      readonly functionNodeId?: EntityId | null | undefined;
      readonly locationNodeId?: EntityId | null | undefined;
      readonly productCode?: string | undefined;
      readonly description?: string | undefined;
    }
  | { readonly type: 'existing'; readonly deviceId: EntityId }
  | { readonly type: 'none' };

export interface PlaceSymbolInput {
  readonly pageId: EntityId;
  /** Standard: mitgelieferter Layer `symbols`. */
  readonly layerId?: EntityId | undefined;
  readonly source: SymbolSource;
  readonly placement: SymbolPlacement;
  readonly device: DeviceAssignment;
  /**
   * Standard: `main`, wenn die Funktion Hauptfunktion ist und das Betriebsmittel noch kein Hauptsymbol
   * hat, sonst `secondary`.
   */
  readonly role?: DeviceRole | undefined;
  /** M14: gewählte Pole des Vorrats (`StockPole.key`), z. B. beim Ziehen aus der Geräteliste. Nur mit `existing`. */
  readonly preferredFunctions?: readonly string[] | undefined;
}

/** Änderbare Felder eines Betriebsmittels. Kennzeichen-Konflikt → `params.reason = 'duplicateDesignation'`. */
export type DevicePatch = Partial<Omit<Device, 'id'>>;

/** Änderbare Felder einer Symbolinstanz (ohne Geometrie; Lage über move/transform). */
export type SymbolInstancePatch = Partial<
  Pick<SymbolInstanceObject, 'connectionNames' | 'textPlacements' | 'role' | 'layerId'>
>;

/**
 * Fabrikfunktionen, die core bereitstellt (`packages/core/src/commands/devices.ts`, `transform.ts`,
 * `clipboard.ts`, `symbols.ts`). Jede liefert einen `Command`; `prepare` prüft und erzeugt das ChangeSet.
 */
export interface DeviceCommandFactories {
  placeSymbol(input: PlaceSymbolInput): Command;
  createDevice(device: Omit<Device, 'id'>): Command;
  updateDevice(deviceId: EntityId, patch: DevicePatch): Command;
  /** Löscht Betriebsmittel UND alle ihre Darstellungen. */
  deleteDevices(deviceIds: readonly EntityId[]): Command;
  /** Hängt Instanzen an ein anderes (oder neues) Betriebsmittel; Rollen werden passend gesetzt. */
  assignDevice(objectIds: readonly EntityId[], assignment: DeviceAssignment): Command;
  /** Setzt die Instanz als Hauptsymbol; bisheriges Hauptsymbol wird `secondary`. */
  setMainSymbol(objectId: EntityId): Command;
  updateSymbolInstance(objectId: EntityId, patch: SymbolInstancePatch): Command;
  /** Neue Kennzeichen per Auto-BMK für die genannten Betriebsmittel (Reihenfolge = Seitenreihenfolge). */
  renumberDevices(deviceIds: readonly EntityId[]): Command;
  /** Symbol-Editor: neues Projektsymbol (libraryId `project`) anlegen oder vorhandenes ersetzen. */
  upsertProjectSymbol(symbol: ProjectSymbol): Command;
  /** Nur unbenutzte Projektsymbole (`params.reason = 'symbolInUse'`). */
  deleteProjectSymbols(ids: readonly EntityId[]): Command;
  /**
   * Ersetzt Projektsymbol-Definitionen durch neuere Bibliotheksstände. Instanz-Überschreibungen für
   * Anschluss-IDs/Slots, die es nicht mehr gibt, werden entfernt.
   */
  updateProjectSymbolsFromLibrary(
    updates: readonly {
      readonly projectSymbolId: EntityId;
      readonly libraryVersion: string;
      readonly definition: SymbolDefinition;
      /** Anschlussraster der Bibliothek; wird am Projektsymbol übernommen (fehlt → unverändert). */
      readonly connectionGrid?: number;
    }[],
  ): Command;
  transformObjects(request: TransformRequest): Command;
  pasteObjects(payload: ClipboardPayload, options: PasteOptions): Command;
  duplicateObjects(
    objectIds: readonly EntityId[],
    offset: Point,
    options: DuplicateOptions,
  ): Command;
}

// ---------------------------------------------------------------------------
// Drehen und Spiegeln
// ---------------------------------------------------------------------------

/**
 * Drehen um Vielfache von 90° bzw. Spiegeln um einen Drehpunkt (Seitenkoordinaten, gerundet).
 * `mirror` mit `axis: 'vertical'` spiegelt an einer senkrechten Achse durch `pivot` (x wird gespiegelt).
 *
 * Wirkung je Objektart:
 * - Linie/Polylinie/Kreis/Bemaßung: Punkte transformiert.
 * - Rechteck: bleibt achsparallel (neue linke obere Ecke, Breite/Höhe bei 90°/270° getauscht).
 * - Bogen: Mittelpunkt transformiert, Winkel nach symbol.ts-Regel.
 * - Text: Einfügepunkt transformiert; Drehen addiert zur Drehung; Spiegeln tauscht hAlign links↔rechts,
 *   Schrift wird nie spiegelverkehrt.
 * - Symbolinstanz: `position` transformiert, `rotation`/`mirrored` nach `SymbolPlacement` angepasst,
 *   `textPlacements[*].offset` mittransformiert.
 * Objekte auf gesperrten Layern → Fehler (`lockedLayer`). Ein Undo-Schritt.
 */
export interface TransformRequest {
  readonly objectIds: readonly EntityId[];
  readonly pivot: Point;
  readonly operation:
    | { readonly type: 'rotate'; readonly quarterTurns: 1 | 2 | 3 }
    | { readonly type: 'mirror'; readonly axis: 'vertical' | 'horizontal' };
}

// ---------------------------------------------------------------------------
// Zwischenablage
// ---------------------------------------------------------------------------

export const ClipboardFormat = {
  id: 'ecad-studio.clipboard',
  version: 1,
} as const;

export const ClipboardLimits = {
  maxObjects: 100_000,
} as const;

/**
 * Inhalt der Zwischenablage (M2: im Speicher des Renderers, überlebt Seiten- und Projektwechsel).
 * Selbsttragend: enthält die benutzten Betriebsmittel und Projektsymbole, damit Einfügen in ein
 * anderes Projekt funktioniert. Erzeugt von core `copyToClipboard(state, objectIds)` (rein).
 * Objekte behalten ihre Quell-IDs; Einfügen vergibt neue IDs.
 */
export interface ClipboardPayload {
  readonly format: typeof ClipboardFormat.id;
  readonly formatVersion: number;
  /** `ProjectInfo.id` der Quelle (entscheidet über „Kennzeichen behalten“). */
  readonly sourceProjectId: string;
  /** Bezugspunkt (linke obere Ecke der Auswahl, auf Raster gerundet). */
  readonly anchor: Point;
  readonly objects: readonly PageObject[];
  readonly devices: readonly Device[];
  readonly projectSymbols: readonly ProjectSymbol[];
  /** M15 (optional): Bilddaten, nur in Makrodateien. Die Zwischenablage führt sie als `ClipboardEntry.images`. */
  readonly images?: readonly EmbeddedImage[];
  /**
   * M3 (optional, damit M2-Nutzlasten gültig bleiben): Potenzialdefinitionen der kopierten
   * Potenzialverbinder. Einfügen: gleichnamige im Ziel verwenden, sonst anlegen (wiringEditing.ts, Regel 3).
   */
  readonly potentials?: readonly PotentialDefinition[];
  /**
   * M5 (optional, damit M2–M4-Nutzlasten gültig bleiben; docs/plans/M5.md T5): Leisten und Kabel der
   * kopierten Darstellungen samt benötigter Einträge, Brücken zwischen kopierten Klemmen, Adern und Typen.
   * Einfügen: Leiste/Kabel des gleichen Kennzeichens im Ziel verwenden (Review M4 N10), sonst anlegen;
   * Klemmen gleichen Namens im Ziel → bei `keep` dieselbe Klemme (weitere Darstellung), bei `renumber`
   * neue Klemme mit Vorschlagsnamen; Typen über den Namen abgleichen. Aderzuordnungen von Leitungen bleiben
   * nur beim Einfügen ins selbe Projekt mit `keep` erhalten, sonst entfallen sie.
   */
  readonly terminalStrips?: readonly TerminalStrip[];
  readonly stripEntries?: readonly StripEntry[];
  readonly terminalBridges?: readonly TerminalBridge[];
  readonly terminalTypes?: readonly TerminalType[];
  readonly cables?: readonly Cable[];
  readonly cableCores?: readonly CableCore[];
  readonly cableTypes?: readonly CableType[];
  /**
   * M6 (optional; docs/plans/M6.md T6, ADR 0035): Zuordnungen der kopierten Betriebsmittel, Einträge, Brücken
   * und Typen samt der benötigten Projektartikel (und deren Zubehör). Einfügen: Artikel gleichen
   * Schlüssels im Ziel verwenden (abweichende Daten: Zielkopie bleibt), sonst anlegen; Zuordnungen nur an
   * NEU angelegte Betriebsmittel, Einträge, Brücken und Typen.
   */
  readonly articles?: readonly Article[];
  readonly articleAssignments?: readonly ArticleAssignment[];
  /**
   * M11 (optional): Fachrichtung der Seiten, von denen die Linien und Unterbrechungsstellen stammen. Fehlt, wenn
   * sie aus verschiedenen kommen, und in Makros (dort steht sie am Makro). Ohne Angabe prüft das Einfügen die
   * Bedeutung der Linien nicht.
   */
  readonly discipline?: PageDiscipline;
}

/**
 * Kennzeichen beim Einfügen:
 * - `renumber`: neue Betriebsmittel mit Auto-BMK (Struktur der Zielseite).
 * - `keep`: gleiches Projekt und Betriebsmittel vorhanden → zusätzliche Darstellung desselben
 *   Betriebsmittels (eingefügtes `main` wird `secondary`, wenn schon ein Hauptsymbol existiert);
 *   sonst neues Betriebsmittel mit gleichem Kennzeichen, bei Konflikt Auto-BMK.
 * Projektsymbole: gleiche (libraryId, key) im Ziel → vorhandenes verwenden, sonst übernehmen.
 * Layer, die im Ziel fehlen → mitgelieferter Layer gleicher Art (`symbols` bzw. `graphics`).
 */
export type PasteDesignationMode = 'renumber' | 'keep';

export interface PasteOptions {
  readonly targetPageId: EntityId;
  /** Zielpunkt für `anchor` (gerundet). */
  readonly position: Point;
  readonly designation: PasteDesignationMode;
  /** Aktuelles Projekt (für den Vergleich mit `sourceProjectId`). */
  readonly projectId: string;
  /**
   * M11: mitgelieferte Bibliotheken. Fremde Symbole unter ihrer ID mit anderer Bedeutung werden eigene
   * Projektsymbole (contracts/macro.ts `OwnSymbolNotice`).
   */
  readonly builtinLibraries?: readonly SymbolLibraryFile[] | undefined;
}

export interface DuplicateOptions {
  readonly designation: PasteDesignationMode;
}

// ---------------------------------------------------------------------------
// Aufgelöste Symbolinstanz (eine Stelle für Hüllkörper, Hit-Test, Fang, Zeichnen)
// ---------------------------------------------------------------------------

/** Aufgelöster Text einer Instanz in Seitenkoordinaten. */
export interface ResolvedSymbolText {
  readonly role: 'static' | 'slot' | 'connectionName';
  /** Slot-Schlüssel bzw. Anschluss-ID; '' bei statischem Text. */
  readonly key: string;
  readonly content: string;
  readonly position: Vec2;
  readonly height: number;
  readonly rotation: number;
  readonly hAlign: TextHAlign;
  readonly vAlign: TextVAlign;
  /** Mitgelieferter Layer, auf dem gezeichnet wird. */
  readonly layer: 'instance' | 'deviceTexts' | 'connectionNames';
}

export interface ResolvedConnectionPoint {
  readonly id: string;
  readonly name: string;
  readonly position: Point;
  readonly direction: ConnectionDirection;
}

/**
 * Ergebnis von core `layoutSymbolInstance(instance, symbol, textValues, metrics)`:
 * Grafik bereits in Seitenkoordinaten (ganzzahlig, da 90°-Drehungen und Spiegeln ganzzahlig bleiben;
 * Bögen mit transformierten Winkeln), Texte aufgelöst (Lage nach keepUpright-Regel), Anschlüsse ganzzahlig. Unsichtbare Slots (`textPlacements.visible = false`) und leere Texte fehlen.
 */
export interface SymbolInstanceLayout {
  readonly graphics: readonly SymbolGraphic[];
  readonly texts: readonly ResolvedSymbolText[];
  readonly connections: readonly ResolvedConnectionPoint[];
  /** Hüllkörper über Grafik und sichtbare Texte (für Culling/Index). */
  readonly bounds: Box;
  /** Hüllkörper nur der Grafik (Auswahlrahmen `inside`). */
  readonly graphicBounds: Box;
}
