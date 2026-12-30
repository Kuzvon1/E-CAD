import type {
  Box,
  Camera,
  DrawCommand,
  ImageDrawCommand,
  ResolvedStroke,
  Viewport,
} from '@ecad/core';
import { LineTypePatterns, approximateTextMetrics, imagePlaceholderCommands } from '@ecad/core';
import { CapHeightRatio, StandardFontFamily } from '../scene/constants';
import { unrotatedImageSize } from '../scene/imagePlacement';
import type { Context2DLike } from './context';
import type { CanvasImageState, CanvasImages } from './images';

/** Bildschirmhöhe (CSS-Pixel), unter der Text als Balken gezeichnet wird (ADR 0007). */
export const TextBarThresholdPx = 3;
/** Höchstens so viele Teilpfade je `stroke()`-Aufruf. */
export const MaxSegmentsPerBatch = 50_000;

export interface PaintOptions {
  readonly camera: Camera;
  readonly viewport: Viewport;
  /** Ersetzt alle Farben (Auswahl/Hover im Overlay). */
  readonly colorOverride?: string | undefined;
  /** Zusätzliche Linienbreite in Gerätepixeln (Hervorhebung). */
  readonly extraWidthPx?: number | undefined;
  /** Interaktions-LOD: alle Texte als Balken. */
  readonly textBars?: boolean | undefined;
  /** Interaktions-LOD: Strichlinien durchgezogen. */
  readonly solidLines?: boolean | undefined;
  /**
   * Textbalken sammeln und erst bei `finish()` je Farbe in einem Füllpfad zeichnen (ADR 0075, nur
   * Zwischenbild): kein `save`/`restore` je Text, und Texte unterbrechen die Strichstapel nicht. Balken
   * liegen dann über allem.
   */
  readonly bundleBars?: boolean | undefined;
  /** Druckausgabe: auch kleinste Texte als Schrift, nie als Balken. */
  readonly exactText?: boolean | undefined;
  /** M15: Bildquelle; ohne sie erscheinen Bilder als Rahmen mit Kreuz. */
  readonly images?: CanvasImages | undefined;
}

/** Platz eines Bilds, dessen Daten noch unterwegs sind. */
export const ImageLoadingColor = '#d0d0d0';

/** Setzt die Basistransformation: danach gelten Seitenkoordinaten (1/100 mm). */
export function applyCameraTransform(ctx: Context2DLike, camera: Camera, viewport: Viewport): void {
  const k = camera.scale * viewport.devicePixelRatio;
  ctx.setTransform(
    k,
    0,
    0,
    k,
    viewport.devicePixelRatio * (viewport.width / 2 - camera.center.x * camera.scale),
    viewport.devicePixelRatio * (viewport.height / 2 - camera.center.y * camera.scale),
  );
}

type TextCommand = Extract<DrawCommand, { op: 'text' }>;

const OutlineStroke: ResolvedStroke = { color: '#808080', width: 25, lineType: 'solid' };

function isTextBar(c: TextCommand, opts: PaintOptions): boolean {
  return (
    opts.textBars === true ||
    (opts.exactText !== true && c.height * opts.camera.scale < TextBarThresholdPx)
  );
}

function strokeKey(s: ResolvedStroke, color: string, lineType: string): string {
  return `${color}|${String(s.width)}|${lineType}`;
}

/** Nur Pfad (kein Zeichnen) für einen Befehl; Strich und Füllung getrennt behandelt. */
function tracePath(ctx: Context2DLike, c: DrawCommand): void {
  switch (c.op) {
    case 'line':
      ctx.moveTo(c.x1, c.y1);
      ctx.lineTo(c.x2, c.y2);
      break;
    case 'polyline': {
      ctx.moveTo(c.points[0] ?? 0, c.points[1] ?? 0);
      for (let i = 2; i < c.points.length; i += 2)
        ctx.lineTo(c.points[i] ?? 0, c.points[i + 1] ?? 0);
      if (c.closed) ctx.closePath();
      break;
    }
    case 'rect':
      ctx.rect(c.x, c.y, c.width, c.height);
      break;
    case 'circle':
      ctx.moveTo(c.cx + c.r, c.cy);
      ctx.arc(c.cx, c.cy, c.r, 0, Math.PI * 2);
      break;
    case 'arc': {
      const a0 = (c.startAngle * Math.PI) / 180_000;
      const a1 = ((c.startAngle + c.sweepAngle) * Math.PI) / 180_000;
      ctx.moveTo(c.cx + c.r * Math.cos(a0), c.cy + c.r * Math.sin(a0));
      ctx.arc(c.cx, c.cy, c.r, a0, a1, c.sweepAngle < 0);
      break;
    }
    case 'text':
    case 'image':
      break;
  }
}

