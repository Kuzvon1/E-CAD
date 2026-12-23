import type { ContactKind, FunctionKind } from './device';
import type { EntityId, LineType, TextHAlign, TextVAlign } from './document';
import type { EcadResult } from './errors';
import type { AngleMdeg, Coord, Point } from './geometry';
import type { Unsubscribe } from './ipc';
import type { SymbolConnectivityFields } from './wiring';
import { TerminalCableSymbolTextSources } from './terminalCableModel';
import type { PlcSymbolTextSource } from './plcModel';
import { DisciplineRepresentationKinds } from './disciplines';

/**
 * Symbolformat M2 (docs/adr/0014-symbolformat-und-speicherung.md).
 *
 * Eigenes, offenes JSON-Format. Kein Herstellerformat, keine übernommenen Symbole: alle Symbole der
 * mitgelieferten Bibliothek werden selbst nach IEC 60617 gezeichnet (packages/symbols).
 *
 * Grundsätze:
 * - Quelle der Wahrheit ist die JSON-Geometrie (`SymbolGraphic`, dieselben Grundformen wie die
 *   Seitenobjekte). SVG wird daraus ERZEUGT (Katalog, Golden-Dateien, Doku), nie eingelesen.
 * - Lokale Symbolkoordinaten: ganzzahlig in 1/100 mm, y nach unten, Ursprung (0,0) = Einfügepunkt.
 *   Anschlusspunkte liegen auf dem Anschlussraster der Bibliothek (`connectionGrid`, Standard 4 mm).
 * - Drehen (0/90/180/270°) und Spiegeln sind Transformationen der Instanz (`SymbolPlacement`), keine
 *   eigenen Zeichnungen. Damit gibt es je Symbol 8 Lagen ohne Mehraufwand in der Bibliothek.
 * - Darstellungsart (`representation`) unterscheidet z. B. allpolige und einpolige Darstellung;
 *   M2 liefert nur `multiLine`, die anderen Werte sind für M11 vorgesehen.
 * - Wird ein Symbol platziert, kopiert core die Definition als `ProjectSymbol` ins Projekt. Projekte
 *   bleiben dadurch eigenständig und sehen nach einem Bibliotheks-Update unverändert aus
 *   (wie Schriftfeldvorlagen, ADR 0012). Aktualisieren ist ein ausdrücklicher Befehl.
 * - Farben gibt es im Symbol nicht: Grafik nimmt die Farbe des Layers der Instanz, Texte die der
 *   mitgelieferten Text-Layer (`deviceTexts`, `connectionNames`, deviceModel.ts).
 */

/** Format der Bibliotheksdatei (`*.ecadlib.json`). Neue Versionen nur additiv oder mit Migration in core. */
export const SymbolLibraryFormat = {
  id: 'ecad-studio.symbol-library',
  version: 1,
  fileExtension: 'ecadlib.json',
} as const;

/** Zweisprachiger Text (UI-Sprachen de/en). Leerer String erlaubt, wenn nicht anders angegeben. */
export interface LocalizedText {
  readonly de: string;
  readonly en: string;
}

/** Vorgaben für die Bibliothek und den Symbol-Editor (1/100 mm). */
export const SymbolDefaults = {
  /** Anschlussraster der mitgelieferten Bibliothek: 4 mm (passt zum Standard-Seitenraster, ADR 0008). */
  connectionGrid: 400,
  /** Empfohlenes Zeichenraster für Symbolgrafik im Editor (0,5 mm). */
  drawingGrid: 50,
  /** Linienbreite, wenn `width` = null (0,25 mm). */
  lineWidth: 25,
  /** Schrifthöhe von Anschlussbezeichnungen (2 mm) und Gerätetexten (2,5 mm), wenn nicht angegeben. */
  connectionNameHeight: 200,
  deviceTextHeight: 250,
} as const;

