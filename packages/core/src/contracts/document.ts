import type { DesignationSettings, SymbolInstanceObject } from './device';
import { DefaultDesignationSettings } from './device';
import type { DeviceModelSnapshotExtension } from './deviceModel';
import { DeviceModelBuiltinLayerIds, DeviceModelBuiltinLayerKeys } from './deviceModel';
import type { WireModelSnapshotExtension } from './wireModel';
import { WireModelBuiltinLayerIds, WireModelBuiltinLayerKeys } from './wireModel';
import type { CrossReferenceSettings } from './crossReference';
import { DefaultCrossReferenceSettings } from './crossReference';
import {
  CrossReferenceModelBuiltinLayerIds,
  CrossReferenceModelBuiltinLayerKeys,
} from './crossReferenceModel';
import type {
  ContinuationObject,
  JunctionObject,
  PotentialConnectorObject,
  WireObject,
  WireSettings,
} from './wiring';
import { DefaultWireSettings, WiringPageObjectKinds } from './wiring';
import type { AngleMdeg, Coord, Point } from './geometry';
import type { CableDefinitionObject } from './cables';
import type { ReportSettings } from './reports';
import { DefaultReportSettings } from './reports';
import type { TerminalSettings } from './terminals';
import { DefaultTerminalSettings } from './terminals';
import type { ArticleSettings } from './articles';
import { DefaultArticleSettings } from './articles';
import type { ArticleSnapshotExtension } from './articleModel';
import type { TerminalCableSnapshotExtension } from './terminalCableModel';
import {
  TerminalCableBuiltinLayerIds,
  TerminalCableBuiltinLayerKeys,
  TerminalCablePageObjectKinds,
} from './terminalCableModel';
import type { PlcSettings } from './plc';
import { DefaultPlcSettings } from './plc';
import type { PlcSnapshotExtension } from './plcModel';
import type { TitleBlockTemplate } from './titleBlock';
import type { CabinetSettings, CabinetViewObject } from './cabinet';
import { DefaultCabinetSettings } from './cabinet';
import type { CabinetSnapshotExtension } from './cabinetModel';
import type { QualitySettingsExtension, QualitySnapshotExtension } from './qualityModel';
import { DefaultRuleCheckSettings } from './ruleConfig';
import { DefaultRevisionSettings } from './revision';
import { DefaultLanguageSettings } from './translation';
import {
  CabinetBuiltinLayerIds,
  CabinetBuiltinLayerKeys,
  CabinetPageKinds,
  CabinetPageObjectKinds,
} from './cabinetModel';
import { DisciplinePageKinds } from './disciplines';
import type { ImageObject } from './images';

/**
 * Dokumentmodell M1: Projektstruktur (IEC 81346), Seiten, Layer, Grafikobjekte.
 *
 * Grundsätze (docs/adr/0009-dokumentmodell-und-undo.md, 0010-persistenz-dokumentmodell.md):
 * - Alle Entitäten sind unveränderliche, strukturiert klonbare Daten (keine Klassen, keine Funktionen).
 *   Änderungen erzeugen neue Objekte; Änderungen laufen ausschließlich über `ChangeSet`s (changes.ts).
 * - IDs sind UUID-Strings (v4 für Anwenderobjekte, feste UUIDs für mitgelieferte Objekte).
 * - Koordinaten ganzzahlig in 1/100 mm (geometry.ts).
 * - Abgeleitetes (Hüllkörper, Seitenbaum, Bemaßungswert, Schriftfeldinhalte) wird NIE gespeichert.
 */

/** UUID als String (kleingeschrieben, mit Bindestrichen). */
export type EntityId = string;

/** Farbe als `#rrggbb` (kleingeschrieben). */
export type Color = string;

// ---------------------------------------------------------------------------
// Seitenformate (ISO 216, Reihe A)
// ---------------------------------------------------------------------------

export const PageFormatIds = ['A4', 'A3', 'A2', 'A1', 'A0'] as const;
export type PageFormatId = (typeof PageFormatIds)[number];

