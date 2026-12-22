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

function strokeKey(s: ResolvedStroke, color: string, lineType: string): string {
  return `${color}|${String(s.width)}|${lineType}`;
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

  /** Nur Pfad (kein Zeichnen) für einen Befehl; Strich und Füllung getrennt behandelt. */
  private path(c: DrawCommand): void {
    const ctx = this.ctx;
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
      this.path(c);
      ctx.fill();
      this.fillCalls++;
    }
    const stroke = c.stroke;
    if (stroke !== null) {
      this.begin(stroke);
      this.path(c);
    }
  }

  private drawText(c: Extract<DrawCommand, { op: 'text' }>): void {
    const ctx = this.ctx;
    const screenHeight = c.height * this.opts.camera.scale;
    ctx.save();
    ctx.translate(c.x, c.y);
    if (c.rotation !== 0) ctx.rotate((c.rotation * Math.PI) / 180_000);
    if (c.scaleX !== 1) ctx.scale(c.scaleX, 1);
    ctx.fillStyle = this.colorFor(c.color);
    const bars =
      this.opts.textBars === true ||
      (this.opts.exactText !== true && screenHeight < TextBarThresholdPx);
    if (bars) {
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