export const SymbolLimits = {
  /** Symbolschlüssel innerhalb einer Bibliothek, z. B. `contact.no`, `coil.contactor`. */
  keyPattern: '^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){0,7}$',
  keyMaxLength: 64,
  /** Bibliotheks-ID, z. B. `ecad.iec60617`; `project` ist für eigene Projektsymbole reserviert. */
  libraryIdPattern: '^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){0,7}$',
  libraryIdMaxLength: 64,
  /** Kategorie-ID, z. B. `contacts`, `protection.fuses`. */
  categoryIdPattern: '^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){0,7}$',
  /** Bibliotheksversion (SemVer ohne Build-Metadaten). */
  versionPattern: '^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$',
  nameMaxLength: 100,
  descriptionMaxLength: 500,
  maxKeywords: 32,
  keywordMaxLength: 40,
  maxGraphics: 1_000,
  maxPolylinePoints: 1_000,
  maxConnections: 128,
  maxTextSlots: 32,
  /** Lokale Koordinaten liegen in [-maxExtent, +maxExtent] (±500 mm, z. B. SPS-Karten). */
  maxExtent: 50_000,
  /** Lokale Anschluss-ID: `^[A-Za-z0-9_]{1,16}$`. */
  connectionIdPattern: '^[A-Za-z0-9_]{1,16}$',
  connectionNameMaxLength: 16,
  textMaxLength: 200,
  minTextHeight: 100,
  maxTextHeight: 2_000,
  minLineWidth: 10,
  maxLineWidth: 200,
  maxCategories: 500,
  maxSymbolsPerLibrary: 10_000,
  /** Dateigröße einer Bibliotheksdatei beim Import (Bytes). */
  libraryFileMaxBytes: 16 * 1024 * 1024,
} as const;

/** Darstellungsarten. M2 liefert nur `multiLine`; nie umbenennen, nur ergänzen. */
export const RepresentationKinds = [
  'multiLine',
  'singleLine',
  'overview',
  ...DisciplineRepresentationKinds,
] as const;
export type RepresentationKind = (typeof RepresentationKinds)[number];

// ---------------------------------------------------------------------------
// Grafik
// ---------------------------------------------------------------------------

/**
 * Linienbreite in 1/100 mm oder `null` = `SymbolDefaults.lineWidth`. Linienart `null` = durchgezogen.
 * Strichlinien werden z. B. für Wirkverbindungen (Betätiger → Kontakt) verwendet.
 */
export interface SymbolStroke {
  readonly width: Coord | null;
  readonly lineType: LineType | null;
}

/**
 * Grundformen der Symbolgrafik in lokalen Koordinaten. Gleiche Semantik wie die Seitenobjekte
 * (document.ts), Winkelkonvention wie geometry.ts. `filled` füllt mit der Strichfarbe (z. B. Punkt,
 * Pfeilspitze). Keine Pfade/Bezierkurven: alles muss 1:1 in Zeichenbefehle (render.ts) und PDF passen.
 */
export type SymbolGraphic =
  | {
      readonly kind: 'line';
      readonly start: Point;
      readonly end: Point;
      readonly stroke: SymbolStroke;
    }
  | {
      readonly kind: 'polyline';
      /** 2..maxPolylinePoints Punkte. */
      readonly points: readonly Point[];
      readonly closed: boolean;
      /** Nur bei `closed`. */
      readonly filled: boolean;
      readonly stroke: SymbolStroke;
    }
  | {
      readonly kind: 'rectangle';
      readonly origin: Point;
      readonly width: Coord;
      readonly height: Coord;
      readonly filled: boolean;
      readonly stroke: SymbolStroke;
    }
  | {
      readonly kind: 'circle';
      readonly center: Point;
      readonly radius: Coord;
      readonly filled: boolean;
      readonly stroke: SymbolStroke;
    }
  | {
      readonly kind: 'arc';
      readonly center: Point;
      readonly radius: Coord;
      readonly startAngle: AngleMdeg;
      readonly sweepAngle: AngleMdeg;
      readonly stroke: SymbolStroke;
    }
  | {
      /** Fester, sprachneutraler Text im Symbol (z. B. `M`, `3~`, `U<`). */
      readonly kind: 'text';
      readonly position: Point;
      readonly content: string;
      readonly height: Coord;
      readonly rotation: AngleMdeg;
      readonly hAlign: TextHAlign;
      readonly vAlign: TextVAlign;
      /** Nach Drehen/Spiegeln lesbar halten (siehe `SymbolPlacement`). */
      readonly keepUpright: boolean;
    };

export type SymbolGraphicKind = SymbolGraphic['kind'];

// ---------------------------------------------------------------------------
// Anschlusspunkte
// ---------------------------------------------------------------------------

/** Richtung, in der die Leitung den Anschluss verlässt (lokal, vor Transformation). */
export const ConnectionDirections = ['up', 'right', 'down', 'left'] as const;
export type ConnectionDirection = (typeof ConnectionDirections)[number];

/**
 * Anschlusspunkt. `id` ist lokal stabil (Instanz-Überschreibungen und ab M3 Leitungen verweisen
 * darauf) und darf in einer neuen Symbolrevision nicht umgedeutet werden.
 */
