/** Blöcke auflösen: Mengen vorab berechnen, dann ohne Rekursion mit eigenem Stapel abbilden. */
import type { Color, DxfEntity, LineType } from '@ecad/core';
import { DxfImportLimits } from '@ecad/core';
import { ByBlock, type Prim } from './entities';
import {
  Identity,
  MirrorX,
  applyX,
  applyY,
  compose,
  degrees,
  isTranslation,
  normalizeDegrees,
  rotation,
  sampleEllipse,
  scaling,
  translate,
  type Matrix,
} from './geometry';
import { fail } from './scan';

export interface Block {
  readonly baseX: number;
  readonly baseY: number;
  readonly prims: Prim[];
}

export const ResolveLimits = {
  /** Zahlen aller Linienzüge zusammen. */
  maxCoordinates: 4_000_000,
  /** Schritte beim Auflösen (auch leere Verweise). */
  maxSteps: 5_000_000,
} as const;

type Insert = Extract<Prim, { kind: 'insert' }>;

export interface Tally {
  invalid: number;
  approximated: number;
  flattened: number;
  readonly skippedBlocks: Set<string>;
}

export const blockKey = (name: string): string => name.toUpperCase();

const TooMany = DxfImportLimits.maxEntities + 1;

/** Verweise, die eine Schleife schließen, abschalten (Tiefensuche mit eigenem Stapel). */
function cutCycles(blocks: ReadonlyMap<string, Block>, tally: Tally): void {
  const state = new Map<string, 'open' | 'done'>();
  for (const root of blocks.keys()) {
    if (state.has(root)) continue;
    const stack: { key: string; next: number }[] = [{ key: root, next: 0 }];
    state.set(root, 'open');
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (!top) break;
      const prim = blocks.get(top.key)?.prims[top.next++];
      if (!prim) {
        state.set(top.key, 'done');
        stack.pop();
        continue;
      }
      if (prim.kind !== 'insert') continue;
      const child = blockKey(prim.block);
      if (!blocks.has(child)) continue;
      const seen = state.get(child);
      if (seen === 'open') {
        prim.disabled = true;
        tally.skippedBlocks.add(prim.block);
      } else if (seen === undefined) {
        state.set(child, 'open');
        stack.push({ key: child, next: 0 });
      }
    }
  }
}

/** Elemente nach dem Auflösen (gesättigt), ohne die Verweise selbst. */
function expandedCount(prims: readonly Prim[], sizes: ReadonlyMap<string, number>): number {
  let n = 0;
  for (const p of prims) {
    if (p.kind !== 'insert') n += 1;
    else if (!p.disabled) n += p.cols * p.rows * (sizes.get(blockKey(p.block)) ?? 0);
    if (n >= TooMany) return TooMany;
  }
  return n;
}

/** Mengengrenze prüfen, bevor etwas aufgelöst wird. */
function checkSize(top: readonly Prim[], blocks: ReadonlyMap<string, Block>): void {
  let sizes = new Map<string, number>();
  // Je Durchlauf eine Verschachtelungsebene mehr.
  for (let depth = 0; depth < DxfImportLimits.maxBlockDepth; depth++) {
    const next = new Map<string, number>();
    for (const [key, block] of blocks) next.set(key, expandedCount(block.prims, sizes));
    sizes = next;
  }
  if (expandedCount(top, sizes) > DxfImportLimits.maxEntities) {
    fail('dxfTooManyEntities', `more than ${DxfImportLimits.maxEntities} entities`);
  }
}

interface Inherit {
  readonly matrix: Matrix;
  readonly layer: string;
  readonly color: Color | null;
  readonly lineWidth: number | null;
  readonly lineType: LineType | null;
}

interface Frame {
  readonly prims: readonly Prim[];
  readonly inherit: Inherit | null;
  readonly depth: number;
  next: number;
  /** Laufende Wiederholung eines Verweises. */
  repeat: { insert: Insert; block: Block; style: Omit<Inherit, 'matrix'>; index: number } | null;
}

