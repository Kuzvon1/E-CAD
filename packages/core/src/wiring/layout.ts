import type { DocumentState } from '../contracts/commands';
import type { ResolvedSymbolText } from '../contracts/editing';
import type { Box, Point } from '../contracts/geometry';
import type { TextMetricsProvider } from '../contracts/query';
import { SymbolDefaults, type SymbolGraphic } from '../contracts/symbol';
import {
  JunctionLimits,
  type ConnectorLayout,
  type ConnectorObject,
  type JunctionKind,
  type JunctionLayout,
  type JunctionObject,
  type PotentialType,
  type WireDirection,
  type WireLayout,
  type WireObject,
} from '../contracts/wiring';
import { boxExpand, boxFromPoints, boxUnion } from '../geometry/box';
import { layoutText, type TextLayoutInput } from '../text/layout';
import { approximateTextMetrics } from '../text/metrics';
import { resolveWireEnd, stateLookup } from './anchors';

/**
 * Aufgelöste Geometrie von Leitungen, Knoten und Verbindern (Contract wiring.ts). Eine Stelle für
 * Hüllkörper, Hit-Test, Fang und Zeichnen (render nutzt dieselben Funktionen).
 */

/** Darstellung der Leitungsbeschriftung (Nummer). */
export const WireLabelStyle = {
  /** Schrifthöhe 2,5 mm. */
  height: 250,
  /** Abstand des Texts zur Leitung (1 mm). */
  gap: 100,
} as const;

/** Darstellung der Verbinder (eigene Gestaltung, nicht aus einer Bibliothek). */
export const ConnectorStyle = {
  /** Schrifthöhe des Potenzialnamens bzw. der Bezeichnung (2,5 mm). */
  textHeight: 250,
  /** Abstand des Texts zum Kopf der Grafik (1 mm). */
  textGap: 100,
} as const;

/** Eingabe für `layoutText` zur Beschriftung einer Leitung (rotation 0: über, 90°: links neben der Leitung). */
export function wireLabelTextInput(label: NonNullable<WireLayout['label']>): TextLayoutInput {
  return {
    position: label.position,
    content: label.text,
    height: WireLabelStyle.height,
    rotation: label.rotation,
    hAlign: 'center',
    // 90° im Uhrzeigersinn: „oben“ des Texts zeigt nach rechts, also `top`, damit der Text links liegt.
    vAlign: label.rotation === 0 ? 'bottom' : 'top',
    font: 'standard',
  };
}

function outward(b: Box): Box {
  return {
    minX: Math.floor(b.minX),
    minY: Math.floor(b.minY),
    maxX: Math.ceil(b.maxX),
    maxY: Math.ceil(b.maxY),
  };
}

function segmentDirection(from: Point, to: Point): WireDirection | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy === 0) return null;
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'down' : 'up';
}

/** Linienzug einer Leitung [start, ...vertices, end]; fehlende Anker (ungültiger Zustand) fallen weg. */
export function wirePoints(state: DocumentState, wire: WireObject): Point[] {
  const lookup = stateLookup(state);
  const start = resolveWireEnd(lookup, wire.from);
  const end = resolveWireEnd(lookup, wire.to);
  const pts: Point[] = [];
  if (start !== null) pts.push(start.position);
  pts.push(...wire.vertices);
  if (end !== null) pts.push(end.position);
  return pts;
}

/** Linienbreite einer Leitung (Stil oder Layer). */
export function wireLineWidth(state: DocumentState, wire: WireObject): number {
  return wire.stroke.width ?? state.layers.get(wire.layerId)?.lineWidth ?? 0;
}

/**
 * Contract `LayoutWire`. `metrics` (optional) bestimmt die Textmaße der Beschriftung im Hüllkörper;
 * Standard ist die deterministische Näherung von core.
 */
