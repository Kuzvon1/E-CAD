import type { DocumentState } from './commands';
import type { Color, EntityId, PageObjectBase, StrokeStyle } from './document';
import type { ResolvedSymbolText } from './editing';
import type { EcadResult } from './errors';
import type { Box, Point } from './geometry';
import type { TextMetricsProvider } from './query';
import type { ConnectionDirection, SymbolDefinition, SymbolGraphic } from './symbol';

/**
 * Leitungen, Knoten, Potenzialverbinder, Unterbrechungsstellen und Potenzialdefinitionen (M3).
 * Entscheidungen: docs/adr/0018-leitungsmodell.md (Modell, Migration 4),
 * docs/adr/0019-netz-und-potenzialberechnung.md (Netz/Potenzial, Symbol-Ergänzungen),
 * docs/adr/0021-leitungsattribute-und-nummerierung.md (Attribute, Nummerierungsschema).
 *
 * Grundsätze:
 * - Eine Leitung (`WireObject`) ist ein Seitenobjekt mit ZWEI ANKERN (`WireEnd`) und inneren
 *   Knickpunkten. Wohin eine Leitung führt, steht ausdrücklich im Anker (Symbolanschluss, Knoten,
 *   Verbinder oder freies Ende) – Verbindungen werden NIE aus zufällig übereinanderliegender Geometrie
 *   abgeleitet. Die Endpunkte der Geometrie werden aus den Ankern berechnet (nicht gespeichert).
 * - Leitungen enden immer an einem Anker, nie mitten auf einer anderen Leitung. Ein Abzweig entsteht
 *   durch einen Knoten (`JunctionObject`): Der Befehl teilt die Leitung am Abzweigpunkt.
 * - Seitenübergreifende Verbindungen entstehen nur über Namen: Unterbrechungsstellen mit gleicher
 *   Bezeichnung und Potenzialverbinder mit gleicher Potenzialdefinition gehören zum selben Netz.
 * - Netze, Potenziale, Netzliste und Regelprüfung sind ABGELEITET (connectivity.ts, ruleCheck.ts) und
 *   werden nie gespeichert. Gespeichert werden nur Leitungen, Knoten, Verbinder, Potenzialdefinitionen
 *   und die Leitungsattribute (inkl. vergebener Leitungsnummern).
 *
 * Diese Typen werden in Aufgabe T1a (docs/plans/M3.md) in `PageObject`/`EntityTypeMap`/`DocumentState`
 * eingebaut (Integrationsliste in wireModel.ts).
 */

// ---------------------------------------------------------------------------
// Anker
// ---------------------------------------------------------------------------

/** Richtung, in der eine Leitung einen Punkt verlässt (Seitenachsen, nach Transformation). */
export type WireDirection = ConnectionDirection;

/**
 * Anker eines Leitungsendes.
 * - `connection`: Anschluss einer Symbolinstanz (`SymbolInstanceObject.id` + `SymbolConnectionPoint.id`).
 *   Mehrere Leitungen an einem Anschluss sind erlaubt (Doppelanschluss).
 * - `junction`: Knoten (`JunctionObject`), höchstens `JunctionLimits.maxWires` Leitungen.
 * - `connector`: Potenzialverbinder oder Unterbrechungsstelle (je ein Anschlusspunkt, beliebig viele Leitungen).
 * - `free`: offenes Ende an einem festen Punkt (Regelprüfung meldet `wire.openEnd`). Entsteht z. B.,
 *   wenn das verankerte Objekt gelöscht wird.
 *
 * Invarianten (core, beim Schreiben UND Laden): Ziel existiert, liegt auf derselben Seite wie die
 * Leitung und hat die passende Art; `connectionId` existiert in der Definition des Projektsymbols;
 * `from` und `to` sind nicht derselbe Anker. In der Datei stehen die Ziel-IDs zusätzlich als Spalten
 * `from_object_id`/`to_object_id` (Fremdschlüssel, Migration 4).
 */
export type WireEnd =
  | {
      readonly type: 'connection';
      readonly objectId: EntityId;
      readonly connectionId: string;
    }
  | { readonly type: 'junction'; readonly objectId: EntityId }
  | { readonly type: 'connector'; readonly objectId: EntityId }
  | { readonly type: 'free'; readonly point: Point };

