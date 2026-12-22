import type { CabinetPartRef, CabinetPlacementTarget, CabinetViewObject } from './cabinet';
import type { DocumentState } from './commands';
import type { ConnectionEndpoint, DerivedConnectionModel } from './connections';
import type { EntityId, TextHAlign, TextVAlign } from './document';
import type { Box, Coord, Point } from './geometry';
import type { Language } from './project';
import type { TextMetricsProvider } from './query';
import type { SymbolRotation } from './symbol';
import type { CrossSection, WireColor } from './wiring';

/**
 * Schaltschrankaufbau 2D (M8): ABGELEITETE Daten. Nichts davon wird gespeichert. Entscheidungen:
 * docs/adr/0046 (Maße), 0047 (Ansicht), 0048 (Prüfungen), 0049 (Verdrahtungsliste, Längen, Füllgrad).
 * Umsetzung in packages/core/src/cabinet. Alles rein, deterministisch, in ganzen 1/100 mm.
 */

// ---------------------------------------------------------------------------
// Bauteilmaße (ADR 0046)
// ---------------------------------------------------------------------------

export type CabinetSizeAxis = 'width' | 'height' | 'depth';

export interface CabinetDeviceSize {
  /** Mit Ersatzmaßen aufgefüllt, immer > 0. */
  readonly width: Coord;
  readonly height: Coord;
  /** `null` = unbekannt (es gibt kein Ersatzmaß für die Tiefe). */
  readonly depth: Coord | null;
  /** Achsen ohne Maß im Artikel. `width`/`height` darin = Ersatzmaß verwendet. */
  readonly missing: readonly CabinetSizeAxis[];
  /** Nur Klemmenleisten: Abschnitt je Eintrag in Leistenreihenfolge, `start` ab linker Leistenkante. */
  readonly entries: readonly {
    readonly entryId: EntityId;
    readonly start: Coord;
    readonly width: Coord;
    readonly widthMissing: boolean;
  }[];
}

/**
 * cabinet/ `resolveCabinetDeviceSize`:
 * - Betriebsmittel (auch SPS-Baugruppe, Steckverbinder): Hauptartikel = erste wirksame eigene Zuordnung nach
 *   `sortIndex` (Variantenregel wie `ResolveArticleUsages`). Breite = Artikelbreite × Menge, aufgerundet auf
 *   ganze Stück. Fehlende Werte werden NICHT aus dem zweiten Artikel oder Zubehör geholt.
 * - Klemmenleiste: Breite = Summe der Einträge; Höhe und Tiefe = größter bekannter Wert der Einträge. Fehlt
 *   einer KLEMME die Höhe oder Tiefe, steht die Achse in `missing`; die Höhe ist dann mindestens das
 *   Ersatzmaß, die Tiefe der größte bekannte Wert. Zubehör ohne Höhe oder Tiefe zählt nicht.
 *   Breite je Eintrag: Artikel des Eintrags (eigen oder über den Klemmentyp), sonst `TerminalType.width`,
 *   sonst Ersatzbreite. Leere Leiste: Ersatzbreite einer Klemme.
 */
export type ResolveCabinetDeviceSize = (
  state: DocumentState,
  deviceId: EntityId,
) => CabinetDeviceSize;

// ---------------------------------------------------------------------------
// Aufbau und Befunde (ADR 0048)
// ---------------------------------------------------------------------------

export interface CabinetItem {
  readonly placementId: EntityId;
  readonly deviceId: EntityId;
  readonly surfaceId: EntityId;
  readonly railId: EntityId | null;
  /** Lage auf der Fläche, bereits gedreht. */
  readonly box: Box;
  readonly rotation: SymbolRotation;
  readonly size: CabinetDeviceSize;
}

export interface CabinetRailUsage {
  readonly railId: EntityId;
  readonly usedLength: Coord;
  /** Schienenlänge − belegte Länge (nie negativ). */
  readonly freeLength: Coord;
  readonly largestGap: Coord;
}

/**
 * Befunde. Schwere = Standard-Schwere der gleichnamigen Regel `cabinet.<code>` (cabinetModel.ts); beruht eine
 * Überlappung auf einem Ersatzmaß, ist sie nur `warning`.
 */
export const CabinetIssueCodes = [
  'overlap',
  'outsideSurface',
  'beyondRail',
  'clearance',
  'depthExceeded',
  'sizeMissing',
  'notPlaced',
  'locationMismatch',
  'ductOverlap',
  'plcSlotOrder',
] as const;
export type CabinetIssueCode = (typeof CabinetIssueCodes)[number];