export interface LayerStyle {
  readonly name: string;
  readonly color: Color;
  readonly lineWidth: number | null;
  readonly lineType: LineType;
}

const Max = DxfImportLimits.maxCoordinate;
const inRange = (v: number): boolean => Number.isFinite(v) && Math.abs(v) <= Max;

export function resolve(
  top: readonly Prim[],
  blocks: ReadonlyMap<string, Block>,
  layerOf: (name: string) => LayerStyle,
  tally: Tally,
): DxfEntity[] {
  cutCycles(blocks, tally);
  checkSize(top, blocks);
  const out: DxfEntity[] = [];
  let steps = 0;
  let coordinates = 0;
  const stack: Frame[] = [{ prims: top, inherit: null, depth: 0, next: 0, repeat: null }];

  const count = (points: number): void => {
    coordinates += points;
    if (coordinates > ResolveLimits.maxCoordinates) {
      fail('dxfTooManyEntities', 'too many polyline points');
    }
  };

  const emit = (prim: Prim, style: Omit<Inherit, 'matrix'>, matrix: Matrix): void => {
    // Vor dem Abbilden zählen: auch verworfene Kopien eines Linienzugs kosten Laufzeit.
    if (prim.kind === 'polyline') count(prim.points.length);
    const entity = transform(prim, style, prim.mirrored ? compose(matrix, MirrorX) : matrix, tally);
    if (!entity) return;
    // Aus Bögen und Ellipsen neu entstandene Linienzüge.
    if (entity.kind === 'polyline' && prim.kind !== 'polyline') count(entity.points.length);
    if (out.length >= DxfImportLimits.maxEntities) {
      fail('dxfTooManyEntities', `more than ${DxfImportLimits.maxEntities} entities`);
    }
    out.push(entity);
  };

  /** Eigenschaften eines Elements, „Von Block“ und Layer 0 aufgelöst. */
  const styleIn = (prim: Prim, inherit: Inherit | null): Omit<Inherit, 'matrix'> => {
    const layer = layerOf(inherit && prim.layer === '0' ? inherit.layer : prim.layer);
    // „Von Block“: Wert des Verweises; „vom Layer“ des Verweises bei anderem Layer ausschreiben.
    const from = inherit && inherit.layer !== layer.name ? layerOf(inherit.layer) : null;
    return {
      layer: layer.name,
      color:
        prim.color === ByBlock
          ? inherit
            ? (inherit.color ?? from?.color ?? null)
            : null
          : prim.color,
      lineWidth:
        prim.lineWidth === ByBlock
          ? inherit
            ? (inherit.lineWidth ?? from?.lineWidth ?? null)
            : null
          : prim.lineWidth,
      lineType:
        prim.lineType === ByBlock
          ? inherit
            ? (inherit.lineType ?? from?.lineType ?? null)
            : null
          : prim.lineType,
    };
  };

  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (!frame) break;
    if (++steps > ResolveLimits.maxSteps) fail('dxfTooManyEntities', 'block expansion too large');
    const repeat = frame.repeat;
    if (repeat) {
      const { insert, block, style } = repeat;
      const i = repeat.index++;
      if (i >= insert.cols * insert.rows) {
        frame.repeat = null;
        continue;
      }
      const col = i % insert.cols;
      const row = Math.floor(i / insert.cols);
      let matrix = frame.inherit?.matrix ?? Identity;
      if (!insert.placed) {
        if (insert.mirrored) matrix = compose(matrix, MirrorX);
        matrix = compose(matrix, translate(insert.x, insert.y));
        matrix = compose(matrix, rotation(insert.rotation));
        if (col > 0 || row > 0) {
          matrix = compose(matrix, translate(col * insert.dx, row * insert.dy));
        }
        matrix = compose(matrix, scaling(insert.sx, insert.sy));
        matrix = compose(matrix, translate(-block.baseX, -block.baseY));
      }
      stack.push({
        prims: block.prims,
        inherit: { ...style, matrix },
        depth: frame.depth + 1,
        next: 0,
        repeat: null,
      });
      continue;
    }
    const prim = frame.prims[frame.next++];
    if (!prim) {
      stack.pop();
      continue;
    }
    if (prim.kind !== 'insert') {
      emit(prim, styleIn(prim, frame.inherit), frame.inherit?.matrix ?? Identity);
      continue;
    }
    if (prim.disabled) continue;
    const block = blocks.get(blockKey(prim.block));
    if (!block || frame.depth >= DxfImportLimits.maxBlockDepth) {
      tally.skippedBlocks.add(prim.block);
    } else if (prim.sx === 0 || prim.sy === 0) {
      tally.invalid++;
    } else if (block.prims.length > 0) {
      frame.repeat = { insert: prim, block, style: styleIn(prim, frame.inherit), index: 0 };
    }
  }
  return out;
}