export type WireEndType = WireEnd['type'];

// ---------------------------------------------------------------------------
// Leitungsattribute (ADR 0021)
// ---------------------------------------------------------------------------

/**
 * Aderfarben als Zwei-Buchstaben-Kürzel (öffentliche Kennzeichnung nach IEC 60757). Zweifarbige Adern
 * als Verkettung, z. B. `GNYE` (grün-gelb). Gültig: ein Kürzel oder zwei verschiedene Kürzel.
 */
export const WireColorCodes = [
  'BK',
  'BN',
  'RD',
  'OG',
  'YE',
  'GN',
  'BU',
  'VT',
  'GY',
  'WH',
  'PK',
  'GD',
  'TQ',
  'SR',
] as const;
export type WireColorCode = (typeof WireColorCodes)[number];

/** Gespeicherter Farbwert: ein Kürzel oder zwei verkettete Kürzel (z. B. `GNYE`). */
export type WireColor = string;

export const WireColorPattern = '^(?:BK|BN|RD|OG|YE|GN|BU|VT|GY|WH|PK|GD|TQ|SR){1,2}$';

/**
 * Bildschirm-/Druckfarbe je Kürzel, wenn die Ansicht „Leitungen in Aderfarbe“ aktiv ist (sonst
 * Layerfarbe). Bei zwei Kürzeln gilt das erste. Weiß wird dunkelgrau gezeichnet (sonst unsichtbar).
 */
export const WireColorDisplayValues: Readonly<Record<WireColorCode, Color>> = {
  BK: '#000000',
  BN: '#7a4a1e',
  RD: '#d01010',
  OG: '#e67e00',
  YE: '#c9a800',
  GN: '#138a36',
  BU: '#1f5fd1',
  VT: '#7b2fbf',
  GY: '#7f7f7f',
  WH: '#5a5a5a',
  PK: '#e0609a',
  GD: '#b8860b',
  TQ: '#119c9c',
  SR: '#8c8c8c',
};

/**
 * Leiterquerschnitt in 1/1000 mm² (Ganzzahl), z. B. 1,5 mm² = 1500, 0,75 mm² = 750.
 * Gültig 1..`WireLimits.maxCrossSection`. AWG-Anzeige ist eine spätere Darstellungsfrage.
 */
export type CrossSection = number;

/** Querschnitte, die die UI anbietet (1/1000 mm²). Andere Werte im gültigen Bereich sind erlaubt. */
export const WireCrossSectionPresets = [
  140, 250, 340, 500, 750, 1_000, 1_500, 2_500, 4_000, 6_000, 10_000, 16_000, 25_000, 35_000,
  50_000, 70_000, 95_000, 120_000, 150_000, 185_000, 240_000,
] as const;

/**
 * Herkunft der Leitungsnummer:
 * - `none`: keine Nummer (`number = ''`).
 * - `auto`: vom Befehl „Leitungen nummerieren“ vergeben; wird bei erneutem Nummerieren mit
 *   `overwrite: 'auto'` neu vergeben.
 * - `manual`: vom Anwender eingegeben; nur `overwrite: 'all'` ersetzt sie.
 */
export const WireNumberSources = ['none', 'auto', 'manual'] as const;
export type WireNumberSource = (typeof WireNumberSources)[number];

export interface WireAttributes {
  /** Leitungsnummer, '' = keine. Muster `WireLimits.numberPattern`. */
  readonly number: string;
  readonly numberSource: WireNumberSource;
  /** `null` = nicht festgelegt (Vorgabe aus Potenzial bzw. Projekteinstellung wird nur angezeigt, nicht gespeichert). */
  readonly crossSection: CrossSection | null;
  /** `null` = nicht festgelegt. Muster `WireColorPattern`. */
  readonly color: WireColor | null;
}

export const DefaultWireAttributes: WireAttributes = {
  number: '',
  numberSource: 'none',
  crossSection: null,
  color: null,
};

/** Lage der Leitungsbeschriftung (Nummer/Attribute) relativ zum automatisch berechneten Ankerpunkt. */
export interface WireLabelPlacement {
  readonly offset: Point;
  readonly visible: boolean;
}

