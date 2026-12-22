/** Ein DXF-Elementdatensatz → Zeichenelemente in eigenen Koordinaten (noch ohne Block-Abbildung). */
import type { LineType, TextHAlign, TextVAlign } from '@ecad/core';
import { aciColor } from './colors';
import { bulgeArc, degrees, sampleEllipse, sampleSpline } from './geometry';
import { plainText } from './markup';
import { decodeValue, fail, numberOf, type Pair } from './scan';

export const ByBlock = 'byBlock';

export interface Style {
  readonly layer: string;
  readonly color: string | null;
  readonly lineWidth: number | typeof ByBlock | null;
  readonly lineType: LineType | typeof ByBlock | null;
}

export type Shape =
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'polyline'; points: number[]; closed: boolean; filled: boolean; outlined: boolean }
  | { kind: 'circle'; cx: number; cy: number; r: number; filled: boolean; outlined: boolean }
  /** Winkel in Grad. */
  | { kind: 'arc'; cx: number; cy: number; r: number; start: number; end: number }
  /** `c + cos t · u + sin t · v`, Winkel im Bogenmaß. */
  | {
      kind: 'ellipse';
      cx: number;
      cy: number;
      ux: number;
      uy: number;
      vx: number;
      vy: number;
      from: number;
      span: number;
    }
  | {
      kind: 'text';
      x: number;
      y: number;
      content: string;
      height: number;
      rotation: number;
      hAlign: TextHAlign;
      vAlign: TextVAlign;
    };

export type Prim = Style & {
  /** Objektebene gespiegelt (Flächennormale nach −z). */
  readonly mirrored: boolean;
  readonly flattened: boolean;
  /** Beim Lesen genähert (Spline, Bogen in einer Schraffur). */
  readonly approximated: boolean;
} & (
    | Shape
    | {
        kind: 'insert';
        block: string;
        x: number;
        y: number;
        sx: number;
        sy: number;
        rotation: number;
        cols: number;
        rows: number;
        dx: number;
        dy: number;
        /** Bemaßungsblock: liegt schon in Zeichnungskoordinaten. */
        placed: boolean;
        disabled: boolean;
      }
  );

export interface Entity {
  readonly type: string;
  readonly pairs: readonly Pair[];
  /** Nur POLYLINE: die VERTEX-Datensätze. */
  readonly vertices: readonly (readonly Pair[])[];
}

export interface ParseContext {
  utf8: boolean;
}

export function first(pairs: readonly Pair[], code: number): string | null {
  for (const p of pairs) if (p.code === code) return p.value;
  return null;
}

export function num(pairs: readonly Pair[], code: number, fallback = 0): number {
  const v = first(pairs, code);
  return v === null ? fallback : numberOf(v);
}

export function str(pairs: readonly Pair[], code: number, context: ParseContext): string | null {
  const v = first(pairs, code);
  return v === null ? null : decodeValue(v, context.utf8);
}

/** Name eines Layers, Blocks oder Linientyps (mit `\U+XXXX`, begrenzt). */
export function nameOf(pairs: readonly Pair[], code: number, context: ParseContext): string {
  return plainText((str(pairs, code, context) ?? '').slice(0, 2_000), false).slice(0, 255);
}

export function lineTypeOf(name: string): LineType {
  const n = name.toUpperCase().replace(/[^A-Z]/g, '');
  if (n.includes('DASHDOTDOT') || n.includes('DIVIDE') || n.includes('PHANTOM'))
    return 'dashDotDot';
  if (n.includes('DASHDOT') || n.includes('CENTER')) return 'dashDot';
  if (n.includes('DOT')) return 'dotted';
  if (n.includes('DASH') || n.includes('HIDDEN')) return 'dashed';
  return 'solid';
}

