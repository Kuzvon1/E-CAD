import type { Box, Camera, DisplayItem, DrawCommand, Viewport } from '@ecad/core';
import { approximateTextMetrics } from '@ecad/core';
import { CapHeightRatio } from '../scene/constants';
import { fontAdvances } from '../scene/fontWidths';
import { FontUnitsPerEm } from '../scene/fontWidths.data';
import type { Context2DLike } from './context';

/** Kantenlänge einer Kachel in Gerätepixeln. */
export const DamageTilePx = 32;
/**
 * Ist ein größerer Anteil der Fläche betroffen, wird die ganze Szene gezeichnet: Der Ausschnitt aus vielen
 * Kacheln kostet dann mehr, als er spart (gemessen mit allem ausgewählt: 430 statt 310 ms je Schritt).
 */
export const DamageMaxShare = 0.3;
/** Ändern sich in einem Schritt mehr Items, wird gar nicht erst gesammelt. */
export const DamageMaxItems = 500;
/** Zugabe für Kantenglättung und die Mindestbreite von einem Gerätepixel. */
const PadPx = 2;
/** Angenommene Breite (Geviert) für Zeichen außerhalb der gebündelten Schrift: lieber zu breit. */
const FallbackAdvanceEm = 1.5;

type Visit = (minX: number, minY: number, maxX: number, maxY: number) => void;
type TextCommand = Extract<DrawCommand, { op: 'text' }>;

/** Tatsächliche Textbreite mit reichlich Zugabe; die Hüllkörper aus core sind nur genähert. */
function inkWidth(c: TextCommand): number {
  const advances = fontAdvances();
  let units = 0;
  for (const char of c.text) {
    units += advances.get(char.codePointAt(0) ?? 0) ?? FallbackAdvanceEm * FontUnitsPerEm;
  }
  return Math.max(
    (units * c.height) / (FontUnitsPerEm * CapHeightRatio),
    approximateTextMetrics.measureLine(c.text, c.height, c.font),
  );
}

function visitText(c: TextCommand, visit: Visit): void {
  const w = inkWidth(c);
  const left = c.hAlign === 'left' ? 0 : c.hAlign === 'center' ? -w / 2 : -w;
  const side = c.height * 0.3;
  const x0 = (left - side) * c.scaleX;
  const x1 = (left + w + side) * c.scaleX;
  // Akzente über der Versalhöhe, Unterlängen unter der Grundlinie
  const y0 = -c.height * 1.7;
  const y1 = c.height * 0.6;
  // gedrehtes Rechteck: Mitte und halbe Ausdehnung
  const a = (c.rotation * Math.PI) / 180_000;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const hw = Math.abs(x1 - x0) / 2;
  const hh = (y1 - y0) / 2;
  const cx = c.x + mx * cos - my * sin;
  const cy = c.y + mx * sin + my * cos;
  const ex = hw * Math.abs(cos) + hh * Math.abs(sin);
  const ey = hw * Math.abs(sin) + hh * Math.abs(cos);
  visit(cx - ex, cy - ey, cx + ex, cy + ey);
}

