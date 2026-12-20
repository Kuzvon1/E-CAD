import type { ChangeSet } from './changes';
import type { DocumentState } from './commands';
import type { EntityId, FontKey, PageObject, TextHAlign, TextVAlign } from './document';
import type { Box, Coord, Point, Vec2 } from './geometry';
import { WireModelSnapKinds } from './wireModel';

/**
 * Räumliche Abfragen: Auswahl, Fang, Culling (docs/adr/0011-spatial-index.md).
 * Eigene R-Baum-Implementierung in core (keine Fremdbibliothek, core bleibt abhängigkeitsfrei).
 */

/** Dynamischer räumlicher Index über Hüllkörpern. `T` ist der Schlüssel (meist EntityId). */
export interface SpatialIndex<T> {
  insert(key: T, box: Box): void;
  /** Entfernt den Schlüssel; unbekannter Schlüssel → false. */
  remove(key: T): boolean;
  /** Ersetzt den Hüllkörper (remove + insert). */
  update(key: T, box: Box): void;
  /** Alle Schlüssel, deren Hüllkörper `box` schneidet oder berührt. Reihenfolge unbestimmt. */
  search(box: Box): T[];
  /** Ersetzt den Inhalt per Massenaufbau (schneller als Einzel-Insert, z. B. beim Laden). */
  load(entries: readonly { readonly key: T; readonly box: Box }[]): void;
  clear(): void;
  readonly size: number;
}

export type SpatialIndexFactory = <T>(options?: {
  readonly maxEntries?: number;
}) => SpatialIndex<T>;

/**
 * Textmaße. core nutzt eine deterministische Näherung (feste Zeichenbreite je Schrift), damit
 * Hüllkörper, Auswahl und Golden-Tests ohne DOM und ohne installierte Schriften reproduzierbar sind.
 */
export interface TextMetricsProvider {
  /** Breite einer Zeile in 1/100 mm bei Schrifthöhe `height`. */
  measureLine(text: string, height: Coord, font: FontKey): number;
  /** Zeilenabstand (Grundlinie zu Grundlinie) als Faktor der Schrifthöhe. */
  readonly lineSpacing: number;
}

/** Lage eines Textblocks (für Hüllkörper und Zeichnen identisch berechnet). */
export interface TextLayout {
  /** Grundlinien-Startpunkt je Zeile (vor Drehung um `TextObject.position`). */
  readonly lines: readonly {
    readonly text: string;
    readonly origin: Vec2;
    readonly width: number;
  }[];
  /** Gedrehter Hüllkörper. */
  readonly bounds: Box;
  readonly hAlign: TextHAlign;
  readonly vAlign: TextVAlign;
}

export const SelectionModes = ['intersect', 'inside'] as const;
/** `inside`: vollständig im Rahmen (Ziehen links→rechts); `intersect`: berührt (rechts→links). */
export type SelectionMode = (typeof SelectionModes)[number];

/** Treffer einer Punktabfrage, oberstes (zuletzt gezeichnetes) Objekt zuerst. */
export interface HitResult {
  readonly objectId: EntityId;
  /** Abstand zur Geometrie in 1/100 mm. */
  readonly distance: number;
}

export const SnapKinds = [
  'grid',
  'endpoint',
  'midpoint',
  'center',
  'quadrant',
  'connection',
  ...WireModelSnapKinds,
] as const;
export type SnapKind = (typeof SnapKinds)[number];

export interface SnapOptions {
  /** Aktive Fangarten (Reihenfolge = Priorität bei gleichem Abstand). */
  readonly kinds: readonly SnapKind[];
  /** Fangradius in 1/100 mm (aus Pixeln und Zoom berechnet vom Aufrufer). */
  readonly tolerance: number;
  readonly gridSize: Coord;
  /** Objekte, die nicht gefangen werden (z. B. gerade bewegte). */
  readonly excludeIds?: ReadonlySet<EntityId> | undefined;
}

export interface SnapResult {
  /** Gefangener Punkt (ganzzahlig) oder Eingabepunkt gerundet, wenn nichts gefangen wurde. */
  readonly point: Point;
  readonly kind: SnapKind | null;
  readonly sourceId: EntityId | null;
}

/**
 * Abfragen auf einer Seite. Implementierung in core (`createPageQueries`), hält je Seite einen
 * SpatialIndex aktuell (inkrementell über `StateChangedEvent.delta`). Gesperrte und unsichtbare
 * Layer werden bei hitTest/selectInBox/snap ausgelassen, bei `visibleObjects` nur unsichtbare.
 */
export interface PageQueries {
  /** Hüllkörper eines Objekts (inkl. halber Linienbreite, Text über TextMetricsProvider). */
  getBounds(object: PageObject): Box;
  /** Objekte im Bereich, in Zeichenreihenfolge (für Culling im Renderer). */
  visibleObjects(pageId: EntityId, viewBox: Box): readonly EntityId[];
  hitTest(pageId: EntityId, point: Vec2, tolerance: number): readonly HitResult[];
  selectInBox(pageId: EntityId, box: Box, mode: SelectionMode): readonly EntityId[];
  snap(pageId: EntityId, point: Vec2, options: SnapOptions): SnapResult;
  /**
   * Auf neuen Zustand bringen (aufgerufen vom Editor-Listener).
   * `delta = null` (Reset/Laden): alle Seitenindizes verwerfen, Neuaufbau lazy beim nächsten Zugriff.
   * Sonst inkrementell; Änderungen, die viele Hüllkörper betreffen (Layer-Linienbreite, ab M2 auch
   * Projektsymbol-Definition oder Kennzeichen-Einstellungen), verwerfen die betroffenen Indizes.
   */
  update(state: DocumentState, delta: ChangeSet | null): void;
}
