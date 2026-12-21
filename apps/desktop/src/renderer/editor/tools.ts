import { angleOfVector, normalizeAngle } from '@ecad/core';
import type { DrawCommand, NewPageObjectInput, Point, ResolvedStroke, Vec2 } from './types';

/** Zeichenwerkzeuge für Grafikobjekte (M1). */
export const DrawingToolKinds = [
  'line',
  'polyline',
  'rectangle',
  'circle',
  'arc',
  'text',
  'dimension',
] as const;
export type DrawingToolKind = (typeof DrawingToolKinds)[number];

/** M3: Leitung, Potenzialverbinder, Unterbrechungsstelle, Netz hervorheben. */
export const WiringToolKinds = ['wire', 'potentialConnector', 'continuation', 'net'] as const;
export type WiringToolKind = (typeof WiringToolKinds)[number];

/** Werkzeuge der Werkzeugleiste. */
export const ToolKinds = ['select', ...DrawingToolKinds, ...WiringToolKinds] as const;
/**
 * Alle Werkzeuge. M5: `cableDefinition` (Kabeldefinitionslinie) braucht vorher eine Kabelwahl und wird
 * nur über Menü/Dialog gestartet (`EditorController.startCableDefinition`), nicht über die Werkzeugleiste.
 */
export type ToolKind = (typeof ToolKinds)[number] | 'cableDefinition';

export function isDrawingTool(tool: ToolKind): tool is DrawingToolKind {
  return (DrawingToolKinds as readonly string[]).includes(tool);
}

/** Anzahl Klickpunkte, bei denen das Objekt fertig ist; `null` = offen (Polylinie, Enter/Doppelklick). */
export function requiredPoints(kind: DrawingToolKind): number | null {
  switch (kind) {
    case 'line':
    case 'rectangle':
    case 'circle':
      return 2;
    case 'arc':
    case 'dimension':
      return 3;
    case 'text':
      return 1;
    case 'polyline':
      return null;
  }
}

export interface BuildOptions {
  readonly textHeight: number;
  /** Nur für Text. */
  readonly content?: string;
}

const inherit = { color: null, width: null, lineType: null } as const;

const distance = (a: Vec2, b: Vec2): number => Math.hypot(b.x - a.x, b.y - a.y);

/** Gleiche Punkte hintereinander entfernen (Doppelklick-Klick landet zweimal am selben Ort). */
export function dedupePoints(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out.at(-1);
    if (last?.x !== p.x || last.y !== p.y) out.push(p);
  }
  return out;
}

/** Bogen von `start` nach `end` entgegen dem Uhrzeigersinn (Bildschirm); Winkelkonvention ADR 0008. */
export function arcFromPoints(
  center: Point,
  start: Point,
  end: Point,
): { radius: number; startAngle: number; sweepAngle: number } | null {
  const radius = Math.round(distance(center, start));
  if (radius <= 0) return null;
  const startAngle = normalizeAngle(
    Math.round(angleOfVector(start.x - center.x, start.y - center.y)),
  );
  const endAngle = normalizeAngle(Math.round(angleOfVector(end.x - center.x, end.y - center.y)));
  // Positive Winkel laufen auf dem Bildschirm im Uhrzeigersinn; gegen den Uhrzeigersinn = negativ.
  const ccw = (((startAngle - endAngle) % 360_000) + 360_000) % 360_000;
  if (ccw === 0) return null;
  return { radius, startAngle, sweepAngle: -ccw };
}

/** Signierter Abstand der Maßlinie (Konvention `computeDimensionGeometry`: Normale (-dy, dx)). */
export function dimensionOffset(start: Point, end: Point, through: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return 0;
  return Math.round(((through.x - start.x) * -dy + (through.y - start.y) * dx) / len);
}