export interface CabinetIssue {
  readonly code: CabinetIssueCode;
  readonly severity: 'error' | 'warning' | 'info';
  readonly cabinetId: EntityId;
  /** `null` nur bei `notPlaced`. */
  readonly surfaceId: EntityId | null;
  /** Beteiligte Teile, nach (Art, ID) sortiert; leer nur bei `notPlaced`. */
  readonly parts: readonly CabinetPartRef[];
  /** Beteiligte Betriebsmittel. */
  readonly deviceIds: readonly EntityId[];
  /** Bei Überlappung und Abstand: betroffener Bereich zum Markieren. */
  readonly area: Box | null;
  /** Zahlen in 1/100 mm, z. B. `{ missing: 1000, actual: 400 }`. */
  readonly params: Readonly<Record<string, string | number>>;
}

export interface CabinetLayoutModel {
  readonly revision: number;
  /** Nach (Schrankname natürlich, Fläche, oben, links, ID). */
  readonly items: readonly CabinetItem[];
  readonly itemByDevice: ReadonlyMap<EntityId, CabinetItem>;
  /** Betriebsmittel je Schrank, die nach dem Ort hineingehören, aber keine Platzierung haben. */
  readonly unplaced: ReadonlyMap<EntityId, readonly EntityId[]>;
  readonly rails: ReadonlyMap<EntityId, CabinetRailUsage>;
  readonly issues: readonly CabinetIssue[];
}

/**
 * cabinet/ `computeCabinetLayout`. Überlappt gilt, was sich in beiden Achsen um mehr als `collisionTolerance`
 * überdeckt; Berührung ist erlaubt. Geprüft wird je Fläche: Bauteil gegen Bauteil, Kanal und fremde Schiene;
 * Schiene gegen Schiene und Kanal (`overlap`); Kanal gegen Kanal (`ductOverlap`). `clearance` nur, wenn sich
 * das Paar nicht überlappt: Das um die Mindestabstände vergrößerte Rechteck des einen trifft Bauteil oder Kanal.
 */
export type ComputeCabinetLayout = (state: DocumentState) => CabinetLayoutModel;

/**
 * cabinet/ `checkCabinetPlacement`: Lage und Befunde, als wären die Betriebsmittel schon so platziert. Dieselbe
 * Rechnung wie `ComputeCabinetLayout`, für die Vorschau beim Ziehen.
 */
export type CheckCabinetPlacement = (
  state: DocumentState,
  deviceIds: readonly EntityId[],
  target: Exclude<CabinetPlacementTarget, { readonly type: 'notMounted' }>,
) => { readonly items: readonly CabinetItem[]; readonly issues: readonly CabinetIssue[] };

/** cabinet/ `findRailGap`: Beginn der ersten Lücke ≥ `length`; `null` = kein Platz. */
export type FindRailGap = (
  railLength: Coord,
  occupied: readonly { readonly start: Coord; readonly end: Coord }[],
  length: Coord,
) => Coord | null;

/**
 * cabinet/ `findCabinetOfDevice`: Schrank, in den ein Betriebsmittel nach seinem Ort gehört: der Schrank am
 * eigenen Ort, sonst am nächsten übergeordneten. Kabel → `null`. Alles ohne Treffer ist Feldgerät.
 */
export type FindCabinetOfDevice = (state: DocumentState, deviceId: EntityId) => EntityId | null;

export const CabinetPerformanceBudget = {
  /** `computeCabinetLayout`: 1 Schrank, 500 Bauteile, 60 Kanäle, 30 Schienen. */
  layoutMs: 50,
  /** `computeCabinetWiring`: derselbe Schrank, 5 000 Verbindungen, Verbindungen schon berechnet. */
  wiringMs: 400,
} as const;

// ---------------------------------------------------------------------------
// Leitungswege (reine Geometrie, ADR 0049)
// ---------------------------------------------------------------------------

export interface DuctGeometry {
  readonly id: EntityId;
  readonly orientation: 'horizontal' | 'vertical';
  readonly box: Box;
}

/**
 * Anfang oder Ende eines Wegs. `access`: `vertical` = Anschluss nur nach oben/unten (Bauteil ungedreht),
 * `horizontal` = nur nach links/rechts (um 90°/270° gedreht), `any` = nächster Kanal.
 */
export interface DuctRouteEnd {
  readonly point: Point;
  readonly access: 'vertical' | 'horizontal' | 'any';
}

export interface DuctRoute {
  /** Weglänge ohne Zuschläge. */
  readonly length: Coord;
  /** Durchfahrene Kanäle in Wegreihenfolge, nur mit Strecke > 0. `from`/`to` längs der Kanalachse. */
  readonly segments: readonly {
    readonly ductId: EntityId;
    readonly from: Coord;
    readonly to: Coord;
  }[];
}