export const PageOrientations = ['landscape', 'portrait'] as const;
export type PageOrientation = (typeof PageOrientations)[number];

/** Blattmaße im Hochformat (Breite < Höhe) in 1/100 mm. Querformat vertauscht Breite/Höhe. */
export const PageFormats: Readonly<
  Record<PageFormatId, { readonly width: Coord; readonly height: Coord }>
> = {
  A4: { width: 21_000, height: 29_700 },
  A3: { width: 29_700, height: 42_000 },
  A2: { width: 42_000, height: 59_400 },
  A1: { width: 59_400, height: 84_100 },
  A0: { width: 84_100, height: 118_900 },
};

// ---------------------------------------------------------------------------
// Projektstruktur (IEC 81346 Aspekte)
// ---------------------------------------------------------------------------

/**
 * Aspekte der Referenzkennzeichnung. In M1 tragen Seiten Funktion (=) und Ort (+).
 * Produkt (-) ist für Betriebsmittel reserviert (M2) und wird hier nur für Präfix-Konstanten geführt.
 */
export const StructureAspects = ['function', 'location'] as const;
export type StructureAspect = (typeof StructureAspects)[number];

/** Präfixzeichen je Aspekt (IEC 81346). */
export const AspectPrefixes = {
  function: '=',
  location: '+',
  product: '-',
} as const;

/**
 * Schreibweise mehrstufiger Kennzeichen, Projekteinstellung:
 * - `repeatPrefix`: jedes Segment mit Präfix, z. B. `=A1=M2`
 * - `dotSeparated`: Präfix einmal, Segmente mit Punkt, z. B. `=A1.M2`
 * Formatierung/Parsing/Prüfung: packages/core/src/rules (standards-expert).
 */
export const DesignationStyles = ['repeatPrefix', 'dotSeparated'] as const;
export type DesignationStyle = (typeof DesignationStyles)[number];

/** Technische Grenzen; normative Regeln für `code` prüft rules/ zusätzlich. */
export const StructureLimits = {
  /** Erlaubte Zeichen eines Segmentcodes (technische Obergrenze; Großbuchstaben A–Z und Ziffern). */
  codePattern: '^[A-Z0-9]{1,16}$',
  codeMaxLength: 16,
  descriptionMaxLength: 200,
  maxDepth: 8,
} as const;

/**
 * Knoten im Strukturbaum eines Aspekts (z. B. Anlage `=A1`, darunter `=A1=M2`).
 * Eindeutigkeit von `code` unter gleichem Elternknoten und gleichem Aspekt prüft core.
 */
export interface StructureNode {
  readonly id: EntityId;
  readonly aspect: StructureAspect;
  /** Elternknoten desselben Aspekts oder `null` für oberste Ebene. */
  readonly parentId: EntityId | null;
  /** Segmentcode ohne Präfix, z. B. 'A1'. */
  readonly code: string;
  /** Klartext (z. B. „Förderband 1“), 0..descriptionMaxLength. */
  readonly description: string;
  /** Reihenfolge unter Geschwistern (aufsteigend, Ganzzahl, Lücken erlaubt). */
  readonly sortOrder: number;
}

// ---------------------------------------------------------------------------
// Layer und Stil
// ---------------------------------------------------------------------------

export const LineTypes = ['solid', 'dashed', 'dotted', 'dashDot', 'dashDotDot'] as const;
export type LineType = (typeof LineTypes)[number];

/**
 * Strichmuster je Linienart in Vielfachen der Linienbreite (Strich, Lücke, …). Es gibt keine
 * Mindestlänge im Dokument; das Bildschirm-Backend zeichnet Linien mindestens 1 Gerätepixel breit,
 * dadurch wachsen auch die Muster mit. Gemeinsam für Bildschirm und PDF, damit beide gleich aussehen.
 */
