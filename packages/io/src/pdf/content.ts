import type { DrawCommand, ImageDrawCommand, PageDisplayList, ResolvedStroke } from '@ecad/core';
import { LineTypePatterns, StandardFontMetrics, imagePlaceholderCommands } from '@ecad/core';
import { codePoints } from '../bytes';
import { imageMatrix } from './images';
import type { TrueTypeFont } from './truetype';

/**
 * Inhaltsstrom einer Seite. Koordinaten bleiben in 1/100 mm mit y nach unten: Eine Seitentransformation
 * (`cm`) bildet sie auf PDF-Punkte mit y nach oben ab. Dadurch stehen ganzzahlige Koordinaten der
 * Display-Liste unverändert im Strom, nur Bögen/Kreise (Bézier) und Text haben Nachkommastellen.
 */

/** pt je 1/100 mm. */
export const PointsPerUnit = 72 / 2540;

/** Feste Zahlendarstellung: höchstens `decimals` Nachkommastellen, ohne abschließende Nullen, nie `-0`. */
export function fmt(value: number, decimals = 3): string {
  if (Number.isInteger(value)) return String(value + 0);
  let s = value.toFixed(decimals);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  if (s === '-0') s = '0';
  return s;
}

function rgb(color: string): string {
  const v = (i: number): string => fmt(parseInt(color.slice(i, i + 2), 16) / 255);
  return `${v(1)} ${v(3)} ${v(5)}`;
}

/** Zeichen → Glyph-IDs, Sammlung der benutzten Glyphen und Zeichen (für Teilmenge/ToUnicode). */
export class GlyphCollector {
  /** Glyph-ID → erster Codepunkt (für ToUnicode). */
  readonly unicodeByGlyph = new Map<number, number>();
  /** Codepunkt → Glyph-ID (für die cmap der Teilmenge). */
  readonly glyphByCodePoint = new Map<number, number>();

  constructor(readonly font: TrueTypeFont) {}

  glyphs(text: string): number[] {
    const result: number[] = [];
    for (const cp of codePoints(text)) {
      let g = this.glyphByCodePoint.get(cp);
      if (g === undefined) {
        g = this.font.glyphForCodePoint(cp);
        this.glyphByCodePoint.set(cp, g);
        if (g !== 0 && !this.unicodeByGlyph.has(g)) this.unicodeByGlyph.set(g, cp);
      }
      result.push(g);
    }
    return result;
  }

  /** Benutzte Glyphen (ohne Komponenten), inkl. .notdef wenn ein Zeichen fehlt. */
  usedGlyphs(): number[] {
    return [...new Set(this.glyphByCodePoint.values())].sort((a, b) => a - b);
  }
}

class ContentBuilder {
  readonly lines: string[] = [];
  private strokeColor: string | null = null;
  private fillColor: string | null = null;
  private lineWidth: number | null = null;
  private dash: string | null = null;

  setStroke(s: ResolvedStroke): void {
    if (this.strokeColor !== s.color) {
      this.lines.push(`${rgb(s.color)} RG`);
      this.strokeColor = s.color;
    }
    if (this.lineWidth !== s.width) {
      this.lines.push(`${fmt(s.width)} w`);
      this.lineWidth = s.width;
    }
    const pattern = s.width > 0 ? LineTypePatterns[s.lineType] : [];
    const dash = `[${pattern.map((p) => fmt(p * s.width)).join(' ')}] 0 d`;
    if (this.dash !== dash) {
      this.lines.push(dash);
      this.dash = dash;
    }
  }

  setFill(color: string): void {
    if (this.fillColor !== color) {
      this.lines.push(`${rgb(color)} rg`);
      this.fillColor = color;
    }
  }
}

function p(x: number, y: number): string {
  return `${fmt(x)} ${fmt(y)}`;
}

/**
 * Bogen als kubische Bézier-Segmente (je ≤ 90°). Winkel in 1/1000 Grad, Konvention geometry.ts
 * (positiv von +x nach +y; im y-unten-System also im Uhrzeigersinn). `move` = Startpunkt anfahren.
 */
function arcPath(
  cx: number,
  cy: number,
  r: number,
  start: number,
  sweep: number,
  move: boolean,
): string[] {
  const out: string[] = [];
  const a0 = (start * Math.PI) / 180_000;
  const total = (sweep * Math.PI) / 180_000;
  const segments = Math.max(1, Math.ceil(Math.abs(sweep) / 90_000));
  const step = total / segments;
  const k = (4 / 3) * Math.tan(step / 4);
  if (move) out.push(`${p(cx + r * Math.cos(a0), cy + r * Math.sin(a0))} m`);
  for (let i = 0; i < segments; i++) {
    const s = a0 + step * i;
    const e = s + step;
    const cs = Math.cos(s);
    const ss = Math.sin(s);
    const ce = Math.cos(e);
    const se = Math.sin(e);
    const x0 = cx + r * cs;
    const y0 = cy + r * ss;
    const x3 = cx + r * ce;
    const y3 = cy + r * se;
    out.push(
      `${p(x0 - k * r * ss, y0 + k * r * cs)} ${p(x3 + k * r * se, y3 - k * r * ce)} ${p(x3, y3)} c`,
    );
  }
  return out;
}

