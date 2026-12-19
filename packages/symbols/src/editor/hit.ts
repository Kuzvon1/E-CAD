import {
  angleInSweep,
  angleOfPoint,
  type Box,
  type Point,
  type SymbolDefinition,
  type SymbolElementRef,
  type SymbolGraphic,
} from '@ecad/core';
import { snapToGrid } from './elements';

/** Hit-Test, Auswahlrahmen und Fang im Symbolentwurf (lokale Koordinaten, 1/100 mm). */

/** Naeherung der Textbox: Breite 0,6 x Hoehe je Zeichen (feste Metrik, Renderer-unabhaengig). */
function textBounds(
  position: Point,
  content: string,
  height: number,
  hAlign: 'left' | 'center' | 'right',
  vAlign: 'top' | 'middle' | 'baseline' | 'bottom',
): Box {
  const w = Math.max(1, content.length) * height * 0.6;
  const minX =
    hAlign === 'left' ? position.x : hAlign === 'center' ? position.x - w / 2 : position.x - w;
  const minY =
    vAlign === 'top'
      ? position.y
      : vAlign === 'middle'
        ? position.y - height / 2
        : position.y - height;
  return { minX, minY, maxX: minX + w, maxY: minY + height };
}

function distToBox(p: Point, b: Box): number {
  const dx = Math.max(b.minX - p.x, 0, p.x - b.maxX);
  const dy = Math.max(b.minY - p.y, 0, p.y - b.maxY);
  return Math.hypot(dx, dy);
}

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function graphicDistance(g: SymbolGraphic, p: Point): number {
  switch (g.kind) {
    case 'line':
      return distToSegment(p, g.start, g.end);
    case 'polyline': {
      const pts = g.points;
      let d = Infinity;
      const n = g.closed ? pts.length : pts.length - 1;
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        if (a !== undefined && b !== undefined) d = Math.min(d, distToSegment(p, a, b));
      }
      if (g.closed && g.filled && pointInPolygon(p, pts)) return 0;
      return d;
    }
    case 'rectangle': {
      const { x, y } = g.origin;
      const box: Box = { minX: x, minY: y, maxX: x + g.width, maxY: y + g.height };
      if (g.filled) return distToBox(p, box);
      const c = [
        { x: box.minX, y: box.minY },
        { x: box.maxX, y: box.minY },
        { x: box.maxX, y: box.maxY },
        { x: box.minX, y: box.maxY },
      ] as const;
      return Math.min(
        distToSegment(p, c[0], c[1]),
        distToSegment(p, c[1], c[2]),
        distToSegment(p, c[2], c[3]),
        distToSegment(p, c[3], c[0]),
      );
    }
    case 'circle': {
      const d = Math.hypot(p.x - g.center.x, p.y - g.center.y);
      return g.filled && d <= g.radius ? 0 : Math.abs(d - g.radius);
    }
    case 'arc': {
      const a = angleOfPoint(g.center, p);
      if (angleInSweep(a, g.startAngle, g.sweepAngle))
        return Math.abs(Math.hypot(p.x - g.center.x, p.y - g.center.y) - g.radius);
      const [s, e] = arcEnds(g);
      return Math.min(Math.hypot(p.x - s.x, p.y - s.y), Math.hypot(p.x - e.x, p.y - e.y));
    }
    case 'text':
      return distToBox(p, textBounds(g.position, g.content, g.height, g.hAlign, g.vAlign));
  }
}

function pointInPolygon(p: Point, pts: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a === undefined || b === undefined) continue;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside;
  }
  return inside;
}

function arcEnds(g: Extract<SymbolGraphic, { kind: 'arc' }>): [Point, Point] {
  const at = (mdeg: number): Point => {
    const r = (mdeg / 1000) * (Math.PI / 180);
    return {
      x: Math.round(g.center.x + g.radius * Math.cos(r)),
      y: Math.round(g.center.y + g.radius * Math.sin(r)),
    };
  };
  return [at(g.startAngle), at(g.startAngle + g.sweepAngle)];
}