export const LineTypePatterns: Readonly<Record<LineType, readonly number[]>> = {
  solid: [],
  dashed: [12, 6],
  dotted: [1, 4],
  dashDot: [12, 4, 1, 4],
  dashDotDot: [12, 4, 1, 4, 1, 4],
};

/** Stil einer Kontur. `null` = vom Layer übernehmen („ByLayer“). */
export interface StrokeStyle {
  readonly color: Color | null;
  /** Linienbreite in 1/100 mm (z. B. 25 = 0,25 mm), > 0. */
  readonly width: Coord | null;
  readonly lineType: LineType | null;
}

/** Schlüssel mitgelieferter Layer. Mitgelieferte Layer sind nicht löschbar, aber änderbar. */
export const BuiltinLayerKeys = [
  'graphics',
  'text',
  'dimensions',
  'frame',
  ...DeviceModelBuiltinLayerKeys,
  ...WireModelBuiltinLayerKeys,
  ...CrossReferenceModelBuiltinLayerKeys,
  ...TerminalCableBuiltinLayerKeys,
  ...CabinetBuiltinLayerKeys,
] as const;
export type BuiltinLayerKey = (typeof BuiltinLayerKeys)[number];

/**
 * Feste IDs der mitgelieferten Layer und der Standard-Schriftfeldvorlage. Sie sind in jeder Datei gleich
 * (Migration 2 und „Neu“ legen sie an), damit Vorlagen/Kopien zwischen Projekten stabil bleiben.
 * NIE ändern.
 */
export const BuiltinIds = {
  layers: {
    graphics: '00000000-0000-4000-8000-000000000101',
    text: '00000000-0000-4000-8000-000000000102',
    dimensions: '00000000-0000-4000-8000-000000000103',
    frame: '00000000-0000-4000-8000-000000000104',
    ...DeviceModelBuiltinLayerIds,
    ...WireModelBuiltinLayerIds,
    ...CrossReferenceModelBuiltinLayerIds,
    ...TerminalCableBuiltinLayerIds,
    ...CabinetBuiltinLayerIds,
  },
  defaultTitleBlockTemplate: '00000000-0000-4000-8000-000000000201',
} as const satisfies {
  layers: Readonly<Record<BuiltinLayerKey, EntityId>>;
  defaultTitleBlockTemplate: EntityId;
};

export interface Layer {
  readonly id: EntityId;
  /** Anzeigename. Bei mitgelieferten Layern leer → UI zeigt i18n `layers.builtin.<key>`. */
  readonly name: string;
  readonly builtinKey: BuiltinLayerKey | null;
  readonly color: Color;
  readonly lineWidth: Coord;
  readonly lineType: LineType;
  /** Sichtbar auf dem Bildschirm. */
  readonly visible: boolean;
  /** Gesperrt: nicht auswählbar, nicht fangbar, nicht änderbar (Commands lehnen ab). */
  readonly locked: boolean;
  /** Wird gedruckt/exportiert (PDF M9). */
  readonly printable: boolean;
  /** Zeichenreihenfolge: kleiner = weiter unten. */
  readonly sortOrder: number;
}

export const LayerLimits = {
  nameMaxLength: 100,
  maxLayers: 256,
} as const;

// ---------------------------------------------------------------------------
// Seiten
// ---------------------------------------------------------------------------

/** Seitentypen M1. Spätere Meilensteine ergänzen (z. B. 'report', 'cabinetLayout'), nie umbenennen. */
export const PageKinds = [
  'schematic',
  'cover',
  'overview',
  ...CabinetPageKinds,
  ...DisciplinePageKinds,
] as const;
export type PageKind = (typeof PageKinds)[number];

export const PageLimits = {
  titleMaxLength: 200,
  /** Seitennummer innerhalb einer Struktur-Kombination (=/+), 1..maxNumber. */
  maxNumber: 99_999,
  fieldValueMaxLength: 500,
  maxFieldValues: 64,
  /** Schlüssel freier Schriftfeldwerte: `custom.<key>`. */
  fieldKeyPattern: '^[a-zA-Z][a-zA-Z0-9_]{0,39}$',
} as const;