/** Gezeichnete Flächen eines Befehls in Seitenkoordinaten; offene Linienzüge je Abschnitt. */
function visitCommand(c: DrawCommand, visit: Visit): void {
  if (c.op === 'text') {
    visitText(c, visit);
    return;
  }
  if (c.op === 'image') {
    visit(c.x, c.y, c.x + c.width, c.y + c.height);
    return;
  }
  const h = (c.stroke?.width ?? 0) / 2;
  const segment = (x1: number, y1: number, x2: number, y2: number): void => {
    visit(Math.min(x1, x2) - h, Math.min(y1, y2) - h, Math.max(x1, x2) + h, Math.max(y1, y2) + h);
  };
  switch (c.op) {
    case 'line':
      segment(c.x1, c.y1, c.x2, c.y2);
      break;
    case 'polyline': {
      const p = c.points;
      if (c.closed || c.fill !== null || p.length < 4) {
        const xs = p.filter((_, i) => i % 2 === 0);
        const ys = p.filter((_, i) => i % 2 === 1);
        if (xs.length > 0) {
          segment(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
        }
        break;
      }
      for (let i = 0; i + 3 < p.length; i += 2) {
        segment(p[i] ?? 0, p[i + 1] ?? 0, p[i + 2] ?? 0, p[i + 3] ?? 0);
      }
      break;
    }
    case 'rect':
      segment(c.x, c.y, c.x + c.width, c.y + c.height);
      break;
    case 'circle':
    case 'arc':
      segment(c.cx - c.r, c.cy - c.r, c.cx + c.r, c.cy + c.r);
      break;
  }
}

/** Gezeichneter Hüllkörper je Item; Items sind unveränderlich, geänderte sind neue Objekte. */
const paintBoxes = new WeakMap<DisplayItem, Box>();

/** Fläche, die das Item tatsächlich bemalt (mit echter Textbreite), in Seitenkoordinaten. */
export function paintBox(item: DisplayItem): Box {
  const known = paintBoxes.get(item);
  if (known !== undefined) return known;
  let { minX, minY, maxX, maxY } = item.bounds;
  const extend: Visit = (x0, y0, x1, y1) => {
    if (x0 < minX) minX = x0;
    if (y0 < minY) minY = y0;
    if (x1 > maxX) maxX = x1;
    if (y1 > maxY) maxY = y1;
  };
  for (const c of item.commands) visitCommand(c, extend);
  const box = { minX, minY, maxX, maxY };
  paintBoxes.set(item, box);
  return box;
}

/**
 * Betroffene Kacheln der Szene bei fester Kamera (ADR 0075, Nachtrag M13): alte und neue Lage der
 * geänderten Items. Die Kacheln liegen auf ganzen Gerätepixeln.
 */
export class DamageRegion {
  private readonly cols: number;
  private readonly rows: number;
  private readonly tiles: Uint8Array;
  private readonly k: number;
  private readonly ox: number;
  private readonly oy: number;
  /** Summentabelle für `hits`; `null`, solange noch Kacheln dazukommen. */
  private sums: Uint32Array | null = null;
  private marked = 0;

  constructor(
    camera: Camera,
    viewport: Viewport,
    private readonly width: number,
    private readonly height: number,
  ) {
    this.cols = Math.ceil(width / DamageTilePx);
    this.rows = Math.ceil(height / DamageTilePx);
    this.tiles = new Uint8Array(this.cols * this.rows);
    const dpr = viewport.devicePixelRatio;
    this.k = camera.scale * dpr;
    this.ox = dpr * (viewport.width / 2 - camera.center.x * camera.scale);
    this.oy = dpr * (viewport.height / 2 - camera.center.y * camera.scale);
  }

  /** Kachelbereich einer Fläche oder `null` außerhalb der Zeichenfläche. */
  private range(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
  ): readonly [number, number, number, number] | null {
    const tile = (v: number): number => Math.floor(v / DamageTilePx);
    const c0 = Math.max(0, tile(minX * this.k + this.ox - PadPx));
    const r0 = Math.max(0, tile(minY * this.k + this.oy - PadPx));
    const c1 = Math.min(this.cols - 1, tile(maxX * this.k + this.ox + PadPx));
    const r1 = Math.min(this.rows - 1, tile(maxY * this.k + this.oy + PadPx));
    return c0 > c1 || r0 > r1 ? null : [c0, r0, c1, r1];
  }

  add(item: DisplayItem): void {
    this.sums = null;
    for (const command of item.commands) {
      visitCommand(command, (minX, minY, maxX, maxY) => {
        const range = this.range(minX, minY, maxX, maxY);
        if (range === null) return;
        const [c0, r0, c1, r1] = range;
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            const i = r * this.cols + c;
            if (this.tiles[i] === 0) {
              this.tiles[i] = 1;
              this.marked++;
            }
          }
        }
      });
    }
  }

  get empty(): boolean {
    return this.marked === 0;
  }

  /** Anteil der betroffenen Kacheln. */
  get share(): number {
    return this.marked / Math.max(1, this.tiles.length);
  }

  private table(): Uint32Array {
    if (this.sums !== null) return this.sums;
    const w = this.cols + 1;
    const sums = new Uint32Array(w * (this.rows + 1));
    for (let r = 0; r < this.rows; r++) {
      let row = 0;
      for (let c = 0; c < this.cols; c++) {
        row += this.tiles[r * this.cols + c] ?? 0;
        sums[(r + 1) * w + c + 1] = (sums[r * w + c + 1] ?? 0) + row;
      }
    }
    this.sums = sums;
    return sums;
  }

  /** Das Item bemalt mindestens eine betroffene Kachel (auf seinen Hüllkörper bezogen). */
  hits(item: DisplayItem): boolean {
    // Der Hüllkörper des Items liegt in der bemalten Fläche: Trifft er, ist die genaue Rechnung unnötig.
    return this.touches(item.bounds) || this.touches(paintBox(item));
  }

  private touches(box: Box): boolean {
    const range = this.range(box.minX, box.minY, box.maxX, box.maxY);
    if (range === null) return false;
    const [c0, r0, c1, r1] = range;
    const sums = this.table();
    const w = this.cols + 1;
    const at = (r: number, c: number): number => sums[r * w + c] ?? 0;
    return at(r1 + 1, c1 + 1) - at(r0, c1 + 1) - at(r1 + 1, c0) + at(r0, c0) > 0;
  }

  /** Betroffene Kacheln als waagrechte Streifen in Gerätepixeln. */
  private strips(visit: Visit): void {
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        if (this.tiles[r * this.cols + c] === 0) continue;
        const from = c;
        while (c + 1 < this.cols && this.tiles[r * this.cols + c + 1] === 1) c++;
        visit(
          from * DamageTilePx,
          r * DamageTilePx,
          Math.min(this.width, (c + 1) * DamageTilePx),
          Math.min(this.height, (r + 1) * DamageTilePx),
        );
      }
    }
  }

  /** Beschränkt den Kontext auf die Kacheln und leert sie (Aufrufer klammert mit `save`/`restore`). */
  clipAndClear(ctx: Context2DLike): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    this.strips((x0, y0, x1, y1) => {
      ctx.rect(x0, y0, x1 - x0, y1 - y0);
    });
    ctx.clip();
    ctx.clearRect(0, 0, this.width, this.height);
  }

  /** Umschließende Fläche in Seitenkoordinaten (für das Raster). */
  bounds(): Box {
    let minX = this.width;
    let minY = this.height;
    let maxX = 0;
    let maxY = 0;
    this.strips((x0, y0, x1, y1) => {
      minX = Math.min(minX, x0);
      minY = Math.min(minY, y0);
      maxX = Math.max(maxX, x1);
      maxY = Math.max(maxY, y1);
    });
    // ein Gerätepixel Zugabe: Rasterpunkte auf der Kante ragen in die Kachel
    return {
      minX: (minX - 1 - this.ox) / this.k,
      minY: (minY - 1 - this.oy) / this.k,
      maxX: (maxX + 1 - this.ox) / this.k,
      maxY: (maxY + 1 - this.oy) / this.k,
    };
  }
}