const typeOrder = { connection: 0, textSlot: 1, graphic: 2 } as const;

/**
 * Alle Elemente im Abstand <= `tolerance` um `point`, nach Abstand aufsteigend; bei Gleichstand
 * Anschluss vor Textplatzhalter vor Grafik, dann spaeter gezeichnetes (hoeherer Index) zuerst.
 */
export function hitTestDraft(
  def: SymbolDefinition,
  point: Point,
  tolerance: number,
): readonly SymbolElementRef[] {
  const hits: { ref: SymbolElementRef; d: number }[] = [];
  def.connections.forEach((c, index) => {
    const d = Math.hypot(point.x - c.position.x, point.y - c.position.y);
    if (d <= tolerance) hits.push({ ref: { type: 'connection', index }, d });
  });
  def.textSlots.forEach((t, index) => {
    const d = distToBox(point, textBounds(t.position, 'XXXXXX', t.height, t.hAlign, t.vAlign));
    if (d <= tolerance) hits.push({ ref: { type: 'textSlot', index }, d });
  });
  def.graphics.forEach((g, index) => {
    const d = graphicDistance(g, point);
    if (d <= tolerance) hits.push({ ref: { type: 'graphic', index }, d });
  });
  hits.sort(
    (a, b) =>
      a.d - b.d || typeOrder[a.ref.type] - typeOrder[b.ref.type] || b.ref.index - a.ref.index,
  );
  return hits.map((h) => h.ref);
}

/** Huellkoerper eines Elements ohne Linienbreite. */
export function elementBox(def: SymbolDefinition, ref: SymbolElementRef): Box | undefined {
  if (ref.type === 'connection') {
    const c = def.connections[ref.index];
    return c && { minX: c.position.x, minY: c.position.y, maxX: c.position.x, maxY: c.position.y };
  }
  if (ref.type === 'textSlot') {
    const t = def.textSlots[ref.index];
    return t && textBounds(t.position, 'XXXXXX', t.height, t.hAlign, t.vAlign);
  }
  const g = def.graphics[ref.index];
  if (g === undefined) return undefined;
  switch (g.kind) {
    case 'line':
      return {
        minX: Math.min(g.start.x, g.end.x),
        minY: Math.min(g.start.y, g.end.y),
        maxX: Math.max(g.start.x, g.end.x),
        maxY: Math.max(g.start.y, g.end.y),
      };
    case 'polyline':
      return {
        minX: Math.min(...g.points.map((p) => p.x)),
        minY: Math.min(...g.points.map((p) => p.y)),
        maxX: Math.max(...g.points.map((p) => p.x)),
        maxY: Math.max(...g.points.map((p) => p.y)),
      };
    case 'rectangle':
      return {
        minX: g.origin.x,
        minY: g.origin.y,
        maxX: g.origin.x + g.width,
        maxY: g.origin.y + g.height,
      };
    case 'circle':
      return {
        minX: g.center.x - g.radius,
        minY: g.center.y - g.radius,
        maxX: g.center.x + g.radius,
        maxY: g.center.y + g.radius,
      };
    case 'arc': {
      const [s, e] = arcEnds(g);
      let b: Box = {
        minX: Math.min(s.x, e.x),
        minY: Math.min(s.y, e.y),
        maxX: Math.max(s.x, e.x),
        maxY: Math.max(s.y, e.y),
      };
      const q: [number, number, number][] = [
        [0, g.radius, 0],
        [90_000, 0, g.radius],
        [180_000, -g.radius, 0],
        [270_000, 0, -g.radius],
      ];
      for (const [a, dx, dy] of q) {
        if (!angleInSweep(a, g.startAngle, g.sweepAngle)) continue;
        const x = g.center.x + dx;
        const y = g.center.y + dy;
        b = {
          minX: Math.min(b.minX, x),
          minY: Math.min(b.minY, y),
          maxX: Math.max(b.maxX, x),
          maxY: Math.max(b.maxY, y),
        };
      }
      return b;
    }
    case 'text':
      return textBounds(g.position, g.content, g.height, g.hAlign, g.vAlign);
  }
}