function paint(b: ContentBuilder, stroke: ResolvedStroke | null, fill: string | null): string {
  if (fill !== null) b.setFill(fill);
  if (stroke !== null) b.setStroke(stroke);
  if (fill !== null && stroke !== null) return 'B';
  if (fill !== null) return 'f';
  if (stroke !== null) return 'S';
  return 'n';
}

function textCommand(
  b: ContentBuilder,
  c: Extract<DrawCommand, { op: 'text' }>,
  glyphs: GlyphCollector,
  fontName: string,
): void {
  if (c.text.length === 0) return;
  const font = glyphs.font;
  const gids = glyphs.glyphs(c.text);
  const size = c.height / StandardFontMetrics.capHeightRatio;
  let advance = 0;
  for (const g of gids) advance += font.advances[g] ?? 0;
  const width = (advance / font.unitsPerEm) * size;
  const dx = c.hAlign === 'left' ? 0 : c.hAlign === 'center' ? -width / 2 : -width;
  const angle = (c.rotation * Math.PI) / 180_000;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // Textmatrix im y-unten-System: Drehung · Stauchung · Spiegelung (Glyphen stehen aufrecht).
  const a = cos * c.scaleX;
  const bb = sin * c.scaleX;
  const e = c.x + a * dx;
  const f = c.y + bb * dx;
  b.setFill(c.color);
  const hex = gids.map((g) => g.toString(16).toUpperCase().padStart(4, '0')).join('');
  b.lines.push(
    'BT',
    `/${fontName} ${fmt(size)} Tf`,
    `${fmt(a, 6)} ${fmt(bb, 6)} ${fmt(sin, 6)} ${fmt(-cos, 6)} ${fmt(e)} ${fmt(f)} Tm`,
    `<${hex}> Tj`,
    'ET',
  );
}

/** Ressourcenname des Bildes; `null` = keine Daten, dann Rahmen mit Kreuz. */
export type ImageNames = (command: ImageDrawCommand) => string | null;

function drawCommand(
  b: ContentBuilder,
  c: DrawCommand,
  glyphs: GlyphCollector,
  fontName: string,
  images: ImageNames,
): void {
  switch (c.op) {
    case 'line':
      b.setStroke(c.stroke);
      b.lines.push(`${p(c.x1, c.y1)} m ${p(c.x2, c.y2)} l S`);
      return;
    case 'polyline': {
      const fill = c.closed ? c.fill : null;
      const op = paint(b, c.stroke, fill);
      if (op === 'n') return;
      const parts = [`${p(c.points[0] ?? 0, c.points[1] ?? 0)} m`];
      for (let i = 2; i < c.points.length; i += 2)
        parts.push(`${p(c.points[i] ?? 0, c.points[i + 1] ?? 0)} l`);
      if (c.closed) parts.push('h');
      parts.push(op);
      b.lines.push(parts.join(' '));
      return;
    }
    case 'rect': {
      const op = paint(b, c.stroke, c.fill);
      if (op === 'n') return;
      b.lines.push(`${p(c.x, c.y)} ${p(c.width, c.height)} re ${op}`);
      return;
    }
    case 'image': {
      const name = images(c);
      if (name === null) {
        for (const part of imagePlaceholderCommands(c)) {
          drawCommand(b, part, glyphs, fontName, images);
        }
      } else {
        b.lines.push(`q ${imageMatrix(c).join(' ')} cm /${name} Do Q`);
      }
      return;
    }
    case 'circle': {
      const op = paint(b, c.stroke, c.fill);
      if (op === 'n') return;
      b.lines.push([...arcPath(c.cx, c.cy, c.r, 0, 360_000, true), 'h', op].join(' '));
      return;
    }
    case 'arc':
      if (c.sweepAngle === 0) return;
      b.setStroke(c.stroke);
      b.lines.push([...arcPath(c.cx, c.cy, c.r, c.startAngle, c.sweepAngle, true), 'S'].join(' '));
      return;
    case 'text':
      textCommand(b, c, glyphs, fontName);
      return;
  }
}

/** Seitengröße in pt (Breite, Höhe) mit fester Genauigkeit. */
export function pageSizePt(page: PageDisplayList): [string, string] {
  return [fmt(page.sheetWidth * PointsPerUnit), fmt(page.sheetHeight * PointsPerUnit)];
}

/** Erzeugt den unkomprimierten Inhaltsstrom einer Seite (ASCII). */
export function buildPageContent(
  page: PageDisplayList,
  glyphs: GlyphCollector,
  fontName: string,
  images: ImageNames = () => null,
): string {
  const b = new ContentBuilder();
  const [, height] = pageSizePt(page);
  b.lines.push(
    'q',
    `${fmt(PointsPerUnit, 9)} 0 0 ${fmt(-PointsPerUnit, 9)} 0 ${height} cm`,
    '0 J 1 j',
  );
  for (const item of page.items) {
    for (const c of item.commands) drawCommand(b, c, glyphs, fontName, images);
  }
  b.lines.push('Q');
  return `${b.lines.join('\n')}\n`;
}
