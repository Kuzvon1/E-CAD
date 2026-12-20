import type { DrawCommand, Point, ResolvedStroke, Vec2 } from '@ecad/core/contracts';

/**
 * Bearbeiten einer ausgewählten Leitung (ADR 0024): Griffe an Knickpunkten und Enden, Segment ziehen.
 * Rein geometrisch; die Befehle (`setWireVertices`, `moveWireSegment`, `reconnectWireEnd`) setzt der
 * EditorController beim Loslassen ab (ein Undo-Schritt, Vorschau nur im Overlay).
 */

export type WireGrip =
  | { readonly type: 'vertex'; readonly index: number }
  | { readonly type: 'end'; readonly end: 'from' | 'to' };

const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Griff unter dem Punkt: Knickpunkte vor Enden. `index` zählt im Linienzug (1 … n-2). */
export function hitGrip(points: readonly Point[], page: Vec2, tolerance: number): WireGrip | null {
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    if (p !== undefined && dist(p, page) <= tolerance) return { type: 'vertex', index: i };
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (first !== undefined && dist(first, page) <= tolerance) return { type: 'end', end: 'from' };
  if (last !== undefined && dist(last, page) <= tolerance) return { type: 'end', end: 'to' };
  return null;
}

/** Waagerechtes oder senkrechtes Segment unter dem Punkt (Index des Anfangspunkts) oder `null`. */
export function hitSegment(points: readonly Point[], page: Vec2, tolerance: number): number | null {
  let best: { index: number; d: number } | null = null;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (a === undefined || b === undefined) continue;
    const horizontal = a.y === b.y && a.x !== b.x;
    const vertical = a.x === b.x && a.y !== b.y;
    if (!horizontal && !vertical) continue;
    let d: number;
    if (horizontal) {
      if (page.x < Math.min(a.x, b.x) - tolerance || page.x > Math.max(a.x, b.x) + tolerance) {
        continue;
      }
      d = Math.abs(page.y - a.y);
    } else {
      if (page.y < Math.min(a.y, b.y) - tolerance || page.y > Math.max(a.y, b.y) + tolerance) {
        continue;
      }
      d = Math.abs(page.x - a.x);
    }
    if (d <= tolerance && (best === null || d < best.d)) best = { index: i, d };
  }
  return best?.index ?? null;
}

/**
 * Neuer Linienzug nach Verschieben des Knickpunkts `index` auf `to`. Benachbarte Knickpunkte folgen,
 * damit waagerechte/senkrechte Segmente es bleiben; Endpunkte bleiben fest.
 */
export function moveVertex(points: readonly Point[], index: number, to: Point): Point[] {
  const out = points.map((p) => ({ ...p }));
  const old = points[index];
  if (old === undefined || index <= 0 || index >= points.length - 1) return out;
  out[index] = { ...to };
  for (const n of [index - 1, index + 1]) {
    const neighbor = points[n];
    if (neighbor === undefined || n <= 0 || n >= points.length - 1) continue;
    if (neighbor.y === old.y && neighbor.x !== old.x) out[n] = { x: neighbor.x, y: to.y };
    else if (neighbor.x === old.x && neighbor.y !== old.y) out[n] = { x: to.x, y: neighbor.y };
  }
  return out;
}

/** Senkrechter Versatz eines Segments aus der Mausbewegung (auf `step` gerundet, 0 = unverändert). */
export function segmentOffset(
  points: readonly Point[],
  index: number,
  from: Vec2,
  to: Vec2,
  step: number,
): number {
  const a = points[index];
  const b = points[index + 1];
  if (a === undefined || b === undefined) return 0;
  const raw = a.y === b.y ? to.y - from.y : to.x - from.x;
  const s = Math.max(1, step);
  return Math.round(raw / s) * s + 0;
}

/** Vorschau eines verschobenen Segments (angrenzende Segmente verlängert, Enden bekommen Stummel). */
export function shiftSegment(points: readonly Point[], index: number, offset: number): Point[] {
  const a = points[index];
  const b = points[index + 1];
  if (a === undefined || b === undefined || offset === 0) return points.map((p) => ({ ...p }));
  const horizontal = a.y === b.y;
  const shift = (p: Point): Point =>
    horizontal ? { x: p.x, y: p.y + offset } : { x: p.x + offset, y: p.y };
  const head = index === 0 ? [a, shift(a)] : [shift(a)];
  const tail = index + 1 === points.length - 1 ? [shift(b), b] : [shift(b)];
  return [...points.slice(0, index), ...head, ...tail, ...points.slice(index + 2)];
}

export const GripStroke: ResolvedStroke = { color: '#1f6feb', width: 15, lineType: 'solid' };

/** Griffe als kleine Quadrate (Kantenlänge in Seiteneinheiten, aus Pixeln und Zoom berechnet). */
export function gripCommands(points: readonly Point[], size: number): DrawCommand[] {
  const half = Math.max(1, Math.round(size / 2));
  return points.map((p) => ({
    op: 'rect' as const,
    x: p.x - half,
    y: p.y - half,
    width: 2 * half,
    height: 2 * half,
    stroke: GripStroke,
    fill: '#ffffff',
  }));
}

export function polylineCommand(points: readonly Point[], stroke: ResolvedStroke): DrawCommand[] {
  if (points.length < 2) return [];
  return [
    {
      op: 'polyline',
      points: points.flatMap((p) => [p.x, p.y]),
      closed: false,
      stroke,
      fill: null,
    },
  ];
}