/** Gruppe 420 (Echtfarbe) oder 62 (Palette); `null` = vom Layer. */
function colorOf(pairs: readonly Pair[]): string | null {
  const rgb = num(pairs, 420, -1);
  if (Number.isInteger(rgb) && rgb >= 0 && rgb <= 0xffffff) {
    return `#${rgb.toString(16).padStart(6, '0')}`;
  }
  const index = Math.abs(num(pairs, 62, 256));
  if (index === 0) return ByBlock;
  return Number.isInteger(index) && index <= 255 ? aciColor(index) : null;
}

export function lineWidthOf(value: number): number | null {
  return Number.isInteger(value) && value >= 0 && value <= 1_000 ? value : null;
}

function styleOf(pairs: readonly Pair[], context: ParseContext): Style {
  const width = num(pairs, 370, -1);
  const type = nameOf(pairs, 6, context);
  const upper = type.toUpperCase();
  return {
    layer: nameOf(pairs, 8, context) || '0',
    color: colorOf(pairs),
    lineWidth: width === -2 ? ByBlock : lineWidthOf(width),
    lineType:
      upper === 'BYBLOCK' ? ByBlock : upper === '' || upper === 'BYLAYER' ? null : lineTypeOf(type),
  };
}

/** Elemente, deren Koordinaten sich auf die Objektebene beziehen. */
const PlanarTypes = new Set([
  'CIRCLE',
  'ARC',
  'LWPOLYLINE',
  'POLYLINE',
  'TEXT',
  'SOLID',
  'HATCH',
  'INSERT',
]);

const HAligns: readonly TextHAlign[] = ['left', 'center', 'right', 'left', 'center', 'left'];
const VAligns: readonly TextVAlign[] = ['baseline', 'bottom', 'middle', 'top'];

interface Vertex {
  readonly x: number;
  readonly y: number;
  readonly bulge: number;
}