/** Textbalken als Viereck in Seitenkoordinaten (ohne `save`/`translate`/`restore`). */
function traceBar(ctx: Context2DLike, c: TextCommand): void {
  const w = approximateTextMetrics.measureLine(c.text, c.height, c.font);
  const left = c.hAlign === 'left' ? 0 : c.hAlign === 'center' ? -w / 2 : -w;
  // immer gleicher Umlaufsinn, sonst löschen sich überlappende Balken im Füllpfad aus
  const x0 = Math.min(left * c.scaleX, (left + w) * c.scaleX);
  const x1 = Math.max(left * c.scaleX, (left + w) * c.scaleX);
  const y0 = -c.height * 0.75;
  const y1 = -c.height * 0.25;
  if (c.rotation === 0) {
    ctx.rect(c.x + x0, c.y + y0, x1 - x0, y1 - y0);
    return;
  }
  const a = (c.rotation * Math.PI) / 180_000;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  ctx.moveTo(c.x + x0 * cos - y0 * sin, c.y + x0 * sin + y0 * cos);
  ctx.lineTo(c.x + x1 * cos - y0 * sin, c.y + x1 * sin + y0 * cos);
  ctx.lineTo(c.x + x1 * cos - y1 * sin, c.y + x1 * sin + y1 * cos);
  ctx.lineTo(c.x + x0 * cos - y1 * sin, c.y + x0 * sin + y1 * cos);
  ctx.closePath();
}

/**
 * Zeichnet Befehle mit Batching: aufeinanderfolgende reine Strichbefehle gleichen Stils landen in
 * einem Pfad (ein `stroke()`). Gefüllte Formen und Text unterbrechen den Stapel (Reihenfolge bleibt).
 */
export class CommandPainter {
  private batchKey: string | null = null;
  private batchSegments = 0;
  strokeCalls = 0;
  fillCalls = 0;
  textCalls = 0;
  barCalls = 0;
  imageCalls = 0;
  private readonly bars = new Map<string, TextCommand[]>();
  private readonly minWidth: number;

  constructor(
    private readonly ctx: Context2DLike,
    private readonly opts: PaintOptions,
  ) {
    const devScale = opts.camera.scale * opts.viewport.devicePixelRatio;
    this.minWidth = 1 / devScale;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
  }

  private lineWidthFor(s: ResolvedStroke): number {
    const extra = (this.opts.extraWidthPx ?? 0) * this.minWidth;
    return Math.max(s.width, this.minWidth) + extra;
  }

  private colorFor(c: string): string {
    return this.opts.colorOverride ?? c;
  }

  flush(): void {
    if (this.batchKey !== null) {
      this.ctx.stroke();
      this.strokeCalls++;
      this.batchKey = null;
      this.batchSegments = 0;
    }
  }

  /** Abschluss: offenen Strichstapel und die gesammelten Textbalken zeichnen. */
  finish(): void {
    this.flush();
    const ctx = this.ctx;
    for (const [color, group] of this.bars) {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (const c of group) traceBar(ctx, c);
      ctx.fill();
      this.barCalls += group.length;
    }
    this.bars.clear();
  }

