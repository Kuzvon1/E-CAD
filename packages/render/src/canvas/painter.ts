import type { Box, Camera, DrawCommand, ResolvedStroke, Viewport } from '@ecad/core';
import { LineTypePatterns, approximateTextMetrics } from '@ecad/core';
import { CapHeightRatio, StandardFontFamily } from '../scene/constants';
import type { Context2DLike } from './context';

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
  /** Druckausgabe: auch kleinste Texte als Schrift, nie als Balken. */
  readonly exactText?: boolean | undefined;
}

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
      break;
  }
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
      this.flush();
      this.drawText(c);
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

/** Höchstens so viele Teilpfade je Pfad im gebündelten Zeichnen (ADR 0075: wenige große Pfade). */
export const BundleSegmentsPerPath = 4000;

/**
 * Gebündeltes Zeichnen für das Nachzeichnen während einer Zoom-/Pan-Geste (ADR 0075): sammelt alles
 * und zeichnet bei `flush()` erst die Füllungen je Farbe, dann die Striche je Stil, dann alle Textbalken
 * je Farbe in einem Füllpfad, zuletzt die übrigen Texte. Die Zeichenreihenfolge verschiedener Farben
 * weicht damit ab; das Bild steht nur kurz. Nie für das volle Bild, den Export oder das Overlay.
 */
export class BundlePainter {
  private readonly fills = new Map<string, DrawCommand[]>();
  private readonly strokes = new Map<
    string,
    { stroke: ResolvedStroke; color: string; commands: DrawCommand[] }
  >();
  private readonly bars = new Map<string, TextCommand[]>();
  private texts: TextCommand[] = [];
  private readonly painter: CommandPainter;

  constructor(
    private readonly ctx: Context2DLike,
    private readonly opts: PaintOptions,
  ) {
    this.painter = new CommandPainter(ctx, opts);
  }

  get strokeCalls(): number {
    return this.painter.strokeCalls;
  }
  get fillCalls(): number {
    return this.painter.fillCalls;
  }
  get textCalls(): number {
    return this.painter.textCalls;
  }
  get barCalls(): number {
    return this.painter.barCalls;
  }

  draw(c: DrawCommand): void {
    if (c.op === 'text') {
      if (!isTextBar(c, this.opts)) this.texts.push(c);
      else {
        const group = this.bars.get(c.color);
        if (group) group.push(c);
        else this.bars.set(c.color, [c]);
      }
      return;
    }
    const fill = c.op === 'line' || c.op === 'arc' ? null : c.fill;
    if (fill !== null) {
      const group = this.fills.get(fill);
      if (group) group.push(c);
      else this.fills.set(fill, [c]);
    }
    const stroke = c.stroke;
    if (stroke !== null) {
      const key = strokeKey(stroke, stroke.color, 'solid');
      const group = this.strokes.get(key);
      if (group) group.commands.push(c);
      else this.strokes.set(key, { stroke, color: stroke.color, commands: [c] });
    }
  }

  flush(): void {
    const ctx = this.ctx;
    for (const [color, commands] of this.fills) {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (const c of commands) tracePath(ctx, c);
      ctx.fill();
      this.painter.fillCalls++;
    }
    for (const { stroke, color, commands } of this.strokes.values()) {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(
        stroke.width,
        1 / (this.opts.camera.scale * this.opts.viewport.devicePixelRatio),
      );
      ctx.setLineDash([]);
      for (let start = 0; start < commands.length; start += BundleSegmentsPerPath) {
        ctx.beginPath();
        const end = Math.min(commands.length, start + BundleSegmentsPerPath);
        for (let i = start; i < end; i++) {
          const c = commands[i];
          if (c !== undefined) tracePath(ctx, c);
        }
        ctx.stroke();
        this.painter.strokeCalls++;
      }
    }
    for (const [color, group] of this.bars) {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (const c of group) this.traceBar(c);
      ctx.fill();
      this.painter.barCalls += group.length;
    }
    for (const c of this.texts) this.painter.draw(c);
    this.fills.clear();
    this.strokes.clear();
    this.bars.clear();
    this.texts = [];
  }

  /** Textbalken als Viereck in Seitenkoordinaten (ohne `save`/`translate`/`restore`). */
  private traceBar(c: TextCommand): void {
    const ctx = this.ctx;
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
}

/** Überschneidung zweier Boxen (inklusive Berührung). */
export function boxesIntersect(a: Box, b: Box): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}