/** Linienzug; mit Bogenstücken in Linien und Bögen zerlegt. */
function polylineShapes(vertices: readonly Vertex[], closed: boolean): Shape[] {
  if (vertices.length < 2) return [];
  if (vertices.every((v) => v.bulge === 0)) {
    const points: number[] = [];
    for (const v of vertices) points.push(v.x, v.y);
    return [{ kind: 'polyline', points, closed, filled: false, outlined: true }];
  }
  const shapes: Shape[] = [];
  const segments = closed ? vertices.length : vertices.length - 1;
  for (let i = 0; i < segments; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    if (!a || !b || (a.x === b.x && a.y === b.y)) continue;
    if (a.bulge === 0) {
      shapes.push({ kind: 'line', x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    } else {
      const arc = bulgeArc(a.x, a.y, b.x, b.y, a.bulge);
      const start = degrees(arc.start);
      const end = start + degrees(arc.span);
      shapes.push({ kind: 'arc', cx: arc.cx, cy: arc.cy, r: arc.r, start, end });
    }
  }
  return shapes;
}

/** Vertex-Folge aus 10/20/42. */
function lwVertices(pairs: readonly Pair[]): Vertex[] {
  const result: { x: number; y: number; bulge: number }[] = [];
  for (const p of pairs) {
    const last = result[result.length - 1];
    if (p.code === 10) result.push({ x: numberOf(p.value), y: 0, bulge: 0 });
    else if (p.code === 20 && last) last.y = numberOf(p.value);
    else if (p.code === 42 && last) last.bulge = numberOf(p.value);
  }
  return result;
}

function textShape(pairs: readonly Pair[], context: ParseContext): Shape | null {
  const content = plainText(str(pairs, 1, context) ?? '', false);
  if (content.length === 0) return null;
  const h = num(pairs, 72);
  const v = num(pairs, 73);
  // Der Ausrichtungspunkt gilt nur bei abweichender Ausrichtung; „Aligned“/„Fit“ beginnen am Einfügepunkt.
  const aligned = (h !== 0 || v !== 0) && h !== 3 && h !== 5 && first(pairs, 11) !== null;
  return {
    kind: 'text',
    x: num(pairs, aligned ? 11 : 10),
    y: num(pairs, aligned ? 21 : 20),
    content,
    height: num(pairs, 40),
    rotation: num(pairs, 50),
    hAlign: HAligns[h] ?? 'left',
    vAlign: h === 4 ? 'middle' : (VAligns[v] ?? 'baseline'),
  };
}

function mtextShape(pairs: readonly Pair[], context: ParseContext): Shape | null {
  let raw = '';
  for (const p of pairs) {
    if ((p.code === 3 || p.code === 1) && raw.length < 100_000) raw += p.value;
  }
  const content = plainText(decodeValue(raw, context.utf8), true);
  if (content.length === 0) return null;
  // Richtungsvektor (11/21) oder Winkel (50) – der später genannte gilt.
  let angle = 0;
  // Einmal vorab: in der Schleife gesucht wäre die Laufzeit quadratisch.
  const directionX = num(pairs, 11);
  for (const p of pairs) {
    if (p.code === 50) angle = numberOf(p.value);
    else if (p.code === 21) angle = degrees(Math.atan2(numberOf(p.value), directionX));
  }
  const attachment = num(pairs, 71, 1);
  const column =
    Number.isInteger(attachment) && attachment >= 1 && attachment <= 9 ? attachment : 1;
  const hAlign = (['left', 'center', 'right'] as const)[(column - 1) % 3] ?? 'left';
  const vAlign = (['top', 'middle', 'bottom'] as const)[Math.floor((column - 1) / 3)] ?? 'top';
  return {
    kind: 'text',
    x: num(pairs, 10),
    y: num(pairs, 20),
    content,
    height: num(pairs, 40),
    rotation: angle,
    hAlign,
    vAlign,
  };
}

function ellipseShape(pairs: readonly Pair[]): Shape {
  const ux = num(pairs, 11);
  const uy = num(pairs, 21);
  const ratio = num(pairs, 40, 1);
  const side = num(pairs, 230, 1) < 0 ? -1 : 1;
  const from = num(pairs, 41, 0);
  const to = num(pairs, 42, 2 * Math.PI);
  let span = (to - from) % (2 * Math.PI);
  if (span <= 1e-9) span += 2 * Math.PI;
  return {
    kind: 'ellipse',
    cx: num(pairs, 10),
    cy: num(pairs, 20),
    ux,
    uy,
    vx: -uy * ratio * side,
    vy: ux * ratio * side,
    from,
    span,
  };
}

function splineShape(pairs: readonly Pair[]): Shape | null {
  const knots: number[] = [];
  const control: number[] = [];
  const weights: number[] = [];
  const fit: number[] = [];
  for (const p of pairs) {
    if (p.code === 40) knots.push(numberOf(p.value));
    else if (p.code === 41) weights.push(numberOf(p.value));
    else if (p.code === 10 || p.code === 20) control.push(numberOf(p.value));
    else if (p.code === 11 || p.code === 21) fit.push(numberOf(p.value));
  }
  const closed = (num(pairs, 70) & 1) === 1;
  const curve =
    control.length % 2 === 0 ? sampleSpline(num(pairs, 71), knots, control, weights) : null;
  const points = curve ?? (fit.length >= 4 && fit.length % 2 === 0 ? fit : null);
  return points ? { kind: 'polyline', points, closed, filled: false, outlined: true } : null;
}

/** Lesezeiger über die Paare einer Schraffur. */
class Cursor {
  constructor(
    private readonly pairs: readonly Pair[],
    private at: number,
  ) {}

  peek(ahead = 0): number {
    return this.pairs[this.at + ahead]?.code ?? -100;
  }

  /** Wert des nächsten Paars, wenn es den Code `code` hat, sonst `fallback`. */
  take(code: number, fallback = NaN): number {
    const p = this.pairs[this.at];
    if (p?.code !== code) return fallback;
    this.at++;
    return numberOf(p.value);
  }

  skip(): void {
    this.at++;
  }

  /** Kreisbogen-Randstück über 360°: verbrauchen und als Kreis liefern, sonst nichts verbrauchen. */
  fullCircle(): Shape | null {
    const start = this.at;
    if (this.take(72) === 2) {
      const cx = this.take(10);
      const cy = this.take(20);
      const r = this.take(40);
      const from = this.take(50);
      const to = this.take(51);
      this.take(73, 1);
      if (Math.abs(to - from) >= 359.999) return filledCircle(cx, cy, r);
    }
    this.at = start;
    return null;
  }

  get done(): boolean {
    return this.at >= this.pairs.length;
  }

  /** Anzahl aus der Datei, begrenzt auf das, was der Datensatz hergeben kann. */
  count(code: number): number {
    const n = this.take(code, 0);
    return Number.isInteger(n) && n > 0 ? Math.min(n, this.pairs.length) : 0;
  }
}

interface Loop {
  readonly shape: Shape;
  readonly approximated: boolean;
}

const filledPolygon = (points: number[]): Shape => ({
  kind: 'polyline',
  points,
  closed: true,
  filled: true,
  outlined: false,
});

const filledCircle = (cx: number, cy: number, r: number): Shape => ({
  kind: 'circle',
  cx,
  cy,
  r,
  filled: true,
  outlined: false,
});

/** Randpfad als Linienzug mit Ausbuchtungen. */
function polylineLoop(c: Cursor): Loop | null {
  const hasBulge = c.take(72, 0) !== 0;
  c.take(73, 1);
  const n = c.count(93);
  const v: Vertex[] = [];
  for (let i = 0; i < n && c.peek() === 10; i++) {
    v.push({ x: c.take(10), y: c.take(20), bulge: hasBulge ? c.take(42, 0) : 0 });
  }
  const [a, b] = v;
  if (v.length === 2 && a && b && Math.abs(a.bulge) === 1 && a.bulge === b.bulge) {
    return {
      shape: filledCircle((a.x + b.x) / 2, (a.y + b.y) / 2, Math.hypot(b.x - a.x, b.y - a.y) / 2),
      approximated: false,
    };
  }
  const points: number[] = [];
  let approximated = false;
  for (let i = 0; i < v.length; i++) {
    const from = v[i];
    const to = v[(i + 1) % v.length];
    if (!from || !to) continue;
    points.push(from.x, from.y);
    if (from.bulge !== 0 && (from.x !== to.x || from.y !== to.y)) {
      const arc = bulgeArc(from.x, from.y, to.x, to.y, from.bulge);
      const curve = sampleEllipse(arc.cx, arc.cy, arc.r, 0, 0, arc.r, arc.start, arc.span);
      const inner = curve.length / 2 - 1;
      for (let k = 1; k < inner; k++) {
        const at = from.bulge > 0 ? k : inner - k;
        points.push(curve[at * 2] ?? 0, curve[at * 2 + 1] ?? 0);
      }
      approximated = true;
      if (points.length > 2_000_000) fail('dxfTooManyEntities', 'hatch boundary too large');
    }
  }
  return points.length >= 4 ? { shape: filledPolygon(points), approximated } : null;
}

/** Ein Randstück als Punktfolge; unbekannt → `null`. */
function edgePoints(c: Cursor): number[] | null {
  const type = c.take(72);
  if (type === 1) return [c.take(10), c.take(20), c.take(11), c.take(21)];
  if (type === 2 || type === 3) {
    const cx = c.take(10);
    const cy = c.take(20);
    const ux = type === 2 ? 0 : c.take(11);
    const uy = type === 2 ? 0 : c.take(21);
    const size = c.take(40);
    const from = (c.take(50) * Math.PI) / 180;
    const to = (c.take(51) * Math.PI) / 180;
    const ccw = c.take(73, 1) !== 0;
    let span = to - from;
    if (span <= 1e-9) span += 2 * Math.PI;
    span = Math.min(span, 2 * Math.PI);
    // Im Uhrzeigersinn zählen die Winkel gespiegelt.
    const sign = ccw ? 1 : -1;
    const [ax, ay] = type === 2 ? [size, 0] : [ux, uy];
    const [bx, by] = type === 2 ? [0, size] : [-uy * size, ux * size];
    return sampleEllipse(cx, cy, ax, ay, bx, by, from * sign, span * sign);
  }
  if (type === 4) {
    const degree = c.take(94);
    c.take(73, 0);
    c.take(74, 0);
    const nKnots = c.count(95);
    const nControl = c.count(96);
    const knots: number[] = [];
    for (let i = 0; i < nKnots && c.peek() === 40; i++) knots.push(c.take(40));
    const control: number[] = [];
    const weights: number[] = [];
    for (let i = 0; i < nControl && c.peek() === 10; i++) {
      control.push(c.take(10), c.take(20));
      if (c.peek() === 42) weights.push(c.take(42));
    }
    // Stützpunkte (neuere Stände); Gruppe 97 zählt sonst die Quellobjekte des Pfads.
    if (c.peek() === 97 && (c.peek(1) === 11 || c.peek(1) === 97)) {
      c.skip();
      while (c.peek() === 11 || c.peek() === 21 || c.peek() === 12 || c.peek() === 22) c.skip();
      while (c.peek() === 13 || c.peek() === 23) c.skip();
    }
    return sampleSpline(degree, knots, control, weights);
  }
  return null;
}

/** Randpfad aus einzelnen Stücken. */
function edgeLoop(c: Cursor): Loop | null {
  const n = c.count(93);
  // Vollkreis als einziges Randstück bleibt ein Kreis.
  if (n === 1) {
    const circle = c.fullCircle();
    if (circle) return { shape: circle, approximated: false };
  }
  const points: number[] = [];
  let approximated = false;
  for (let i = 0; i < n && c.peek() === 72; i++) {
    const edge = edgePoints(c);
    if (!edge) return null;
    if (edge.length > 4) approximated = true;
    // Gemeinsamen Punkt mit dem vorigen Stück nicht wiederholen.
    const joined =
      points.length >= 2 &&
      Math.abs((edge[0] ?? 0) - (points[points.length - 2] ?? 0)) < 1e-9 &&
      Math.abs((edge[1] ?? 0) - (points[points.length - 1] ?? 0)) < 1e-9;
    for (let k = joined ? 2 : 0; k < edge.length; k++) points.push(edge[k] ?? 0);
    if (points.length > 2_000_000) fail('dxfTooManyEntities', 'hatch boundary too large');
  }
  const size = points.length;
  if (size >= 8 && points[0] === points[size - 2] && points[1] === points[size - 1]) {
    points.length = size - 2;
  }
  return points.length >= 4 ? { shape: filledPolygon(points), approximated } : null;
}

/** Vollflächige Schraffur: je Randpfad eine gefüllte Fläche; Muster → leer (wird gemeldet). */
function hatchLoops(pairs: readonly Pair[]): Loop[] {
  if (num(pairs, 70) !== 1) return [];
  const start = pairs.findIndex((p) => p.code === 91);
  if (start < 0) return [];
  const c = new Cursor(pairs, start);
  const paths = c.count(91);
  const loops: Loop[] = [];
  for (let i = 0; i < paths && !c.done; i++) {
    const flags = c.take(92);
    if (Number.isNaN(flags)) break;
    const loop = flags & 2 ? polylineLoop(c) : edgeLoop(c);
    if (loop) loops.push(loop);
    const sources = c.count(97);
    for (let k = 0; k < sources && c.peek() === 330; k++) c.skip();
  }
  return loops;
}

function solidShape(pairs: readonly Pair[]): Shape {
  const corner = (i: number): [number, number] => [num(pairs, 10 + i), num(pairs, 20 + i)];
  // Reihenfolge im Format: 1, 2, 4, 3; beim Dreieck fallen 3 und 4 zusammen.
  const third = corner(2);
  const fourth = first(pairs, 13) === null ? third : corner(3);
  const points = [...corner(0), ...corner(1), ...fourth];
  if (fourth[0] !== third[0] || fourth[1] !== third[1]) points.push(...third);
  return filledPolygon(points);
}

/** `null` = Element-Art nicht unterstützt oder ohne darstellbaren Inhalt. */
export function parseEntity(entity: Entity, context: ParseContext): Prim[] | null {
  const { type, pairs } = entity;
  const nz = num(pairs, 230, 1);
  const tilted = Math.abs(num(pairs, 210)) > 1e-6 || Math.abs(num(pairs, 220)) > 1e-6;
  const flat =
    !tilted &&
    num(pairs, 39) === 0 &&
    num(pairs, 38) === 0 &&
    num(pairs, 30) === 0 &&
    (type === 'SPLINE' || type === 'HATCH' || num(pairs, 31) === 0);
  const base = {
    ...styleOf(pairs, context),
    mirrored: PlanarTypes.has(type) && !tilted && nz < 0,
    flattened: !flat,
    approximated: false,
  };
  const as = (shapes: (Shape | null)[]): Prim[] | null => {
    const result: Prim[] = [];
    for (const s of shapes) if (s) result.push({ ...base, ...s });
    return result.length > 0 ? result : null;
  };
  const insert = (block: string, placed: boolean): Prim => {
    const whole = (code: number): number => {
      const v = num(pairs, code, 1);
      return Number.isInteger(v) && v > 1 ? Math.min(v, 1_000_000) : 1;
    };
    return {
      ...base,
      kind: 'insert',
      block,
      x: placed ? 0 : num(pairs, 10),
      y: placed ? 0 : num(pairs, 20),
      sx: placed ? 1 : num(pairs, 41, 1),
      sy: placed ? 1 : num(pairs, 42, 1),
      rotation: placed ? 0 : num(pairs, 50),
      cols: placed ? 1 : whole(70),
      rows: placed ? 1 : whole(71),
      dx: num(pairs, 44),
      dy: num(pairs, 45),
      placed,
      disabled: false,
    };
  };

  switch (type) {
    case 'LINE':
      return as([
        {
          kind: 'line',
          x1: num(pairs, 10),
          y1: num(pairs, 20),
          x2: num(pairs, 11),
          y2: num(pairs, 21),
        },
      ]);
    case 'CIRCLE':
      return as([
        {
          kind: 'circle',
          cx: num(pairs, 10),
          cy: num(pairs, 20),
          r: num(pairs, 40),
          filled: false,
          outlined: true,
        },
      ]);
    case 'ARC':
      return as([
        {
          kind: 'arc',
          cx: num(pairs, 10),
          cy: num(pairs, 20),
          r: num(pairs, 40),
          start: num(pairs, 50),
          end: num(pairs, 51),
        },
      ]);
    case 'LWPOLYLINE':
      return as(polylineShapes(lwVertices(pairs), (num(pairs, 70) & 1) === 1));
    case 'POLYLINE': {
      const flags = num(pairs, 70);
      // 16 = Netz, 64 = Vielflächennetz
      if (flags & (16 | 64)) return null;
      const vertices: Vertex[] = [];
      for (const v of entity.vertices) {
        // 16 = Stützpunkt des Spline-Rahmens
        if (num(v, 70) & 16) continue;
        vertices.push({ x: num(v, 10), y: num(v, 20), bulge: num(v, 42) });
      }
      return as(polylineShapes(vertices, (flags & 1) === 1));
    }
    case 'ELLIPSE':
      return as([ellipseShape(pairs)]);
    case 'SPLINE': {
      const shape = splineShape(pairs);
      return shape ? [{ ...base, approximated: true, ...shape }] : null;
    }
    case 'TEXT':
      return as([textShape(pairs, context)]);
    case 'MTEXT':
      return as([mtextShape(pairs, context)]);
    case 'SOLID':
      return as([solidShape(pairs)]);
    case 'HATCH': {
      const loops = hatchLoops(pairs);
      if (loops.length === 0) return null;
      return loops.map((l) => ({ ...base, approximated: l.approximated, ...l.shape }));
    }
    case 'INSERT':
      return [insert(nameOf(pairs, 2, context), false)];
    case 'DIMENSION': {
      const block = nameOf(pairs, 2, context);
      return block ? [insert(block, true)] : null;
    }
    default:
      return null;
  }
}