// ---------------------------------------------------------------------------
// Seitenobjekte
// ---------------------------------------------------------------------------

/**
 * `auto`: Verschieben verankerter Objekte routet die Leitung neu (routing.ts).
 * `manual`: Knickpunkte bleiben; nur die Anschlusssegmente werden orthogonal nachgeführt („Gummiband“).
 * Jede manuelle Bearbeitung der Knickpunkte setzt `manual`.
 */
export const WireRoutingModes = ['auto', 'manual'] as const;
export type WireRoutingMode = (typeof WireRoutingModes)[number];

/**
 * Leitung (Seitenobjekt `wire`). Gezeichnete Geometrie = [Position(from), ...vertices, Position(to)].
 * Segmente sind im Regelfall waagerecht/senkrecht; schräge Segmente sind gültig (z. B. nach Import oder
 * bewusst gezeichnet), die Regelprüfung meldet sie als Hinweis (`wire.notOrthogonal`).
 * Aufeinanderfolgende gleiche Punkte sind ungültig; kollineare Zwischenpunkte entfernt der Befehl.
 */
export interface WireObject extends PageObjectBase {
  readonly kind: 'wire';
  readonly from: WireEnd;
  readonly to: WireEnd;
  /** Innere Knickpunkte (ohne Endpunkte), ganzzahlig, 0..`WireLimits.maxVertices`. */
  readonly vertices: readonly Point[];
  readonly routing: WireRoutingMode;
  readonly attributes: WireAttributes;
  /** Stil; Standard „ByLayer“ (Layer `wires`). Aderfarbe färbt nur in der Ansicht „in Aderfarbe“. */
  readonly stroke: StrokeStyle;
  /** `null` = Standardlage, sichtbar (wenn Nummer nicht leer). */
  readonly label: WireLabelPlacement | null;
  /** Kabelader, über die die Leitung geführt wird (M5, cables.ts). Fehlt = keine Ader. */
  readonly cableCoreId?: EntityId;
}

/**
 * Darstellung eines Knotens:
 * - `auto`: Punkt ab 3 Leitungen (T-Abzweig, Kreuzungsabzweig), sonst ohne Punkt.
 * - `dot`: immer Punkt.
 * - `plain`: nie Punkt (T-Abzweig ohne Punkt ist üblich; Kreuzungsabzweig ohne Punkt meldet die
 *   Regelprüfung als `junction.crossWithoutDot`, weil er mit einer Kreuzung verwechselt werden kann).
 */
export const JunctionStyles = ['auto', 'dot', 'plain'] as const;
export type JunctionStyle = (typeof JunctionStyles)[number];

/** Abgeleitete Knotenart nach Anzahl angeschlossener Leitungen (nicht gespeichert). */
export const JunctionKinds = ['isolated', 'end', 'bend', 'tee', 'cross'] as const;
export type JunctionKind = (typeof JunctionKinds)[number];

/** Knoten (Seitenobjekt `junction`): Verbindungspunkt mehrerer Leitungen. */
export interface JunctionObject extends PageObjectBase {
  readonly kind: 'junction';
  readonly position: Point;
  readonly style: JunctionStyle;
}

/**
 * Potenzialverbinder (Seitenobjekt `potentialConnector`): legt an seinem Anschlusspunkt eine
 * Potenzialdefinition fest. Alle Verbinder mit derselben Potenzialdefinition gehören projektweit zum
 * selben Netz (wie eine globale Netzbezeichnung). Zwei verschiedene Potenzialdefinitionen in einem Netz
 * sind ein Kurzschluss (`net.shortCircuit`).
 */
export interface PotentialConnectorObject extends PageObjectBase {
  readonly kind: 'potentialConnector';
  /** Anschlusspunkt (ganzzahlig, im Regelfall auf dem Seitenraster). */
  readonly position: Point;
  /** `PotentialDefinition.id`. */
  readonly potentialId: EntityId;
  /** Richtung, in der die Leitung den Verbinder verlässt; die Grafik zeigt in die Gegenrichtung. */
  readonly direction: WireDirection;
  /** Lage/Sichtbarkeit der Beschriftung (Potenzialname); `null` = Standardlage, sichtbar. */
  readonly label: WireLabelPlacement | null;
}