export function layoutWire(
  state: DocumentState,
  wire: WireObject,
  metrics: TextMetricsProvider = approximateTextMetrics,
): WireLayout {
  const lookup = stateLookup(state);
  const start = resolveWireEnd(lookup, wire.from);
  const end = resolveWireEnd(lookup, wire.to);
  const points: Point[] = [];
  if (start !== null) points.push(start.position);
  points.push(...wire.vertices);
  if (end !== null) points.push(end.position);
  if (points.length === 0) points.push({ x: 0, y: 0 });

  const first = points[0] ?? { x: 0, y: 0 };
  const second = points[1];
  const last = points[points.length - 1] ?? first;
  const beforeLast = points[points.length - 2];
  const startDirection =
    start?.direction ?? (second === undefined ? null : segmentDirection(first, second));
  const endDirection =
    end?.direction ?? (beforeLast === undefined ? null : segmentDirection(last, beforeLast));

  let label: WireLayout['label'] = null;
  const visible = wire.attributes.number !== '' && wire.label?.visible !== false;
  if (visible) {
    let best = -1;
    let a: Point = first;
    let b: Point = first;
    for (let i = 0; i + 1 < points.length; i++) {
      const p = points[i];
      const q = points[i + 1];
      if (p === undefined || q === undefined) continue;
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      if (len > best) {
        best = len;
        a = p;
        b = q;
      }
    }
    const vertical = Math.abs(b.y - a.y) > Math.abs(b.x - a.x);
    const mid = { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) };
    const offset = wire.label?.offset ?? { x: 0, y: 0 };
    const base = vertical
      ? { x: mid.x - WireLabelStyle.gap, y: mid.y }
      : { x: mid.x, y: mid.y - WireLabelStyle.gap };
    label = {
      position: { x: base.x + offset.x + 0, y: base.y + offset.y + 0 },
      rotation: vertical ? 90_000 : 0,
      text: wire.attributes.number,
    };
  }

  let bounds = boxExpand(
    boxFromPoints(points) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    wireLineWidth(state, wire) / 2,
  );
  if (label !== null)
    bounds = boxUnion(bounds, layoutText(wireLabelTextInput(label), metrics).bounds);
  return { points, startDirection, endDirection, label, bounds: outward(bounds) };
}

/** Knotenart nach Anzahl angeschlossener Leitungen. */
export function junctionKindOf(wireCount: number): JunctionKind {
  if (wireCount <= 0) return 'isolated';
  if (wireCount === 1) return 'end';
  if (wireCount === 2) return 'bend';
  if (wireCount === 3) return 'tee';
  return 'cross';
}

/** Hüllkörper eines Knotens (immer inkl. Punkt, damit er nicht von der Leitungszahl abhängt). */
export function junctionBounds(junction: Pick<JunctionObject, 'position'>): Box {
  const r = JunctionLimits.dotRadius;
  const { x, y } = junction.position;
  return { minX: x - r, minY: y - r, maxX: x + r, maxY: y + r };
}

/** Contract `LayoutJunction`. */
export function layoutJunction(state: DocumentState, junction: JunctionObject): JunctionLayout {
  const wireCount = state.getAttachedWireIds(junction.id).length;
  const kind = junctionKindOf(wireCount);
  const drawDot =
    junction.style === 'dot' || (junction.style === 'auto' && (kind === 'tee' || kind === 'cross'));
  return {
    position: junction.position,
    kind,
    wireCount,
    drawDot,
    bounds: junctionBounds(junction),
  };
}

// ---------------------------------------------------------------------------
// Verbinder-Grafik (lokal: Anschluss in (0,0), Grafik nach oben, Leitung verlässt nach unten)
// ---------------------------------------------------------------------------

type PlainGraphic = Exclude<SymbolGraphic, { kind: 'text' }>;
const S = { width: null, lineType: null } as const;
const line = (x1: number, y1: number, x2: number, y2: number): PlainGraphic => ({
  kind: 'line',
  start: { x: x1, y: y1 },
  end: { x: x2, y: y2 },
  stroke: S,
});

/** Stiel bis y = -300, Kopf je Potenzialart; `head` = am weitesten entfernter Punkt (y). */
const PotentialGraphics: Readonly<
  Record<PotentialType, { readonly parts: readonly PlainGraphic[]; readonly head: number }>