export interface SymbolConnectionPoint {
  readonly id: string;
  /** Anschlussbezeichnung, z. B. `13`, `A1`, `U1`; darf leer sein. Je Instanz überschreibbar. */
  readonly defaultName: string;
  /** Liegt auf dem Anschlussraster der Bibliothek. */
  readonly position: Point;
  readonly direction: ConnectionDirection;
  /**
   * Lage der Anschlussbezeichnung relativ zum Anschlusspunkt (lokal) oder `null` = automatisch:
   * bei `up`/`down` links neben dem Punkt (rechtsbündig, 1 mm Abstand, 1 mm zum Symbol hin),
   * bei `left`/`right` über dem Punkt (zentriert, 1 mm Abstand). Regel in core.
   */
  readonly nameLabel: {
    readonly offset: Point;
    readonly hAlign: TextHAlign;
    readonly vAlign: TextVAlign;
  } | null;
}

// ---------------------------------------------------------------------------
// Textplatzhalter
// ---------------------------------------------------------------------------

/**
 * Quellen für Textplatzhalter im Symbol. Auflösung in core (`resolveSymbolTextValues`), nie gespeichert.
 * - `device.designation`: Betriebsmittelkennzeichen nach Anzeigeregel (`DesignationSettings.displayMode`)
 * - `device.description`: Funktionstext des Betriebsmittels
 * - `device.property.<key>`: Eigenschaft des Betriebsmittels (z. B. `technicalData`)
 * - `crossReference`: Querverweis (M4, ADR 0026): `resolveSymbolTextValues` liefert weiterhin '' und die
 *   Symbolgrafik zeichnet den Platzhalter nicht; er legt nur Lage/Höhe/Ausrichtung des Querverweistexts fest,
 *   den core `layoutCrossReferences` berechnet und render auf dem Layer `crossReferences` zeichnet.
 * Instanz ohne Betriebsmittel → alle `device.*` leer. Unbekannte Quelle → leer (Datei bleibt ladbar).
 */
export const SymbolTextSources = [
  'device.designation',
  'device.description',
  'crossReference',
  ...TerminalCableSymbolTextSources,
] as const;
export type SymbolFixedTextSource = (typeof SymbolTextSources)[number];
export type SymbolTextSource =
  SymbolFixedTextSource | `device.property.${string}` | PlcSymbolTextSource;

/** Platzhalter für einen Gerätetext. Gezeichnet auf dem mitgelieferten Layer `deviceTexts`. */
export interface SymbolTextSlot {
  /** Eindeutig im Symbol, `^[a-z][a-zA-Z0-9]{0,31}$`, z. B. `designation`, `description`. */
  readonly key: string;
  readonly source: SymbolTextSource;
  readonly position: Point;
  readonly height: Coord;
  readonly rotation: AngleMdeg;
  readonly hAlign: TextHAlign;
  readonly vAlign: TextVAlign;
  readonly keepUpright: boolean;
}

export const SymbolTextSlotKeyPattern = '^[a-z][a-zA-Z0-9]{0,31}$';

// ---------------------------------------------------------------------------
// Symboldefinition
// ---------------------------------------------------------------------------

/**
 * Ein Symbol. In der Bibliothek eindeutig über `key`; im Projekt als `ProjectSymbol` gespeichert.
 * Validierung in core (`validateSymbolDefinition`): Muster/Limits, Ganzzahligkeit, Anschlüsse auf dem
 * Raster (Raster wird vom Aufrufer übergeben), eindeutige Anschluss-IDs und Slot-Schlüssel,
 * `functionKind` bekannt, mindestens eine Grafik.
 */