/**
 * Unterbrechungsstelle/Sprungmarke (Seitenobjekt `continuation`): Leitung geht an anderer Stelle
 * (meist auf einer anderen Seite) weiter. Alle Unterbrechungsstellen mit gleicher `name` (exakter
 * Vergleich nach Trimmen) gehören projektweit zum selben Netz. Eine Bezeichnung ohne Gegenstück meldet
 * die Regelprüfung (`continuation.unpaired`). Die Anzeige des Ziels (Querverweis „/3.2“) folgt in M4.
 */
export interface ContinuationObject extends PageObjectBase {
  readonly kind: 'continuation';
  readonly position: Point;
  /** Bezeichnung, z. B. `L1.1`, `24V`, `X3`. Muster `ConnectorLimits.namePattern`. */
  readonly name: string;
  readonly direction: WireDirection;
  readonly label: WireLabelPlacement | null;
}

export type ConnectorObject = PotentialConnectorObject | ContinuationObject;

/** Alle neuen Seitenobjektarten von M3 (nach Integration Teil von `PageObject`). */
export type WiringPageObject =
  WireObject | JunctionObject | PotentialConnectorObject | ContinuationObject;

export const WiringPageObjectKinds = [
  'wire',
  'junction',
  'potentialConnector',
  'continuation',
] as const satisfies readonly WiringPageObject['kind'][];

// ---------------------------------------------------------------------------
// Potenzialdefinitionen (Entität `potential`, Tabelle `potential`, Migration 4)
// ---------------------------------------------------------------------------

/**
 * Art eines Potenzials. Bestimmt Vorgaben (Aderfarbe, Kurzschlussbewertung) und die Grafik des
 * Potenzialverbinders. Nur ergänzen, nie umbenennen (steht in Projektdateien).
 */
export const PotentialTypes = [
  'L',
  'N',
  'PE',
  'PEN',
  'DCPlus',
  'DCMinus',
  'signal',
  'other',
] as const;
export type PotentialType = (typeof PotentialTypes)[number];

/** Projektweit eindeutig über `name` (Groß-/Kleinschreibung zählt, core prüft). */
export interface PotentialDefinition {
  readonly id: EntityId;
  /** z. B. `L1`, `N`, `PE`, `24V`, `0V`. Muster `PotentialLimits.namePattern`. */
  readonly name: string;
  readonly type: PotentialType;
  /** Freitext, z. B. `400 V AC 50 Hz`, `24 V DC`. */
  readonly voltage: string;
  readonly description: string;
  /** Vorgabe für neue Leitungen im Netz dieses Potenzials (Anzeige und Nummerierungsdialog), `null` = keine. */
  readonly defaultColor: WireColor | null;
  readonly defaultCrossSection: CrossSection | null;
}

/**
 * Vorlagen, die die UI beim ersten Potenzialverbinder anbietet (kein Automatismus: „Neu“ legt keine
 * Potenziale an). Farben als Vorschlag (übliche Praxis, z. B. PE grün-gelb, N blau), vom Anwender änderbar.
 */
export const PotentialPresets: readonly Omit<PotentialDefinition, 'id'>[] = [
  {
    name: 'L1',
    type: 'L',
    voltage: '',
    description: '',
    defaultColor: 'BK',
    defaultCrossSection: null,
  },
  {
    name: 'L2',
    type: 'L',
    voltage: '',
    description: '',
    defaultColor: 'BK',
    defaultCrossSection: null,
  },
  {
    name: 'L3',
    type: 'L',
    voltage: '',
    description: '',
    defaultColor: 'BK',
    defaultCrossSection: null,
  },
  {
    name: 'N',
    type: 'N',
    voltage: '',
    description: '',
    defaultColor: 'BU',
    defaultCrossSection: null,
  },
  {
    name: 'PE',
    type: 'PE',
    voltage: '',
    description: '',
    defaultColor: 'GNYE',
    defaultCrossSection: null,
  },
  {
    name: '24V',
    type: 'DCPlus',
    voltage: '24 V DC',
    description: '',
    defaultColor: 'BU',
    defaultCrossSection: null,
  },
  {
    name: '0V',
    type: 'DCMinus',
    voltage: '0 V DC',
    description: '',
    defaultColor: 'BU',
    defaultCrossSection: null,
  },
];