> = {
  L: { parts: [line(0, 0, 0, -300), line(-200, -300, 200, -300)], head: -300 },
  N: {
    parts: [
      line(0, 0, 0, -300),
      { kind: 'circle', center: { x: 0, y: -400 }, radius: 100, filled: false, stroke: S },
    ],
    head: -500,
  },
  PE: {
    parts: [
      line(0, 0, 0, -300),
      line(-200, -300, 200, -300),
      line(-130, -370, 130, -370),
      line(-60, -440, 60, -440),
    ],
    head: -440,
  },
  PEN: {
    parts: [
      line(0, 0, 0, -300),
      line(-200, -300, 200, -300),
      { kind: 'circle', center: { x: 0, y: -400 }, radius: 100, filled: false, stroke: S },
    ],
    head: -500,
  },
  DCPlus: {
    parts: [
      line(0, 0, 0, -300),
      line(-200, -300, 200, -300),
      line(-80, -450, 80, -450),
      line(0, -530, 0, -370),
    ],
    head: -530,
  },
  DCMinus: {
    parts: [line(0, 0, 0, -300), line(-200, -300, 200, -300), line(-80, -450, 80, -450)],
    head: -450,
  },
  signal: {
    parts: [
      line(0, 0, 0, -300),
      {
        kind: 'polyline',
        points: [
          { x: -150, y: -300 },
          { x: 150, y: -300 },
          { x: 0, y: -500 },
        ],
        closed: true,
        filled: false,
        stroke: S,
      },
    ],
    head: -500,
  },
  other: {
    parts: [
      line(0, 0, 0, -300),
      {
        kind: 'rectangle',
        origin: { x: -150, y: -600 },
        width: 300,
        height: 300,
        filled: false,
        stroke: S,
      },
    ],
    head: -600,
  },
};

/** Unterbrechungsstelle: Stiel und offener Pfeil vom Anschluss weg. */
const ContinuationGraphic: { readonly parts: readonly PlainGraphic[]; readonly head: number } = {
  parts: [
    line(0, 0, 0, -200),
    {
      kind: 'polyline',
      points: [
        { x: -150, y: -200 },
        { x: 0, y: -450 },
        { x: 150, y: -200 },
      ],
      closed: true,
      filled: false,
      stroke: S,
    },
  ],
  head: -450,
};

/** Lokal → Seite: lokale „Wegrichtung“ (0, -1) zeigt entgegen der Abgangsrichtung der Leitung. */
function mapLocal(p: Point, direction: WireDirection, origin: Point): Point {
  let x: number;
  let y: number;
  switch (direction) {
    case 'down':
      x = p.x;
      y = p.y;
      break;
    case 'up':
      x = -p.x;
      y = -p.y;
      break;
    case 'right':
      x = p.y;
      y = -p.x;
      break;
    case 'left':
      x = -p.y;
      y = p.x;
      break;
  }
  return { x: x + origin.x + 0, y: y + origin.y + 0 };
}

function mapGraphic(g: PlainGraphic, direction: WireDirection, origin: Point): PlainGraphic {
  const m = (p: Point): Point => mapLocal(p, direction, origin);
  switch (g.kind) {
    case 'line':
      return { ...g, start: m(g.start), end: m(g.end) };
    case 'polyline':
      return { ...g, points: g.points.map(m) };
    case 'rectangle': {
      const a = m(g.origin);
      const c = m({ x: g.origin.x + g.width, y: g.origin.y + g.height });
      return {
        ...g,
        origin: { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y) },
        width: Math.abs(c.x - a.x),
        height: Math.abs(c.y - a.y),
      };
    }
    case 'circle':
      return { ...g, center: m(g.center) };
    case 'arc':
      return g; // nicht verwendet
  }
}