/** Baut das Objekt aus den Klickpunkten; `null`, wenn die Eingabe (noch) kein gültiges Objekt ergibt. */
export function buildObject(
  kind: DrawingToolKind,
  pageId: string,
  points: readonly Point[],
  options: BuildOptions,
): NewPageObjectInput | null {
  const pts = dedupePoints(points);
  const [a, b, c] = pts;
  switch (kind) {
    case 'line':
      if (a === undefined || b === undefined) return null;
      return { kind: 'line', pageId, start: a, end: b, stroke: inherit };
    case 'polyline':
      if (pts.length < 2) return null;
      return { kind: 'polyline', pageId, points: pts, closed: false, stroke: inherit, fill: null };
    case 'rectangle': {
      if (a === undefined || b === undefined) return null;
      const width = Math.abs(b.x - a.x);
      const height = Math.abs(b.y - a.y);
      if (width === 0 || height === 0) return null;
      return {
        kind: 'rectangle',
        pageId,
        origin: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
        width,
        height,
        stroke: inherit,
        fill: null,
      };
    }
    case 'circle': {
      if (a === undefined || b === undefined) return null;
      const radius = Math.round(distance(a, b));
      if (radius <= 0) return null;
      return { kind: 'circle', pageId, center: a, radius, stroke: inherit, fill: null };
    }
    case 'arc': {
      if (a === undefined || b === undefined || c === undefined) return null;
      const arc = arcFromPoints(a, b, c);
      if (arc === null) return null;
      return { kind: 'arc', pageId, center: a, ...arc, stroke: inherit };
    }
    case 'text': {
      const content = options.content ?? '';
      if (a === undefined || content.length === 0) return null;
      return {
        kind: 'text',
        pageId,
        position: a,
        content,
        height: options.textHeight,
        rotation: 0,
        hAlign: 'left',
        vAlign: 'baseline',
        font: 'standard',
        color: null,
      };
    }
    case 'dimension': {
      if (a === undefined || b === undefined || c === undefined) return null;
      return {
        kind: 'dimension',
        pageId,
        start: a,
        end: b,
        orientation: 'aligned',
        offset: dimensionOffset(a, b, c),
        decimals: 1,
        textOverride: null,
        textHeight: options.textHeight,
        stroke: inherit,
      };
    }
  }
}

export const PreviewStroke: ResolvedStroke = { color: '#1f6feb', width: 25, lineType: 'solid' };

/**
 * Vorschau im Overlay: bisherige Punkte plus Cursor. Nutzt dieselbe Konstruktion wie `buildObject`
 * (Gummiband), damit Vorschau und Ergebnis übereinstimmen.
 */
export function previewCommands(
  kind: DrawingToolKind,
  pageId: string,
  points: readonly Point[],
  cursor: Point,
  options: BuildOptions,
): DrawCommand[] {
  const stroke = PreviewStroke;
  const all = [...points, cursor];
  if (kind === 'text') return [];
  if (kind === 'polyline') {
    if (all.length < 2) return [];
    const flat = all.flatMap((p) => [p.x, p.y]);
    return [{ op: 'polyline', points: flat, closed: false, stroke, fill: null }];
  }
  const [first, second] = all;
  if ((kind === 'arc' || kind === 'dimension') && all.length === 2) {
    // Zwischenschritt: Hilfslinie vom ersten zum Cursor (Radius bzw. Messstrecke).
    if (first === undefined || second === undefined) return [];
    return [{ op: 'line', x1: first.x, y1: first.y, x2: second.x, y2: second.y, stroke }];
  }
  const object = buildObject(kind, pageId, all, options);
  return object === null ? [] : objectPreview(object, stroke);
}

function objectPreview(object: NewPageObjectInput, stroke: ResolvedStroke): DrawCommand[] {
  switch (object.kind) {
    case 'line':
      return [
        {
          op: 'line',
          x1: object.start.x,
          y1: object.start.y,
          x2: object.end.x,
          y2: object.end.y,
          stroke,
        },
      ];
    case 'rectangle':
      return [
        {
          op: 'rect',
          x: object.origin.x,
          y: object.origin.y,
          width: object.width,
          height: object.height,
          stroke,
          fill: null,
        },
      ];
    case 'circle':
      return [
        {
          op: 'circle',
          cx: object.center.x,
          cy: object.center.y,
          r: object.radius,
          stroke,
          fill: null,
        },
      ];
    case 'arc':
      return [
        {
          op: 'arc',
          cx: object.center.x,
          cy: object.center.y,
          r: object.radius,
          startAngle: object.startAngle,
          sweepAngle: object.sweepAngle,
          stroke,
        },
      ];
    case 'dimension': {
      // Maßlinie als einfache Vorschau: Messstrecke und Linie auf Abstand `offset`.
      const dx = object.end.x - object.start.x;
      const dy = object.end.y - object.start.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * object.offset;
      const ny = (dx / len) * object.offset;
      const s = { x: object.start.x + nx, y: object.start.y + ny };
      const e = { x: object.end.x + nx, y: object.end.y + ny };
      return [
        { op: 'line', x1: object.start.x, y1: object.start.y, x2: s.x, y2: s.y, stroke },
        { op: 'line', x1: object.end.x, y1: object.end.y, x2: e.x, y2: e.y, stroke },
        { op: 'line', x1: s.x, y1: s.y, x2: e.x, y2: e.y, stroke },
      ];
    }
    default:
      return [];
  }
}