/**
 * Seite. Der Seitenbaum wird abgeleitet: gruppiert nach Funktion (=) und Ort (+), sortiert nach `number`.
 * Kennzeichnung (z. B. `=A1+S1/3`) wird von rules/ formatiert, nicht gespeichert.
 */
export interface Page {
  readonly id: EntityId;
  readonly kind: PageKind;
  readonly functionNodeId: EntityId | null;
  readonly locationNodeId: EntityId | null;
  /** Seitennummer, eindeutig je (functionNodeId, locationNodeId). */
  readonly number: number;
  /** Seitenbeschreibung (erscheint im Schriftfeld). */
  readonly title: string;
  readonly format: PageFormatId;
  readonly orientation: PageOrientation;
  /** Rahmen/Schriftfeld-Vorlage oder `null` (ohne Rahmen). */
  readonly templateId: EntityId | null;
  /** Raster in 1/100 mm; `null` = Projekteinstellung. */
  readonly gridSize: Coord | null;
  /** Seitenspezifische Schriftfeldwerte, Schlüssel ohne `custom.`-Präfix (z. B. `{ drawnBy: 'LK' }`). */
  readonly fieldValues: Readonly<Record<string, string>>;
}

// ---------------------------------------------------------------------------
// Grafikobjekte auf Seiten
// ---------------------------------------------------------------------------

/** Gemeinsame Felder aller Seitenobjekte. */
export interface PageObjectBase {
  readonly id: EntityId;
  readonly pageId: EntityId;
  readonly layerId: EntityId;
  /** Reihenfolge innerhalb des Layers (aufsteigend gezeichnet), Ganzzahl, Lücken erlaubt. */
  readonly z: number;
}

export interface LineObject extends PageObjectBase {
  readonly kind: 'line';
  readonly start: Point;
  readonly end: Point;
  readonly stroke: StrokeStyle;
}

export interface PolylineObject extends PageObjectBase {
  readonly kind: 'polyline';
  /** Mindestens 2 Punkte, höchstens `PageObjectLimits.maxPolylinePoints`. */
  readonly points: readonly Point[];
  readonly closed: boolean;
  readonly stroke: StrokeStyle;
  /** Füllung nur bei `closed`; `null` = keine. */
  readonly fill: Color | null;
}

/** Achsparalleles Rechteck (gedrehte Rechtecke: Polylinie). */
export interface RectangleObject extends PageObjectBase {
  readonly kind: 'rectangle';
  /** Linke obere Ecke. */
  readonly origin: Point;
  /** Breite/Höhe > 0. */
  readonly width: Coord;
  readonly height: Coord;
  readonly stroke: StrokeStyle;
  readonly fill: Color | null;
}

export interface CircleObject extends PageObjectBase {
  readonly kind: 'circle';
  readonly center: Point;
  /** > 0 */
  readonly radius: Coord;
  readonly stroke: StrokeStyle;
  readonly fill: Color | null;
}

/** Kreisbogen. Winkelkonvention siehe geometry.ts (positiv = auf dem Bildschirm im Uhrzeigersinn). */
export interface ArcObject extends PageObjectBase {
  readonly kind: 'arc';
  readonly center: Point;
  readonly radius: Coord;
  /** 0 ≤ startAngle < 360000. */
  readonly startAngle: AngleMdeg;
  /** ≠ 0, |sweepAngle| < 360000 (Vollkreis = CircleObject). */
  readonly sweepAngle: AngleMdeg;
  readonly stroke: StrokeStyle;
}

export const TextHAligns = ['left', 'center', 'right'] as const;
export type TextHAlign = (typeof TextHAligns)[number];
export const TextVAligns = ['top', 'middle', 'baseline', 'bottom'] as const;
export type TextVAlign = (typeof TextVAligns)[number];

/**
 * Logische Schrift. Der Renderer bildet sie auf eine mitgelieferte OFL-Schrift ab (ADR 0007).
 * M1 kennt nur 'standard'.
 */