export interface SymbolDefinition extends SymbolConnectivityFields {
  // M3 (ADR 0019): optionale Felder `bridgedConnections`/`potentialPaths` aus `SymbolConnectivityFields`
  // (wiring.ts). Additiv, `formatVersion` bleibt 1; Auswertung nur über rules/ (`resolveBridgedConnections`,
  // `resolvePotentialPaths`). Ladetolerante Behandlung unbekannter Felder: ADR 0023.
  readonly key: string;
  /** Revision ≥ 1; steigt bei jeder sichtbaren Änderung. Nur informativ (Update-Hinweis). */
  readonly revision: number;
  /** Name, `de` und `en` nicht leer. */
  readonly name: LocalizedText;
  readonly description: LocalizedText;
  /** Kategorie der Bibliothek; bei Projektsymbolen frei (Kategorie-Muster) oder ''. */
  readonly categoryId: string;
  /** Funktionsdefinition (device.ts): Kennbuchstabe, Hauptfunktion, Kontaktart. */
  readonly functionKind: FunctionKind;
  /**
   * Optionale Kontaktart des Symbols (ADR 0014, Nachtrag). Überschreibt die Kontaktart aus der
   * Funktionstabelle (`FunctionDefinitions[functionKind].contactKind`), z. B. bei Öffner-Varianten von
   * Sensoren und Schaltern, die sich die Funktionsart mit der Schließer-Variante teilen. Fehlt das Feld,
   * gilt der Standard der Funktionstabelle (`resolveContactKind`).
   */
  readonly contactKind?: ContactKind;
  readonly representation: RepresentationKind;
  readonly graphics: readonly SymbolGraphic[];
  readonly connections: readonly SymbolConnectionPoint[];
  readonly textSlots: readonly SymbolTextSlot[];
  /** Zusätzliche Suchbegriffe (de/en gemischt). */
  readonly keywords: readonly string[];
}

/** Kategorie einer Bibliothek (Baum über `parentId`). */
export interface SymbolCategory {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: LocalizedText;
  readonly sortOrder: number;
}

/**
 * Bibliotheksdatei (`*.ecadlib.json`) und zugleich die Form der mitgelieferten Bibliothek in
 * packages/symbols. Import prüft Format-ID, Version, Größe und jede Definition (`INVALID_SYMBOL_LIBRARY`).
 */
export interface SymbolLibraryFile {
  readonly format: typeof SymbolLibraryFormat.id;
  readonly formatVersion: number;
  readonly libraryId: string;
  /** SemVer der Bibliothek, z. B. `1.0.0`. */
  readonly version: string;
  readonly name: LocalizedText;
  /** SPDX-Lizenzkennung der Symboldaten, z. B. `CC0-1.0`. */
  readonly license: string;
  /** Anschlussraster aller Symbole dieser Bibliothek (1/100 mm). */
  readonly connectionGrid: Coord;
  readonly categories: readonly SymbolCategory[];
  readonly symbols: readonly SymbolDefinition[];
}

/** Reservierte Bibliotheks-ID für eigene Symbole eines Projekts (Symbol-Editor). */
export const ProjectSymbolLibraryId = 'project' as const;

/**
 * Symbol im Projekt (Entität `projectSymbol`, Tabelle `project_symbol`, Migration 3).
 * Eindeutig über (`libraryId`, `definition.key`). Instanzen verweisen per `symbolId` auf `id`.
 */
export interface ProjectSymbol {
  readonly id: EntityId;
  /** Herkunftsbibliothek oder `ProjectSymbolLibraryId`. */
  readonly libraryId: string;
  /** Bibliotheksversion zum Zeitpunkt der Übernahme; '' bei Projektsymbolen. */
  readonly libraryVersion: string;
  /** Anschlussraster der Herkunft (für Prüfung und Symbol-Editor). */
  readonly connectionGrid: Coord;
  readonly definition: SymbolDefinition;
}

// ---------------------------------------------------------------------------
// Lage einer Instanz (Drehen/Spiegeln)
// ---------------------------------------------------------------------------

/** Erlaubte Drehungen einer Symbolinstanz (1/1000 Grad). */
export const SymbolRotations = [0, 90_000, 180_000, 270_000] as const;
export type SymbolRotation = (typeof SymbolRotations)[number];

/**
 * Lage einer Symbolinstanz auf der Seite. Transformation lokal → Seite:
 *   1. Spiegeln (falls `mirrored`): (x, y) → (−x, y)  (an der lokalen y-Achse)
 *   2. Drehen um `rotation` nach geometry.ts: 90° bildet (x, y) auf (−y, x) ab
 *   3. Verschieben um `position`
 * Bögen: Spiegeln kehrt die Laufrichtung um (start' = 180° − start − sweep, sweep' = sweep),
 * Drehen addiert `rotation` zum Startwinkel. Anschlussrichtungen werden gleich transformiert.
 * Texte (`keepUpright = true`): Ergebnisdrehung 180° → 0°, 270° → 90°, dabei hAlign links↔rechts und
 * vAlign top↔bottom getauscht, damit der Text an derselben Stelle lesbar bleibt. Gespiegelte Texte
 * werden nie spiegelverkehrt gezeichnet; nur Ankerpunkt und hAlign werden gespiegelt.
 * Implementierung: core `transformSymbolPoint`, `layoutSymbolInstance` (eine Stelle für Hüllkörper,
 * Hit-Test, Fang und Zeichnen).
 */
