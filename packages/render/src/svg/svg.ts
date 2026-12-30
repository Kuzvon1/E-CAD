import type { DrawBackend, DrawCommand, PageDisplayList, ResolvedStroke } from '@ecad/core';
import { LineTypePatterns, imagePlaceholderCommands } from '@ecad/core';
import { CapHeightRatio, StandardFontFamily } from '../scene/constants';
import { isCrossReferenceItem } from '../scene/crossReference';

/** Zahl ohne Gleitkommarauschen: Ganzzahlen unverändert, sonst höchstens 3 Nachkommastellen. */
function n(value: number): string {
  if (Number.isInteger(value)) return String(value + 0);
  return String(Number(value.toFixed(3)) + 0);
}

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function strokeAttrs(s: ResolvedStroke | null): string {
  if (!s) return ' stroke="none"';
  let out = ` stroke="${s.color}" stroke-width="${n(s.width)}"`;
  const pattern = LineTypePatterns[s.lineType];
  if (pattern.length > 0) {
    out += ` stroke-dasharray="${pattern.map((p) => n(p * s.width)).join(' ')}"`;
  }
  return out;
}

function fillAttr(fill: string | null): string {
  return ` fill="${fill ?? 'none'}"`;
}

function point(cx: number, cy: number, r: number, angle: number): [number, number] {
  const a = (angle * Math.PI) / 180_000;
  return [Math.round(cx + r * Math.cos(a)), Math.round(cy + r * Math.sin(a))];
}

/** SVG-Element (eine Zeile) für einen Zeichenbefehl. */
export function commandToSvg(c: DrawCommand): string {
  switch (c.op) {
    case 'line':
      return `<line x1="${n(c.x1)}" y1="${n(c.y1)}" x2="${n(c.x2)}" y2="${n(c.y2)}"${strokeAttrs(c.stroke)}/>`;
    case 'polyline': {
      const pts: string[] = [];
      for (let i = 0; i < c.points.length; i += 2) {
        pts.push(`${n(c.points[i] ?? 0)},${n(c.points[i + 1] ?? 0)}`);
      }
      const tag = c.closed ? 'polygon' : 'polyline';
      const fill = c.closed ? c.fill : null;
      const join = c.stroke ? ' stroke-linejoin="round"' : '';
      return `<${tag} points="${pts.join(' ')}"${fillAttr(fill)}${strokeAttrs(c.stroke)}${join}/>`;
    }
    case 'rect':
      return `<rect x="${n(c.x)}" y="${n(c.y)}" width="${n(c.width)}" height="${n(c.height)}"${fillAttr(c.fill)}${strokeAttrs(c.stroke)}/>`;
    case 'image':
      // M15: T3 – Bild einbetten oder verweisen; bis dahin Rahmen mit Kreuz.
      return imagePlaceholderCommands(c).map(commandToSvg).join('');
    case 'circle':
      return `<circle cx="${n(c.cx)}" cy="${n(c.cy)}" r="${n(c.r)}"${fillAttr(c.fill)}${strokeAttrs(c.stroke)}/>`;
    case 'arc': {
      const [x0, y0] = point(c.cx, c.cy, c.r, c.startAngle);
      const [x1, y1] = point(c.cx, c.cy, c.r, c.startAngle + c.sweepAngle);
      const large = Math.abs(c.sweepAngle) > 180_000 ? 1 : 0;
      const sweep = c.sweepAngle > 0 ? 1 : 0;
      return `<path d="M${n(x0)} ${n(y0)}A${n(c.r)} ${n(c.r)} 0 ${String(large)} ${String(sweep)} ${n(x1)} ${n(y1)}" fill="none"${strokeAttrs(c.stroke)}/>`;
    }
    case 'text': {
      const anchor = c.hAlign === 'left' ? 'start' : c.hAlign === 'center' ? 'middle' : 'end';
      const parts = [`translate(${n(c.x)} ${n(c.y)})`];
      if (c.rotation !== 0) parts.push(`rotate(${n(c.rotation / 1000)})`);
      if (c.scaleX !== 1) parts.push(`scale(${n(c.scaleX)} 1)`);
      return `<text transform="${parts.join(' ')}" font-family="${esc(StandardFontFamily)}" font-size="${n(c.height / CapHeightRatio)}" text-anchor="${anchor}" fill="${c.color}">${esc(c.text)}</text>`;
    }
  }
}

/** SVG-Backend: sammelt Zeichenbefehle und liefert ein deterministisches SVG-Dokument. */
export interface SvgBackend extends DrawBackend {
  /** Beginnt eine Gruppe (z. B. je Display-Item), optional mit Attributen. */
  beginGroup(attributes: Readonly<Record<string, string>>): void;
  endGroup(): void;
  /** Das fertige SVG (nach `end`). */
  toString(): string;
}

export function createSvgBackend(): SvgBackend {
  let lines: string[] = [];
  let depth = 0;
  const pad = (): string => '  '.repeat(depth + 1);
  return {
    begin(w, h): void {
      lines = [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w / 100)}mm" height="${n(h / 100)}mm" viewBox="0 0 ${n(w)} ${n(h)}">`,
      ];
      depth = 0;
    },
    beginGroup(attributes): void {
      const attrs = Object.entries(attributes)
        .map(([k, v]) => ` ${k}="${esc(v)}"`)
        .join('');
      lines.push(`${pad()}<g${attrs}>`);
      depth++;
    },
    endGroup(): void {
      depth--;
      lines.push(`${pad()}</g>`);
    },
    draw(command): void {
      lines.push(pad() + commandToSvg(command));
    },
    end(): void {
      lines.push('</svg>');
    },
    toString(): string {
      return `${lines.join('\n')}\n`;
    },
  };
}

/** Display-Liste → SVG (Koordinaten = 1/100 mm als viewBox-Einheiten, Größe in mm). */
export function displayListToSvg(list: PageDisplayList): string {
  const b = createSvgBackend();
  b.begin(list.sheetWidth, list.sheetHeight);
  for (const item of list.items) {
    const attrs: Record<string, string> =
      item.source.type === 'object'
        ? isCrossReferenceItem(item)
          ? { 'data-object': item.source.objectId, 'data-layer': 'crossReferences' }
          : { 'data-object': item.source.objectId }
        : { 'data-source': item.source.type };
    b.beginGroup(attrs);
    for (const c of item.commands) b.draw(c);
    b.endGroup();
  }
  b.end();
  return b.toString();
}