export const FontKeys = ['standard'] as const;
export type FontKey = (typeof FontKeys)[number];

export interface TextObject extends PageObjectBase {
  readonly kind: 'text';
  /** Einfügepunkt; Bedeutung über hAlign/vAlign. */
  readonly position: Point;
  /** Einzeilig oder mehrzeilig (`\n`), 1..maxTextLength Zeichen. */
  readonly content: string;
  /** Schrifthöhe (Versalhöhe) in 1/100 mm, z. B. 350 = 3,5 mm. */
  readonly height: Coord;
  readonly rotation: AngleMdeg;
  readonly hAlign: TextHAlign;
  readonly vAlign: TextVAlign;
  readonly font: FontKey;
  /** `null` = Layerfarbe. */
  readonly color: Color | null;
}

export const DimensionOrientations = ['aligned', 'horizontal', 'vertical'] as const;
export type DimensionOrientation = (typeof DimensionOrientations)[number];

/** Lineare Bemaßung. Der Maßwert wird berechnet (mm), nur `textOverride` wird gespeichert. */
export interface DimensionObject extends PageObjectBase {
  readonly kind: 'dimension';
  readonly start: Point;
  readonly end: Point;
  readonly orientation: DimensionOrientation;
  /** Vorzeichenbehafteter Abstand der Maßlinie von der Messstrecke in 1/100 mm. */
  readonly offset: Coord;
  /** Nachkommastellen des Maßwerts in mm (0..2). */
  readonly decimals: number;
  /** Ersetzt den berechneten Wert, wenn nicht `null`. */
  readonly textOverride: string | null;
  readonly textHeight: Coord;
  readonly stroke: StrokeStyle;
}

/** Alle Seitenobjekte. Ab M2 mit Symbolinstanz; M3 ergänzt Leitungen, nie umbenennen. */
export type PageObject =
  | LineObject
  | PolylineObject
  | RectangleObject
  | CircleObject
  | ArcObject
  | TextObject
  | DimensionObject
  | SymbolInstanceObject
  | WireObject
  | JunctionObject
  | PotentialConnectorObject
  | ContinuationObject
  | CableDefinitionObject
  | CabinetViewObject
  | ImageObject;

export type PageObjectKind = PageObject['kind'];

export const PageObjectKinds = [
  'line',
  'polyline',
  'rectangle',
  'circle',
  'arc',
  'text',
  'dimension',
  'symbol',
  ...WiringPageObjectKinds,
  ...TerminalCablePageObjectKinds,
  ...CabinetPageObjectKinds,
  'image',
] as const satisfies readonly PageObjectKind[];

export const PageObjectLimits = {
  maxPolylinePoints: 10_000,
  maxTextLength: 2_000,
  minTextHeight: 50,
  maxTextHeight: 10_000,
  maxLineWidth: 1_000,
  maxObjectsPerPage: 100_000,
} as const;

// ---------------------------------------------------------------------------
// Projekt-Einstellungen und -Eigenschaften
// ---------------------------------------------------------------------------

/** Projektweite Einstellungen (genau ein Datensatz). */
export interface ProjectSettings extends QualitySettingsExtension {
  readonly designationStyle: DesignationStyle;
  readonly defaultPageFormat: PageFormatId;
  readonly defaultPageOrientation: PageOrientation;
  readonly defaultTemplateId: EntityId | null;
  /** Standardraster in 1/100 mm. */
  readonly gridSize: Coord;
  readonly defaultTextHeight: Coord;
  /** Kennzeichnung (BMK), ab M2 (Migration 3). */
  readonly designation: DesignationSettings;
  /** Leitungen (Nummerierung, Vorgaben), ab M3 (Migration 4). */
  readonly wires: WireSettings;
  /** Querverweise (Kontaktspiegel, Unterbrechungsstellen, Potenzialverbinder), ab M4 (Migration 5). */
  readonly crossReferences: CrossReferenceSettings;
  /** Klemmenleisten (Nummerierung, Beschriftung, Endwinkel), ab M5 (Migration 6). */
  readonly terminals: TerminalSettings;
  /** Berichte (Format, Vorlage), ab M5 (Migration 6). */
  readonly reports: ReportSettings;
  /** Artikel (aktive Variante, Warnungen), ab M6 (Migration 7). */
  readonly articles: ArticleSettings;
  /** SPS (Adressschreibweise), ab M7 (Migration 8). */
  readonly plc: PlcSettings;
  /** Schaltschrankaufbau (Ersatzmaße, Abstände, Füllgrad, Längen), ab M8 (Migration 9). */
  readonly cabinet: CabinetSettings;
}