/**
 * cabinet/ `createDuctNetwork`: kürzester Weg durch die Kanäle einer Fläche.
 * - Kanäle sind verbunden, wenn sich ihre Rechtecke berühren oder überdecken. Übergang: nächste Punkte der
 *   beiden Achsen (bei parallelem Überdecken die Mitte des gemeinsamen Stücks), Länge = |Δx| + |Δy|.
 * - Zugang `vertical`/`horizontal`: je Richtung der nächste Kanal, dessen Ausdehnung quer zur Richtung den Punkt
 *   enthält; `any`: der Kanal mit der kürzesten Strecke. Strecke zum nächsten Punkt der Achse = |Δx| + |Δy|.
 * - Gleich lang: weniger Kanäle, dann die kleinere Folge der Kanalnummern (Kanäle sortiert nach oben, links, ID).
 * - `null` = kein Weg durch Kanäle.
 */
export interface DuctNetwork {
  route(from: DuctRouteEnd, to: DuctRouteEnd): DuctRoute | null;
}
export type CreateDuctNetwork = (ducts: readonly DuctGeometry[]) => DuctNetwork;

/** cabinet/ `wireOuterDiameter`: kleinster Eintrag ≥ Querschnitt; `null` = kein Querschnitt oder zu groß. */
export type ResolveWireOuterDiameter = (
  crossSection: CrossSection | null,
  table: readonly { readonly crossSection: CrossSection; readonly diameter: Coord }[],
) => Coord | null;

// ---------------------------------------------------------------------------
// Verdrahtungsliste und Füllgrad (ADR 0049)
// ---------------------------------------------------------------------------

/**
 * Art einer Zeile:
 * - `wire`: gezeichnete Verbindung zwischen zwei Anschlüssen des Schranks.
 * - `potentialLink`: vorgeschlagene Verbindung zwischen zwei Anschlüssen am selben Potenzial.
 * - `potential`: Anschluss an ein Potenzial ohne zweiten Anschluss im Schrank (Einspeisung) bzw. `asDrawn`.
 * - `external`: das andere Ende liegt nicht in diesem Schrank und läuft über kein Kabel.
 */
export const CabinetWireKinds = ['wire', 'potentialLink', 'potential', 'external'] as const;
export type CabinetWireKind = (typeof CabinetWireKinds)[number];

/** `estimated`: Länge geschätzt. `notPlaced`: ein Ende gehört in den Schrank, ist aber nicht platziert. */
export type CabinetWireLengthStatus = 'estimated' | 'notPlaced' | 'notApplicable';

export interface CabinetWire {
  readonly kind: CabinetWireKind;
  /** Anschluss im Schrank, der in Montagereihenfolge zuerst kommt. */
  readonly from: ConnectionEndpoint;
  readonly to: ConnectionEndpoint;
  /**
   * Zugrunde liegende Verbindungen (`DerivedConnection.index`); bei `potentialLink` mindestens zwei. Bei der
   * Potenzialkette steht jede gezeichnete Verbindung zum Potenzial in mindestens einer Zeile.
   */
  readonly connectionIndices: readonly number[];
  /** Bei `potentialLink` und `potential`. */
  readonly potentialId: EntityId | null;
  readonly number: string;
  /** Gezeichnete Nummern zugrunde liegender Verbindungen, die in keiner Zeile als `number` stehen. */
  readonly otherNumbers: readonly string[];
  readonly color: WireColor | null;
  readonly crossSection: CrossSection | null;
  readonly lengthStatus: CabinetWireLengthStatus;
  /**
   * GESCHÄTZTE Länge in 1/100 mm mit Zuschlägen, aufgerundet auf volle 10 mm; `null`, wenn nicht `estimated`.
   */
  readonly estimatedLength: Coord | null;
  /** Durchfahrene Kanäle in Reihenfolge; leer = direkt oder unbekannt. */
  readonly ductIds: readonly EntityId[];
  /** Weg führt über den Übergang auf eine andere Fläche. */
  readonly crossesSurface: boolean;
}

export interface CabinetDuctFill {
  readonly ductId: EntityId;
  /** Leitungen, die den Kanal irgendwo durchlaufen. */
  readonly wireCount: number;
  /** Leitungen ohne bekannten Außendurchmesser; sie fehlen im Füllgrad. */
  readonly unknownDiameterCount: number;
  /** Summe der Leitungsquerschnitte (Kreisfläche außen) an der vollsten Stelle, in (1/100 mm)². */
  readonly maxArea: number;
  /** `maxArea` / Kanalquerschnitt in 1/1000, kaufmännisch gerundet. */
  readonly fillPermille: number;
  readonly limitPercent: number;
  /** Exakt gerechnet: `maxArea` × 100 > Kanalquerschnitt × `limitPercent`. */
  readonly exceeded: boolean;
}