// ---------------------------------------------------------------------------
// Grenzen
// ---------------------------------------------------------------------------

export const WireLimits = {
  maxVertices: 256,
  /** Leitungsnummer: druckbare Zeichen ohne Zeilenumbruch, höchstens 32. */
  numberPattern: '^[^\\n\\r\\t]{0,32}$',
  numberMaxLength: 32,
  /** 1000 mm². */
  maxCrossSection: 1_000_000,
  maxWiresPerPage: 50_000,
} as const;

export const JunctionLimits = {
  /** Höchstens eine Leitung je Richtung (orthogonal) → 4. Invariante beim Schreiben und Laden. */
  maxWires: 4,
  /** Punktradius der Darstellung (0,5 mm), Bildschirm und Druck gleich. */
  dotRadius: 50,
} as const;

export const ConnectorLimits = {
  /** Bezeichnung einer Unterbrechungsstelle (getrimmt, nicht leer). */
  namePattern: '^\\S(?:.{0,30}\\S)?$',
  nameMaxLength: 32,
} as const;

export const PotentialLimits = {
  namePattern: '^\\S(?:.{0,30}\\S)?$',
  nameMaxLength: 32,
  voltageMaxLength: 64,
  descriptionMaxLength: 200,
  maxPotentials: 1_000,
} as const;

// ---------------------------------------------------------------------------
// Projekteinstellungen (nach Integration: `ProjectSettings.wires`, Migration 4 trägt Standard ein)
// ---------------------------------------------------------------------------

/**
 * Leitungsnummerierung (ADR 0021).
 * - `mode`: `perNet` – alle Leitungen eines Netzes bekommen dieselbe Nummer (Standard);
 *   `perWire` – jede gezeichnete Leitung eine eigene.
 * - `template`: Platzhalter `{counter}` (Pflicht), `{pageNumber}`, `{page}` (Seitenkennzeichnung),
 *   `{column}` (Spalte der Feldeinteilung am Bezugspunkt), `{row}` (Zeile), `{potential}` (Name der
 *   Potenzialdefinition oder leer). Der Zähler läuft je unterschiedlichem Wert der übrigen Platzhalter
 *   (z. B. `{pageNumber}.{counter}` → je Seite ab `counterStart`). Format/Prüfung: rules/ (standards-expert).
 * - `potentialNets`: `potentialName` – Netze mit Potenzialdefinition bekommen deren Namen (z. B. `L1`,
 *   `PE`) statt einer Zählnummer; `template` – auch sie werden gezählt.
 * - `numberOnDraw`: neue Leitungen sofort nummerieren (Standard aus; Netze können beim Weiterzeichnen
 *   zusammenwachsen, deshalb ist ausdrückliches Nummerieren der Normalfall).
 */
export const WireNumberingModes = ['perNet', 'perWire'] as const;
export type WireNumberingMode = (typeof WireNumberingModes)[number];

export const WireNumberingPotentialModes = ['potentialName', 'template'] as const;
export type WireNumberingPotentialMode = (typeof WireNumberingPotentialModes)[number];

export const WireNumberTemplateTokens = [
  'counter',
  'pageNumber',
  'page',
  'column',
  'row',
  'potential',
] as const;
export type WireNumberTemplateToken = (typeof WireNumberTemplateTokens)[number];

export interface WireNumberingSettings {
  readonly mode: WireNumberingMode;
  /** 1..64 Zeichen, muss `{counter}` enthalten, nur bekannte Platzhalter. */
  readonly template: string;
  /** Startwert des Zählers, 0..999 999. */
  readonly counterStart: number;
  /** Mindeststellen (mit führenden Nullen), 0..6. */
  readonly counterDigits: number;
  readonly potentialNets: WireNumberingPotentialMode;
  readonly numberOnDraw: boolean;
}

export interface WireSettings {
  readonly numbering: WireNumberingSettings;
  /** Vorgaben für neue Leitungen (`null` = nicht festgelegt). */
  readonly defaultCrossSection: CrossSection | null;
  readonly defaultColor: WireColor | null;
  /** Darstellung neuer Knoten. */
  readonly junctionStyle: JunctionStyle;
  /** Routing-Modus neuer Leitungen. */
  readonly defaultRouting: WireRoutingMode;
  /** Leitungsnummern an der Leitung anzeigen (Layer `wireLabels` bleibt zusätzlich schaltbar). */
  readonly showWireNumbers: boolean;
}

