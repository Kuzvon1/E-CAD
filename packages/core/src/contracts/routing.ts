import type { DocumentState } from './commands';
import type { EntityId } from './document';
import type { Box, Coord, Point } from './geometry';
import type { WireDirection } from './wiring';

/**
 * Orthogonales Auto-Routing für Leitungen (M3). Entscheidung: docs/adr/0024-auto-routing-und-leitungsbearbeitung.md.
 *
 * - Reine Geometrie in `packages/core/src/routing/` (eigene Implementierung, keine Fremdbibliothek):
 *   A*-Suche auf einem Raster-Gitter mit Knickstrafe, begrenzt auf einen Suchbereich um Start/Ziel;
 *   Ausweichlösung L-/Z-Form, wenn die Suche ihr Budget überschreitet.
 * - Kennt KEIN Dokumentmodell: Hindernisse und vorhandene Segmente werden übergeben. Die Brücke zum
 *   Zustand ist `BuildRouteRequest` (core, nutzt PageQueries/Layouts).
 * - Ergebnisse sind ganzzahlig, deterministisch (gleiche Eingabe → gleiche Punkte, Gleichstände nach
 *   fester Richtungsreihenfolge up, right, down, left) und ohne doppelte/kollineare Zwischenpunkte.
 */

export interface RouteEndpoint {
  readonly point: Point;
  /**
   * Abgangsrichtung, die das erste (bzw. letzte) Segment einhalten muss (Symbolanschluss, Verbinder);
   * `null` = frei (Knoten, freies Ende, Abzweig auf Leitung).
   */
  readonly direction: WireDirection | null;
}

/** Vorhandenes Leitungssegment: Kreuzen ist erlaubt (mit Strafe), kollineares Überdecken nicht. */
export interface RouteSegment {
  readonly a: Point;
  readonly b: Point;
}

export interface RouteOptions {
  /** Strafe je Knick in Rastereinheiten (Standard `RoutingDefaults.bendPenalty`). */
  readonly bendPenalty?: number;
  /** Strafe je Kreuzung einer vorhandenen Leitung in Rastereinheiten. */
  readonly crossingPenalty?: number;
  /** Abstand zu Hindernissen in 1/100 mm. */
  readonly clearance?: Coord;
  /** Höchstzahl expandierter Suchknoten, danach Ausweichlösung. */
  readonly maxSearchNodes?: number;
  /** Rand des Suchbereichs um die Box von Start/Ziel, in Rastereinheiten. */
  readonly searchMargin?: number;
}

export interface RouteRequest {
  readonly start: RouteEndpoint;
  readonly end: RouteEndpoint;
  /** Raster der Seite (1/100 mm); Knickpunkte liegen darauf, Endpunkte dürfen daneben liegen (Stummel). */
  readonly grid: Coord;
  /** Hüllkörper, die nicht durchquert werden (Symbolgrafik, Verbinder). Start/Ziel-Objekt ausnehmen. */
  readonly obstacles: readonly Box[];
  readonly existingSegments: readonly RouteSegment[];
  readonly options?: RouteOptions;
}

export const RouteStatuses = ['routed', 'fallback', 'direct'] as const;
/** `routed`: Suche erfolgreich; `fallback`: L-/Z-Form ohne Hindernisprüfung; `direct`: Start = Ziel-Achse. */
export type RouteStatus = (typeof RouteStatuses)[number];

export interface RouteResult {
  /** Vollständiger Linienzug [start, …, end], ganzzahlig, ≥ 2 Punkte. */
  readonly points: readonly Point[];
  readonly status: RouteStatus;
  readonly bends: number;
  /** Länge in 1/100 mm. */
  readonly length: number;
}

export const RoutingDefaults = {
  bendPenalty: 4,
  crossingPenalty: 2,
  /** 1 mm. */
  clearance: 100,
  maxSearchNodes: 20_000,
  searchMargin: 6,
} as const;

export const RoutingPerformanceBudget = {
  /** Eine Route auf einer A3-Seite mit 300 Symbolen und 500 Leitungen (Vorschau je Mausbewegung), p95. */
  interactiveMs: 8,
} as const;

/** core `routeOrthogonal`. */
export type RouteOrthogonal = (request: RouteRequest) => RouteResult;

/**
 * core `adjustRoute` („Gummiband“ für `routing: 'manual'`): Endpunkte wurden verschoben; Knickpunkte
 * bleiben, die Anschlusssegmente werden durch höchstens zwei zusätzliche Knicke wieder orthogonal.
 * Ergebnis ohne doppelte/kollineare Punkte. `grid` (optional, 1/100 mm) = Raster der Seite für Stummel und
 * Ausweich-Abstände; fehlt es, wird es aus den Knickpunkten geschätzt.
 */
export type AdjustRoute = (
  points: readonly Point[],
  newStart: RouteEndpoint,
  newEnd: RouteEndpoint,
  grid?: Coord,
) => readonly Point[];

/** core `simplifyRoute`: entfernt doppelte und kollineare Zwischenpunkte. */
export type SimplifyRoute = (points: readonly Point[]) => readonly Point[];

/**
 * core `buildRouteRequest`: sammelt Hindernisse (Grafik-Hüllkörper der Symbolinstanzen und Verbinder
 * auf der Seite, ohne `excludeIds` und ohne die Objekte von Start/Ziel) und Segmente der Leitungen
 * (ohne `excludeIds`) im Suchbereich über PageQueries.
 */
export type BuildRouteRequest = (
  state: DocumentState,
  pageId: EntityId,
  start: RouteEndpoint,
  end: RouteEndpoint,
  options?: {
    readonly excludeIds?: ReadonlySet<EntityId>;
    readonly route?: RouteOptions;
  },
) => RouteRequest;