/** Element abbilden; ungültige oder zu große Werte → `null` (gezählt). */
function transform(
  prim: Prim,
  style: Omit<Inherit, 'matrix'>,
  m: Matrix,
  tally: Tally,
): DxfEntity | null {
  const base = {
    layer: style.layer,
    color: style.color,
    lineWidth: style.lineWidth,
    lineType: style.lineType,
  };
  const moveOnly = isTranslation(m);
  const x = (px: number, py: number): number => applyX(m, px, py);
  const y = (px: number, py: number): number => applyY(m, px, py);
  const invalid = (): null => {
    tally.invalid++;
    return null;
  };
  let approximated = prim.approximated;
  const done = (entity: DxfEntity): DxfEntity => {
    if (approximated) tally.approximated++;
    if (prim.flattened) tally.flattened++;
    return entity;
  };
  const polyline = (
    points: number[],
    closed: boolean,
    filled: boolean,
    outlined: boolean,
  ): DxfEntity | null =>
    points.length >= 4 && points.every(inRange)
      ? done({ ...base, kind: 'polyline', points, closed, filled, outlined })
      : invalid();

  /** `c + cos t · u + sin t · v`: bleibt Kreis oder Bogen, wenn `u` und `v` gleich lang und senkrecht sind. */
  const conic = (
    cx: number,
    cy: number,
    ux: number,
    uy: number,
    vx: number,
    vy: number,
    from: number,
    span: number,
    filled: boolean,
    outlined: boolean,
  ): DxfEntity | null => {
    const u = Math.hypot(ux, uy);
    const v = Math.hypot(vx, vy);
    if (![cx, cy, u, v, from, span].every(inRange) || !(u > 0) || !(v > 0)) return invalid();
    const full = Math.abs(span) >= 2 * Math.PI - 1e-9;
    if (Math.abs(u - v) <= 1e-9 * u && Math.abs(ux * vx + uy * vy) <= 1e-9 * u * u) {
      if (full) return done({ ...base, kind: 'circle', cx, cy, r: u, filled, outlined });
      const turn = ux * vy - uy * vx > 0 ? 1 : -1;
      const axis = Math.atan2(uy, ux);
      // Immer gegen den Uhrzeigersinn: sonst am Ende beginnen.
      const a = axis + turn * from;
      const b = axis + turn * (from + span);
      const start = turn * span > 0 ? a : b;
      return done({
        ...base,
        kind: 'arc',
        cx,
        cy,
        r: u,
        startAngle: normalizeDegrees(degrees(start)),
        sweep: degrees(Math.abs(span)),
      });
    }
    approximated = true;
    const points = sampleEllipse(cx, cy, ux, uy, vx, vy, from, span);
    if (full) points.length -= 2;
    return polyline(points, full, filled, outlined);
  };

  /** Bild eines Richtungsvektors (ohne Verschiebung). */
  const dirX = (px: number, py: number): number => m[0] * px + m[2] * py;
  const dirY = (px: number, py: number): number => m[1] * px + m[3] * py;

  switch (prim.kind) {
    case 'line': {
      const x1 = x(prim.x1, prim.y1);
      const y1 = y(prim.x1, prim.y1);
      const x2 = x(prim.x2, prim.y2);
      const y2 = y(prim.x2, prim.y2);
      return [x1, y1, x2, y2].every(inRange)
        ? done({ ...base, kind: 'line', x1, y1, x2, y2 })
        : invalid();
    }
    case 'polyline': {
      let points = prim.points;
      if (m !== Identity) {
        points = [];
        for (let i = 0; i + 1 < prim.points.length; i += 2) {
          const px = prim.points[i] ?? NaN;
          const py = prim.points[i + 1] ?? NaN;
          points.push(x(px, py), y(px, py));
        }
      }
      return polyline(points, prim.closed, prim.filled, prim.outlined);
    }
    case 'circle': {
      const { r, filled, outlined } = prim;
      if (!(r > 0)) return invalid();
      const cx = x(prim.cx, prim.cy);
      const cy = y(prim.cx, prim.cy);
      if (moveOnly) {
        return [cx, cy, r].every(inRange)
          ? done({ ...base, kind: 'circle', cx, cy, r, filled, outlined })
          : invalid();
      }
      return conic(
        cx,
        cy,
        dirX(r, 0),
        dirY(r, 0),
        dirX(0, r),
        dirY(0, r),
        0,
        2 * Math.PI,
        filled,
        outlined,
      );
    }
    case 'arc': {
      const { r, start, end } = prim;
      if (!(r > 0) || !Number.isFinite(start) || !Number.isFinite(end)) return invalid();
      const sweep = normalizeDegrees(end - start) || 360;
      const cx = x(prim.cx, prim.cy);
      const cy = y(prim.cx, prim.cy);
      if (moveOnly && sweep < 360) {
        return [cx, cy, r].every(inRange)
          ? done({ ...base, kind: 'arc', cx, cy, r, startAngle: normalizeDegrees(start), sweep })
          : invalid();
      }
      const from = (start * Math.PI) / 180;
      const span = (sweep * Math.PI) / 180;
      return conic(cx, cy, dirX(r, 0), dirY(r, 0), dirX(0, r), dirY(0, r), from, span, false, true);
    }
    case 'ellipse': {
      const { ux, uy, vx, vy } = prim;
      return conic(
        x(prim.cx, prim.cy),
        y(prim.cx, prim.cy),
        dirX(ux, uy),
        dirY(ux, uy),
        dirX(vx, vy),
        dirY(vx, vy),
        prim.from,
        prim.span,
        false,
        true,
      );
    }
    case 'text': {
      let angle = prim.rotation;
      let height = prim.height;
      let hAlign = prim.hAlign;
      if (!moveOnly) {
        const r = (angle * Math.PI) / 180;
        let ax = dirX(Math.cos(r), Math.sin(r));
        let ay = dirY(Math.cos(r), Math.sin(r));
        const bx = dirX(-Math.sin(r), Math.cos(r));
        const by = dirY(-Math.sin(r), Math.cos(r));
        const cross = ax * by - ay * bx;
        const length = Math.hypot(ax, ay);
        height = (prim.height * Math.abs(cross)) / length;
        // Spiegelschrift gibt es nicht: Leserichtung umkehren, der Text bleibt an derselben Stelle.
        if (cross < 0) {
          ax = -ax;
          ay = -ay;
          hAlign = hAlign === 'left' ? 'right' : hAlign === 'right' ? 'left' : 'center';
        }
        angle = degrees(Math.atan2(ay, ax));
      }
      const tx = x(prim.x, prim.y);
      const ty = y(prim.x, prim.y);
      if (![tx, ty, height, angle].every(inRange) || !(height > 0)) return invalid();
      return done({
        ...base,
        kind: 'text',
        x: tx,
        y: ty,
        content: prim.content,
        height,
        rotation: normalizeDegrees(angle),
        hAlign,
        vAlign: prim.vAlign,
      });
    }
    case 'insert':
      return null;
  }
}