export const DefaultWireSettings: WireSettings = {
  numbering: {
    mode: 'perNet',
    template: '{counter}',
    counterStart: 1,
    counterDigits: 0,
    potentialNets: 'potentialName',
    numberOnDraw: false,
  },
  defaultCrossSection: null,
  defaultColor: null,
  junctionStyle: 'auto',
  defaultRouting: 'auto',
  showWireNumbers: true,
};

// ---------------------------------------------------------------------------
// Symbol-Ergänzung: elektrische Bedeutung von Anschlüssen (ADR 0019)
// ---------------------------------------------------------------------------

/**
 * Optionale Felder der `SymbolDefinition` (symbol.ts, additiv, `formatVersion` bleibt 1):
 * - `bridgedConnections`: Gruppen von Anschluss-IDs, die im Symbol GALVANISCH verbunden sind
 *   (gleiches Netz), z. B. beide Seiten einer Durchgangsklemme. Jede ID höchstens in einer Gruppe,
 *   Gruppen mit ≥ 2 IDs.
 * - `potentialPaths`: Paare von Anschluss-IDs, über die ein POTENZIAL weitergegeben wird, die Netze
 *   aber getrennt bleiben (Schaltglieder, Sicherungen, Überlastauslöser), z. B. `[['c1','c2']]`.
 *   Jedes Paar ist GERICHTET: `[Quelle, Ziel]`; ein Potenzial geht nur von Quelle nach Ziel
 *   (Standard: oben `up` → unten `down`, ADR 0019 Nachtrag M3).
 * Fehlen die Felder, leitet rules/ Standardwerte aus der Funktion ab (`ResolveBridgedConnections`,
 * `ResolvePotentialPaths`). Auswertungen nutzen NUR diese beiden Funktionen, nie die Felder direkt.
 */
export interface SymbolConnectivityFields {
  readonly bridgedConnections?: readonly (readonly string[])[];
  readonly potentialPaths?: readonly (readonly [string, string])[];
  /**
   * M14 (ADR 0090): Kontaktart je Durchgang, z. B. Wahlschalter mit Öffner und Schließer. Nur zusammen mit
   * ausdrücklichem `potentialPaths`, gleiche Länge und Reihenfolge. Fehlt = Kontaktart des Symbols für alle.
   */
  readonly pathContactKinds?: readonly ('NO' | 'NC')[];
}

/** rules/: galvanisch verbundene Anschlussgruppen (Feld oder Standard je Funktion, z. B. Klemmen). */
export type ResolveBridgedConnections = (
  definition: SymbolDefinition,
) => readonly (readonly string[])[];

/**
 * rules/: Potenzialdurchgänge (Feld oder Standard je Funktion). Standard für Schaltglieder,
 * Schutzorgane und Überlastauslöser: Anschlüsse mit Richtung `up` und `down` auf gleicher x-Position
 * bilden ein Paar (Zeichenregel „Strom von oben nach unten“); Wechsler: gemeinsamer Anschluss mit beiden
 * anderen. Spulen, Motoren, Leuchten, Umformer usw. geben kein Potenzial weiter.
 */
export type ResolvePotentialPaths = (
  definition: SymbolDefinition,
) => readonly (readonly [string, string])[];

// ---------------------------------------------------------------------------
// Aufgelöste Geometrie (eine Stelle für Hüllkörper, Hit-Test, Fang, Routing und Zeichnen)
// ---------------------------------------------------------------------------

/** Ergebnis von core `layoutWire(state, wire)`. */
export interface WireLayout {
  /** [start, ...vertices, end], ganzzahlig. */
  readonly points: readonly Point[];
  /** Richtung, in der die Leitung ihre Enden verlässt (aus dem Anker; `null` bei freiem Ende ohne Segment). */
  readonly startDirection: WireDirection | null;
  readonly endDirection: WireDirection | null;
  /**
   * Bezugspunkt der Beschriftung: Mitte des längsten Segments (bei Gleichstand das erste), Text über
   * waagerechten bzw. links neben senkrechten Segmenten; plus `label.offset`. `null` ohne sichtbare Nummer.
   */
  readonly label: {
    readonly position: Point;
    readonly rotation: 0 | 90_000;
    readonly text: string;
  } | null;
  /** Hüllkörper inkl. halber Linienbreite und Beschriftung. */
  readonly bounds: Box;
}