export interface CabinetWiringModel {
  readonly revision: number;
  readonly cabinets: ReadonlyMap<
    EntityId,
    {
      /** In Montagereihenfolge nach `from`, dann `to`. */
      readonly wires: readonly CabinetWire[];
      /** Alle Kanäle des Schranks nach (Fläche, oben, links, ID). */
      readonly ducts: readonly CabinetDuctFill[];
      /**
       * Leitungen im Schrank (`wire`, `potentialLink`) ohne Weg, weil ein Ende nicht platziert ist. Sie fehlen
       * in jedem Füllgrad. Leitungen ohne Durchmesser: `CabinetDuctFill.unknownDiameterCount`.
       */
      readonly unroutedWireCount: number;
    }
  >;
}

/**
 * cabinet/ `computeCabinetWiring`. Montagereihenfolge der Anschlüsse: Fläche (`sortIndex`), oben → unten (Mitte
 * des Bauteils), links → rechts (Klemmen: Mitte der Klemme), Anschlusstext natürlich; nicht platzierte danach,
 * Enden außerhalb und Potenziale zuletzt.
 */
export type ComputeCabinetWiring = (
  state: DocumentState,
  connections: DerivedConnectionModel,
  layout: CabinetLayoutModel,
) => CabinetWiringModel;

// ---------------------------------------------------------------------------
// Ansicht (ADR 0047)
// ---------------------------------------------------------------------------

/** Zeichnerische Rolle; render bestimmt daraus Strich und Füllung. */
export const CabinetGraphicRoles = [
  'surface',
  'rail',
  'duct',
  'device',
  /** Gestrichelt: Ersatzmaß. */
  'deviceFallback',
  'stripEntry',
  'dimension',
  'label',
] as const;
export type CabinetGraphicRole = (typeof CabinetGraphicRoles)[number];

/** Grundformen in Blattkoordinaten (1/100 mm, ganzzahlig). */
export type CabinetGraphic =
  | {
      readonly kind: 'line';
      readonly role: CabinetGraphicRole;
      readonly start: Point;
      readonly end: Point;
    }
  | { readonly kind: 'rect'; readonly role: CabinetGraphicRole; readonly box: Box }
  /** Gefülltes Dreieck (Maßpfeil). */
  | {
      readonly kind: 'arrow';
      readonly role: CabinetGraphicRole;
      readonly points: readonly [Point, Point, Point];
    }
  | {
      readonly kind: 'text';
      readonly role: CabinetGraphicRole;
      readonly position: Point;
      readonly text: string;
      readonly height: Coord;
      /** Seitenkonvention: 270 000 = von unten nach oben lesbar. */
      readonly rotation: 0 | 270_000;
      readonly hAlign: TextHAlign;
      readonly vAlign: TextVAlign;
      /** Höchstbreite in Leserichtung (Stauchung), `null` = frei. */
      readonly maxWidth: Coord | null;
    };

export interface CabinetViewLayout {
  readonly graphics: readonly CabinetGraphic[];
  /** Mit Maßketten und Überschrift. */
  readonly bounds: Box;
  /** Nur die Fläche. */
  readonly surfaceBox: Box;
}

/**
 * cabinet/ `layoutCabinetView`: die EINE Stelle für Hüllkörper, Hit-Test, Zeichnen im Seiteneditor, im
 * Aufbaufenster und im PDF. Maßzahlen sind wirkliche Millimeter aus dem Modell, nie aus Blattkoordinaten
 * zurückgerechnet. Überschrift: Schrank, Fläche, Maßstab (`Schaltschrank S1 – Montageplatte  1:5`).
 */
export type LayoutCabinetView = (
  state: DocumentState,
  view: Pick<CabinetViewObject, 'surfaceId' | 'position' | 'scale' | 'dimensions'>,
  options: {
    readonly metrics: TextMetricsProvider;
    /** Dezimaltrennzeichen der Maßzahlen. */
    readonly language: Language;
    /** Schon berechneter Aufbau; fehlt = nur diese Fläche berechnen. */
    readonly layout?: CabinetLayoutModel | undefined;
  },
) => CabinetViewLayout;

/** cabinet/ `hitTestCabinetSurface`: Teile unter einem Punkt der Fläche, oberstes zuerst (Bauteil, Kanal, Schiene). */
export type HitTestCabinetSurface = (
  state: DocumentState,
  layout: CabinetLayoutModel,
  surfaceId: EntityId,
  point: Point,
  tolerance: Coord,
) => readonly CabinetPartRef[];