function graphicBox(g: PlainGraphic): Box {
  let b: Box | null;
  switch (g.kind) {
    case 'line':
      b = boxFromPoints([g.start, g.end]);
      break;
    case 'polyline':
      b = boxFromPoints(g.points);
      break;
    case 'rectangle':
      b = {
        minX: g.origin.x,
        minY: g.origin.y,
        maxX: g.origin.x + g.width,
        maxY: g.origin.y + g.height,
      };
      break;
    case 'circle':
    case 'arc':
      b = {
        minX: g.center.x - g.radius,
        minY: g.center.y - g.radius,
        maxX: g.center.x + g.radius,
        maxY: g.center.y + g.radius,
      };
      break;
  }
  return boxExpand(b ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }, SymbolDefaults.lineWidth / 2);
}

/**
 * Hüllkörper nur der Verbinder-Grafik (ohne Text), ohne Zustand: Potenzialverbinder mit `potentialType`
 * (fehlt er, gilt die größte Grafik), Unterbrechungsstelle als Pfeil. Für Hindernisse beim Routing.
 */
export function connectorGraphicBounds(
  connector: Pick<ConnectorObject, 'kind' | 'position' | 'direction'>,
  potentialType?: PotentialType,
): Box {
  const shape =
    connector.kind === 'continuation'
      ? ContinuationGraphic
      : PotentialGraphics[potentialType ?? 'other'];
  let bounds: Box | null = null;
  for (const g of shape.parts) {
    const b = graphicBox(mapGraphic(g, connector.direction, connector.position));
    bounds = bounds === null ? b : boxUnion(bounds, b);
  }
  return outward(bounds ?? junctionBounds(connector));
}

/** Text des Verbinders: Potenzialname bzw. Bezeichnung ('' wenn Potenzial fehlt). */
export function connectorText(state: DocumentState, connector: ConnectorObject): string {
  if (connector.kind === 'continuation') return connector.name;
  return state.potentials.get(connector.potentialId)?.name ?? '';
}

/** Contract `LayoutConnector`. */
export function layoutConnector(
  state: DocumentState,
  connector: ConnectorObject,
  metrics: TextMetricsProvider,
): ConnectorLayout {
  const potential =
    connector.kind === 'potentialConnector'
      ? state.potentials.get(connector.potentialId)
      : undefined;
  const shape =
    connector.kind === 'continuation'
      ? ContinuationGraphic
      : PotentialGraphics[potential?.type ?? 'other'];
  const d = connector.direction;
  const origin = connector.position;
  const graphics = shape.parts.map((g) => mapGraphic(g, d, origin));

  const texts: ResolvedSymbolText[] = [];
  const content = connectorText(state, connector);
  if (content !== '' && connector.label?.visible !== false) {
    const at = mapLocal({ x: 0, y: shape.head - ConnectorStyle.textGap }, d, origin);
    const offset = connector.label?.offset ?? { x: 0, y: 0 };
    // Grafik zeigt entgegen der Abgangsrichtung; der Text steht dahinter, immer waagerecht lesbar.
    const align: Pick<ResolvedSymbolText, 'hAlign' | 'vAlign'> =
      d === 'down'
        ? { hAlign: 'center', vAlign: 'bottom' }
        : d === 'up'
          ? { hAlign: 'center', vAlign: 'top' }
          : d === 'right'
            ? { hAlign: 'right', vAlign: 'middle' }
            : { hAlign: 'left', vAlign: 'middle' };
    texts.push({
      role: 'static',
      key: '',
      content,
      position: { x: at.x + offset.x + 0, y: at.y + offset.y + 0 },
      height: ConnectorStyle.textHeight,
      rotation: 0,
      ...align,
      layer: 'instance',
    });
  }

  let bounds: Box = graphicBox(graphics[0] ?? line(origin.x, origin.y, origin.x, origin.y));
  for (const g of graphics) bounds = boxUnion(bounds, graphicBox(g));
  for (const t of texts) {
    bounds = boxUnion(
      bounds,
      layoutText(
        {
          position: t.position,
          content: t.content,
          height: t.height,
          rotation: t.rotation,
          hAlign: t.hAlign,
          vAlign: t.vAlign,
          font: 'standard',
        },
        metrics,
      ).bounds,
    );
  }
  return { graphics, texts, connection: origin, direction: d, bounds: outward(bounds) };
}