  private begin(s: ResolvedStroke): void {
    const color = this.colorFor(s.color);
    const lineType = this.opts.solidLines === true ? 'solid' : s.lineType;
    const key = strokeKey(s, color, lineType);
    if (this.batchKey === key && this.batchSegments < MaxSegmentsPerBatch) {
      this.batchSegments++;
      return;
    }
    this.flush();
    const ctx = this.ctx;
    ctx.strokeStyle = color;
    ctx.lineWidth = this.lineWidthFor(s);
    ctx.setLineDash(LineTypePatterns[lineType].map((p) => p * s.width));
    ctx.beginPath();
    this.batchKey = key;
    this.batchSegments = 1;
  }

  draw(c: DrawCommand): void {
    const ctx = this.ctx;
    if (c.op === 'text') {
      if (this.opts.bundleBars === true && isTextBar(c, this.opts)) {
        const color = this.colorFor(c.color);
        const group = this.bars.get(color);
        if (group) group.push(c);
        else this.bars.set(color, [c]);
        return;
      }
      this.flush();
      this.drawText(c);
      return;
    }
    if (c.op === 'image') {
      this.drawImageCommand(c);
      return;
    }
    const fill = c.op === 'line' || c.op === 'arc' ? null : c.fill;
    if (fill !== null) {
      this.flush();
      ctx.fillStyle = this.colorFor(fill);
      ctx.beginPath();
      tracePath(ctx, c);
      ctx.fill();
      this.fillCalls++;
    }
    const stroke = c.stroke;
    if (stroke !== null) {
      this.begin(stroke);
      tracePath(ctx, c);
    }
  }

  /** Bild, grauer Platz oder Rahmen mit Kreuz. Wirft nie, auch nicht bei geschlossenem Bild. */
  private drawImageCommand(c: ImageDrawCommand): void {
    const box = { x: c.x, y: c.y, width: c.width, height: c.height };
    if (this.opts.colorOverride !== undefined) {
      // Hervorhebung: nur der Umriss, das Bild selbst bleibt sichtbar.
      this.draw({ op: 'rect', ...box, stroke: OutlineStroke, fill: null });
      return;
    }
    let state: CanvasImageState | undefined;
    try {
      state = this.opts.images?.get(c.image);
    } catch {
      state = undefined;
    }
    if (state?.status === 'loading') {
      this.draw({ op: 'rect', ...box, stroke: null, fill: ImageLoadingColor });
      return;
    }
    if (state?.status === 'ready') {
      this.flush();
      if (this.paintImage(c, state.image)) return;
    }
    for (const p of imagePlaceholderCommands(c)) this.draw(p);
  }

  private paintImage(c: ImageDrawCommand, image: CanvasImageSource): boolean {
    const ctx = this.ctx;
    const size = unrotatedImageSize(c);
    ctx.save();
    try {
      ctx.translate(c.x + c.width / 2, c.y + c.height / 2);
      if (c.quarterTurns !== 0) ctx.rotate((c.quarterTurns * Math.PI) / 2);
      if (c.mirrored) ctx.scale(-1, 1);
      ctx.drawImage(image, -size.width / 2, -size.height / 2, size.width, size.height);
      this.imageCalls++;
      return true;
    } catch {
      return false;
    } finally {
      ctx.restore();
    }
  }

  private drawText(c: TextCommand): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(c.x, c.y);
    if (c.rotation !== 0) ctx.rotate((c.rotation * Math.PI) / 180_000);
    if (c.scaleX !== 1) ctx.scale(c.scaleX, 1);
    ctx.fillStyle = this.colorFor(c.color);
    if (isTextBar(c, this.opts)) {
      // LOD: Balken statt Glyphen
      const w = approximateTextMetrics.measureLine(c.text, c.height, c.font);
      const x0 = c.hAlign === 'left' ? 0 : c.hAlign === 'center' ? -w / 2 : -w;
      ctx.fillRect(x0, -c.height * 0.75, w, c.height * 0.5);
      this.barCalls++;
    } else {
      ctx.font = `${String(c.height / CapHeightRatio)}px ${StandardFontFamily}`;
      ctx.textAlign = c.hAlign;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(c.text, 0, 0);
      this.textCalls++;
    }
    ctx.restore();
  }
}

/** Überschneidung zweier Boxen (inklusive Berührung). */
export function boxesIntersect(a: Box, b: Box): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}