export interface SymbolPlacement {
  readonly position: Point;
  readonly rotation: SymbolRotation;
  readonly mirrored: boolean;
}

// ---------------------------------------------------------------------------
// Katalog (packages/symbols) und Symbol-Editor-Logik (packages/symbols/src/editor)
// ---------------------------------------------------------------------------

/** Kurzinfo einer geladenen Bibliothek. */
export interface SymbolLibraryInfo {
  readonly libraryId: string;
  readonly version: string;
  readonly name: LocalizedText;
  readonly license: string;
  readonly connectionGrid: Coord;
  readonly symbolCount: number;
  /** Mitgeliefert (nicht entfernbar) oder importiert. */
  readonly builtin: boolean;
}

export interface SymbolSearchHit {
  readonly libraryId: string;
  readonly key: string;
  /** Höher = besser; Reihenfolge der Treffer absteigend, bei Gleichstand nach Name. */
  readonly score: number;
}

export interface SymbolSearchOptions {
  readonly language: 'de' | 'en';
  readonly libraryId?: string | undefined;
  readonly categoryId?: string | undefined;
  /** Standard 50. */
  readonly limit?: number | undefined;
}

/**
 * Bibliothekskatalog im Renderer (packages/symbols `createSymbolCatalog`). Enthält die mitgelieferte
 * Bibliothek und zur Laufzeit importierte Bibliotheksdateien. Rein, ohne Dateisystem: Dateien liest Main
 * (symbolIpc.ts) und reicht das geprüfte Objekt durch.
 */
export interface SymbolCatalog {
  libraries(): readonly SymbolLibraryInfo[];
  categories(libraryId: string): readonly SymbolCategory[];
  /** Symbole einer Kategorie (inkl. Unterkategorien, wenn `recursive`), sortiert nach Name. */
  symbols(
    libraryId: string,
    categoryId: string | null,
    options?: { readonly recursive?: boolean; readonly language?: 'de' | 'en' },
  ): readonly SymbolDefinition[];
  getSymbol(libraryId: string, key: string): SymbolDefinition | undefined;
  getLibrary(libraryId: string): SymbolLibraryFile | undefined;
  /** Volltextsuche über Name (de/en), Schlüssel, Stichwörter, Funktions-Bezeichnung. */
  search(query: string, options: SymbolSearchOptions): readonly SymbolSearchHit[];
  /**
   * Fügt eine geprüfte Bibliothek hinzu bzw. ersetzt eine importierte gleicher ID.
   * Mitgelieferte IDs sind nicht ersetzbar → `INVALID_SYMBOL_LIBRARY` (params.reason `builtinId`).
   */
  addLibrary(file: SymbolLibraryFile): EcadResult<SymbolLibraryInfo>;
  removeLibrary(libraryId: string): boolean;
}

/** Prüft rohes JSON als Bibliotheksdatei (core-Validatoren + Bibliotheksregeln). */
export type SymbolLibraryValidator = (raw: unknown) => EcadResult<SymbolLibraryFile>;

/** Verweis auf ein Element im Symbolentwurf (Symbol-Editor). */
export interface SymbolElementRef {
  readonly type: 'graphic' | 'connection' | 'textSlot';
  readonly index: number;
}

/**
 * Editor für einen Symbolentwurf (packages/symbols `createSymbolDraftEditor`). Undo/Redo über
 * Schnappschüsse (Symbole sind klein; eigener Stapel, unabhängig vom Dokument-Undo). Änderungen
 * entstehen über reine Hilfsfunktionen aus packages/symbols (`addGraphic`, `moveElements`,
 * `deleteElements`, `addConnection`, `addTextSlot`, `transformElements`, `setMetadata`, …).
 * Speichern ins Projekt macht der Aufrufer per Command (`upsertProjectSymbol`, editing.ts).
 */
export interface SymbolDraftEditor {
  getDraft(): SymbolDefinition;
  readonly connectionGrid: Coord;
  /** Wendet eine reine Änderung an; ungültige Ergebnisse (Limits, Raster) → Fehler, Entwurf unverändert. */
  apply(labelKey: string, update: (draft: SymbolDefinition) => SymbolDefinition): EcadResult<void>;
  undo(): boolean;
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  /** Vollständige Prüfung wie beim Import (`validateSymbolDefinition`). */
  validate(): EcadResult<SymbolDefinition>;
  onChanged(listener: (draft: SymbolDefinition) => void): Unsubscribe;
}