/**
 * Elemente im Auswahlrahmen. `inside` (Standard): Huellkoerper vollstaendig im Rahmen;
 * `crossing`: Huellkoerper schneidet den Rahmen. Reihenfolge: Grafiken, Anschluesse, Textplatzhalter.
 */
export function elementsInBox(
  def: SymbolDefinition,
  box: Box,
  mode: 'inside' | 'crossing' = 'inside',
): readonly SymbolElementRef[] {
  const out: SymbolElementRef[] = [];
  const test = (ref: SymbolElementRef): void => {
    const b = elementBox(def, ref);
    if (b === undefined) return;
    const ok =
      mode === 'inside'
        ? b.minX >= box.minX && b.maxX <= box.maxX && b.minY >= box.minY && b.maxY <= box.maxY
        : b.minX <= box.maxX && b.maxX >= box.minX && b.minY <= box.maxY && b.maxY >= box.minY;
    if (ok) out.push(ref);
  };
  def.graphics.forEach((_, index) => {
    test({ type: 'graphic', index });
  });
  def.connections.forEach((_, index) => {
    test({ type: 'connection', index });
  });
  def.textSlots.forEach((_, index) => {
    test({ type: 'textSlot', index });
  });
  return out;
}

export interface SnapOptions {
  /** Zeichenraster (z. B. `SymbolDefaults.drawingGrid`). */
  readonly grid: number;
  /** Fangradius fuer Anschluesse und Endpunkte. */
  readonly tolerance: number;
  /** Elemente, die nicht als Fangziel dienen (z. B. gerade gezogene). */
  readonly exclude?: readonly SymbolElementRef[];
}

export interface SnapResult {
  readonly point: Point;
  readonly kind: 'connection' | 'endpoint' | 'grid';
}

function endpoints(g: SymbolGraphic): Point[] {
  switch (g.kind) {
    case 'line':
      return [g.start, g.end];
    case 'polyline':
      return [...g.points];
    case 'rectangle':
      return [
        g.origin,
        { x: g.origin.x + g.width, y: g.origin.y },
        { x: g.origin.x + g.width, y: g.origin.y + g.height },
        { x: g.origin.x, y: g.origin.y + g.height },
      ];
    case 'circle':
      return [g.center];
    case 'arc':
      return [g.center, ...arcEnds(g)];
    case 'text':
      return [g.position];
  }
}

/** Fang: Anschlusspunkte vor Endpunkten/Mitten vor Raster. Immer ein Ergebnis (Raster als Rueckfall). */
export function snapInDraft(def: SymbolDefinition, point: Point, options: SnapOptions): SnapResult {
  const skip = (type: SymbolElementRef['type'], index: number): boolean =>
    options.exclude?.some((r) => r.type === type && r.index === index) === true;
  let best: SnapResult | undefined;
  let bestD = options.tolerance;
  const consider = (p: Point, kind: SnapResult['kind']): void => {
    const d = Math.hypot(p.x - point.x, p.y - point.y);
    if (d < bestD || (d === bestD && best === undefined)) {
      best = { point: p, kind };
      bestD = d;
    }
  };
  def.connections.forEach((c, i) => {
    if (!skip('connection', i)) consider(c.position, 'connection');
  });
  if (best === undefined) {
    def.graphics.forEach((g, i) => {
      if (skip('graphic', i)) return;
      for (const p of endpoints(g)) consider(p, 'endpoint');
    });
  }
  return best ?? { point: snapToGrid(point, options.grid), kind: 'grid' };
}