/** Ergebnis von core `layoutJunction(state, junction)`. */
export interface JunctionLayout {
  readonly position: Point;
  readonly kind: JunctionKind;
  readonly wireCount: number;
  readonly drawDot: boolean;
  readonly bounds: Box;
}

/**
 * Ergebnis von core `layoutConnector(state, connector, metrics)`. Die Grafik der Verbinder ist fest in
 * core definiert (eigene Gestaltung, nicht aus einer Bibliothek; Potenzialverbinder je `PotentialType`,
 * Unterbrechungsstelle als Pfeil), damit Bildschirm, SVG-Golden und PDF identisch zeichnen.
 */
export interface ConnectorLayout {
  /** Grafik in Seitenkoordinaten (ganzzahlig). */
  readonly graphics: readonly SymbolGraphic[];
  /** Beschriftung (Potenzialname bzw. Bezeichnung), Layer `instance`. */
  readonly texts: readonly ResolvedSymbolText[];
  /** Anschlusspunkt (= `position`). */
  readonly connection: Point;
  readonly direction: WireDirection;
  readonly bounds: Box;
}

/** Position eines Ankers in Seitenkoordinaten oder `null`, wenn das Ziel fehlt (nur in ungültigen Zuständen). */
export type GetWireEndPosition = (state: DocumentState, end: WireEnd) => Point | null;
export type LayoutWire = (state: DocumentState, wire: WireObject) => WireLayout;
export type LayoutJunction = (state: DocumentState, junction: JunctionObject) => JunctionLayout;
export type LayoutConnector = (
  state: DocumentState,
  connector: ConnectorObject,
  metrics: TextMetricsProvider,
) => ConnectorLayout;

/** Anschlüsse eines Seitenobjekts für Fang und Leitungswerkzeug (Symbolanschlüsse, Knoten, Verbinder). */
export interface WireAnchorCandidate {
  readonly end: Exclude<WireEnd, { readonly type: 'free' }>;
  readonly position: Point;
  /** Bevorzugte Abgangsrichtung (Symbolanschluss/Verbinder) oder `null` (Knoten: frei). */
  readonly direction: WireDirection | null;
}

/** core: alle Anker eines Objekts (leer für Grafik/Text/Leitung). */
export type GetAnchorCandidates = (
  state: DocumentState,
  objectId: EntityId,
) => readonly WireAnchorCandidate[];

// ---------------------------------------------------------------------------
// rules/ (standards-expert): Nummernvorlage
// ---------------------------------------------------------------------------

/** Werte der Platzhalter für eine Nummer (`counter` bereits als Zahl, Stellen formatiert rules/). */
export interface WireNumberTokenValues {
  readonly counter: number;
  readonly pageNumber: string;
  readonly page: string;
  readonly column: string;
  readonly row: string;
  readonly potential: string;
}

/**
 * Prüft eine Vorlage: 1..64 Zeichen, genau bekannte Platzhalter in geschweiften Klammern, `{counter}`
 * genau einmal, Ergebnis kann `WireLimits.numberPattern` erfüllen. Fehler → `VALIDATION_FAILED` mit
 * `params.reason` (i18n Gruppe rules, Untergruppe wireNumber).
 */
export type ValidateWireNumberTemplate = (template: string) => EcadResult<void>;

/** Setzt die Werte ein; `counter` mit `counterDigits` Mindeststellen. Rein. */
export type FormatWireNumber = (
  settings: WireNumberingSettings,
  values: WireNumberTokenValues,
) => string;

/**
 * Schlüssel der Zählergruppe: die Vorlage mit allen Platzhaltern außer `{counter}` eingesetzt
 * (der Zähler läuft je Gruppe, ADR 0021). Rein.
 */
export type WireNumberGroupKey = (
  settings: WireNumberingSettings,
  values: Omit<WireNumberTokenValues, 'counter'>,
) => string;