/** ID des Einstellungs-Singletons im ChangeSet. */
export const ProjectSettingsId = 'settings' as const;

export const DefaultProjectSettings: ProjectSettings = {
  designationStyle: 'repeatPrefix',
  defaultPageFormat: 'A3',
  defaultPageOrientation: 'landscape',
  defaultTemplateId: BuiltinIds.defaultTitleBlockTemplate,
  gridSize: 400,
  defaultTextHeight: 350,
  designation: DefaultDesignationSettings,
  wires: DefaultWireSettings,
  crossReferences: DefaultCrossReferenceSettings,
  terminals: DefaultTerminalSettings,
  reports: DefaultReportSettings,
  articles: DefaultArticleSettings,
  plc: DefaultPlcSettings,
  cabinet: DefaultCabinetSettings,
  ruleCheck: DefaultRuleCheckSettings,
  revisions: DefaultRevisionSettings,
  languages: DefaultLanguageSettings,
};

/** Rasterweiten, die die UI anbietet (1/100 mm). Andere Werte 10..5000 sind gültig. */
export const GridPresets = [100, 200, 250, 400, 500, 1_000] as const;

/**
 * Bekannte Projekteigenschaften (Schlüssel). Weitere Schlüssel sind erlaubt (`PropertyLimits.keyPattern`).
 * Name/Beschreibung bleiben in `ProjectInfo` (M0) und sind keine Properties.
 */
export const KnownProjectPropertyKeys = [
  'projectNumber',
  'customer',
  'customerAddress',
  'plantName',
  'author',
  'approvedBy',
  'company',
  'companyAddress',
] as const;

export const PropertyLimits = {
  keyPattern: '^[a-zA-Z][a-zA-Z0-9_]{0,39}$',
  valueMaxLength: 1_000,
  maxProperties: 256,
} as const;

/** Freie Projekteigenschaft (Schlüssel/Wert). `key` ist zugleich die ID im ChangeSet. */
export interface ProjectProperty {
  readonly key: string;
  readonly value: string;
}

// ---------------------------------------------------------------------------
// Schnappschuss (Laden, IPC, Tests)
// ---------------------------------------------------------------------------

/**
 * Vollständiger, serialisierbarer Dokumentinhalt einer Sitzung (ohne ProjectInfo aus M0).
 * Arrays sind nach ID sortiert, damit Schnappschüsse deterministisch vergleichbar sind.
 */
export interface DocumentSnapshot
  extends
    DeviceModelSnapshotExtension,
    WireModelSnapshotExtension,
    TerminalCableSnapshotExtension,
    ArticleSnapshotExtension,
    PlcSnapshotExtension,
    CabinetSnapshotExtension,
    QualitySnapshotExtension {
  /** Sitzung, aus der der Schnappschuss stammt. */
  readonly sessionId: string;
  /** Revision der Sitzung (zählt angewendete ChangeSets, beginnt bei 0 je Sitzung). */
  readonly revision: number;
  readonly settings: ProjectSettings;
  readonly properties: readonly ProjectProperty[];
  readonly structureNodes: readonly StructureNode[];
  readonly layers: readonly Layer[];
  readonly titleBlockTemplates: readonly TitleBlockTemplate[];
  readonly pages: readonly Page[];
  readonly pageObjects: readonly PageObject[];
}
