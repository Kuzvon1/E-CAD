import { LineTypePatterns, SymbolDefaults, type Coord, type SymbolDefinition } from '@ecad/core';

/**
 * SVG-Ausgabe aus der JSON-Geometrie (ADR 0014: JSON ist die Quelle, SVG wird nur erzeugt).
 * DOM-frei und deterministisch (gleiche Eingabe, gleiche Bytes), damit Golden-Dateien möglich sind.
 * Einheit der SVG-Koordinaten: 1/100 mm (wie das Symbolformat); `width`/`height` sind in mm.
 */
export interface SymbolSvgOptions {
  /** Anschlusspunkte (rote Kreise) mit Standardnamen zeichnen. Standard: true. */
  readonly showConnections?: boolean;
  /** Textplatzhalter (graue Schlüsselnamen) zeichnen. Standard: true. */
  readonly showTextSlots?: boolean;
  /** Rand um die Zeichnung (1/100 mm). Standard: 400. */
  readonly padding?: Coord;
}

export interface SymbolBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

const INK = '#000000';
const CONNECTION_COLOR = '#cc0000';
const SLOT_COLOR = '#888888';

/**
 * Gezeichnete Textplatzhalter. Der Querverweis-Platzhalter (Quelle `crossReference`, M4/ADR 0026) legt nur
 * die Lage des berechneten Querverweises fest; wie in core `layoutSymbolInstance` wird er nicht gezeichnet
 * und zählt nicht zum Hüllkörper (Golden-Dateien bleiben unverändert).
 */
const drawnTextSlots = (def: SymbolDefinition): SymbolDefinition['textSlots'] =>
  def.textSlots.filter((s) => s.source !== 'crossReference');

function num(n: number): string {
  const r = Math.round(n * 100) / 100;
  return String(Object.is(r, -0) ? 0 : r);
}

function esc(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

interface Anchored {
  readonly position: { readonly x: number; readonly y: number };
  readonly height: number;
  readonly rotation: number;
  readonly hAlign: 'left' | 'center' | 'right';
  readonly vAlign: 'top' | 'middle' | 'baseline' | 'bottom';
}

const anchors = { left: 'start', center: 'middle', right: 'end' } as const;
const baselines = {
  top: 'hanging',
  middle: 'central',
  baseline: 'alphabetic',
  bottom: 'text-after-edge',
} as const;

function textElement(
  a: Anchored,
  content: string,
  fill: string,
  height: number = a.height,
): string {
  const { x, y } = a.position;
  const rot =
    a.rotation === 0 ? '' : ` transform="rotate(${num(a.rotation / 1000)} ${num(x)} ${num(y)})"`;
  return (
    `<text x="${num(x)}" y="${num(y)}" font-size="${num(height)}" font-family="sans-serif"` +
    ` text-anchor="${anchors[a.hAlign]}" dominant-baseline="${baselines[a.vAlign]}"` +
    ` fill="${fill}" stroke="none"${rot}>${esc(content)}</text>`
  );
}

/** Grobe Textbreite für Hüllrechtecke (Zeichenzahl mal 0,6 mal Höhe). */
function textBox(a: Anchored, content: string): SymbolBounds {
  const w = content.length * a.height * 0.6;
  const x0 =
    a.hAlign === 'left'
      ? a.position.x
      : a.hAlign === 'right'
        ? a.position.x - w
        : a.position.x - w / 2;
  return {
    minX: x0,
    maxX: x0 + w,
    minY: a.position.y - a.height / 2,
    maxY: a.position.y + a.height / 2,
  };
}

/** Hüllrechteck der Zeichnung (Bögen konservativ als Vollkreis). Optional mit Textplatzhaltern. */
export function symbolBounds(def: SymbolDefinition, includeTextSlots = false): SymbolBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number): void => {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  };
  const addBox = (b: SymbolBounds): void => {
    add(b.minX, b.minY);
    add(b.maxX, b.maxY);
  };
  for (const g of def.graphics) {
    switch (g.kind) {
      case 'line':
        add(g.start.x, g.start.y);
        add(g.end.x, g.end.y);
        break;
      case 'polyline':
        g.points.forEach((p) => {
          add(p.x, p.y);
        });
        break;
      case 'rectangle':
        add(g.origin.x, g.origin.y);
        add(g.origin.x + g.width, g.origin.y + g.height);
        break;
      case 'circle':
      case 'arc':
        add(g.center.x - g.radius, g.center.y - g.radius);
        add(g.center.x + g.radius, g.center.y + g.radius);
        break;
      case 'text':
        addBox(textBox({ ...g, position: g.position }, g.content));
        break;
    }
  }
  for (const c of def.connections) add(c.position.x, c.position.y);
  if (includeTextSlots) for (const s of drawnTextSlots(def)) addBox(textBox(s, s.key));
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

function graphicElement(g: SymbolDefinition['graphics'][number]): string {
  if (g.kind === 'text') return textElement(g, g.content, INK);
  const width = g.stroke.width ?? SymbolDefaults.lineWidth;
  const dash = LineTypePatterns[g.stroke.lineType ?? 'solid'];
  const dashAttr =
    dash.length === 0 ? '' : ` stroke-dasharray="${dash.map((d) => num(d * width)).join(' ')}"`;
  const common = `stroke-width="${num(width)}"${dashAttr}`;
  const fill = (filled: boolean): string => (filled ? ` fill="${INK}"` : '');
  switch (g.kind) {
    case 'line':
      return `<line x1="${num(g.start.x)}" y1="${num(g.start.y)}" x2="${num(g.end.x)}" y2="${num(g.end.y)}" ${common}/>`;
    case 'polyline': {
      const pts = g.points.map((p) => `${num(p.x)},${num(p.y)}`).join(' ');
      return `<${g.closed ? 'polygon' : 'polyline'} points="${pts}" ${common}${g.closed ? fill(g.filled) : ''}/>`;
    }
    case 'rectangle':
      return `<rect x="${num(g.origin.x)}" y="${num(g.origin.y)}" width="${num(g.width)}" height="${num(g.height)}" ${common}${fill(g.filled)}/>`;
    case 'circle':
      return `<circle cx="${num(g.center.x)}" cy="${num(g.center.y)}" r="${num(g.radius)}" ${common}${fill(g.filled)}/>`;
    case 'arc': {
      // Winkel: 0° = +x, positiv im Uhrzeigersinn auf dem Bildschirm (y nach unten), siehe geometry.ts.
      const a0 = (g.startAngle / 1000) * (Math.PI / 180);
      const a1 = ((g.startAngle + g.sweepAngle) / 1000) * (Math.PI / 180);
      const sx = g.center.x + g.radius * Math.cos(a0);
      const sy = g.center.y + g.radius * Math.sin(a0);
      const ex = g.center.x + g.radius * Math.cos(a1);
      const ey = g.center.y + g.radius * Math.sin(a1);
      if (Math.abs(g.sweepAngle) >= 360_000) {
        return `<circle cx="${num(g.center.x)}" cy="${num(g.center.y)}" r="${num(g.radius)}" ${common}/>`;
      }
      const large = Math.abs(g.sweepAngle) > 180_000 ? 1 : 0;
      const sweep = g.sweepAngle > 0 ? 1 : 0;
      return `<path d="M${num(sx)} ${num(sy)}A${num(g.radius)} ${num(g.radius)} 0 ${large} ${sweep} ${num(ex)} ${num(ey)}" ${common}/>`;
    }
  }
}

/** SVG-Elemente der Symbolzeichnung (ohne umgebendes `<svg>`), je Element eine Zeile. */
export function symbolSvgElements(def: SymbolDefinition, options: SymbolSvgOptions = {}): string[] {
  const out: string[] = [];
  const graphics = def.graphics.map(graphicElement);
  out.push(`<g fill="none" stroke="${INK}" stroke-linecap="round" stroke-linejoin="round">`);
  out.push(...graphics.map((e) => `  ${e}`));
  out.push('</g>');
  if (options.showConnections ?? true) {
    out.push(`<g fill="none" stroke="${CONNECTION_COLOR}" stroke-width="15">`);
    for (const c of def.connections) {
      out.push(`  <circle cx="${num(c.position.x)}" cy="${num(c.position.y)}" r="60"/>`);
      if (c.defaultName !== '') {
        const lx = c.position.x - 100;
        const ly = c.position.y + (c.direction === 'down' ? -150 : 150);
        out.push(
          '  ' +
            textElement(
              {
                position: { x: lx, y: ly },
                height: 150,
                rotation: 0,
                hAlign: 'right',
                vAlign: 'middle',
              },
              c.defaultName,
              CONNECTION_COLOR,
            ),
        );
      }
    }
    out.push('</g>');
  }
  if (options.showTextSlots ?? true) {
    out.push(`<g fill="${SLOT_COLOR}">`);
    for (const s of drawnTextSlots(def)) out.push('  ' + textElement(s, s.key, SLOT_COLOR));
    out.push('</g>');
  }
  return out;
}

/** Vollständiges SVG-Dokument eines Symbols (Einheit 1/100 mm im viewBox, Größe in mm). */
export function symbolToSvg(def: SymbolDefinition, options: SymbolSvgOptions = {}): string {
  const pad = options.padding ?? 400;
  const b = symbolBounds(def, options.showTextSlots ?? true);
  const x = Math.floor(b.minX - pad);
  const y = Math.floor(b.minY - pad);
  const w = Math.ceil(b.maxX + pad) - x;
  const h = Math.ceil(b.maxY + pad) - y;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${num(w / 100)}mm" height="${num(h / 100)}mm">`,
    ...symbolSvgElements(def, options).map((e) => `  ${e}`),
    '</svg>',
    '',
  ].join('\n');
}

export interface CatalogSvgOptions {
  readonly columns?: number;
  /** Zellgröße in 1/100 mm. */
  readonly cellWidth?: Coord;
  readonly cellHeight?: Coord;
}

/** Übersichts-SVG aller Symbole (Sichtprüfung): Raster aus Zellen mit Schlüssel als Beschriftung. */
export function catalogToSvg(
  symbols: readonly SymbolDefinition[],
  options: CatalogSvgOptions = {},
): string {
  const cols = options.columns ?? 8;
  const cw = options.cellWidth ?? 4400;
  const ch = options.cellHeight ?? 3600;
  const rows = Math.max(1, Math.ceil(symbols.length / cols));
  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cols * cw} ${rows * ch}" width="${num((cols * cw) / 100)}mm" height="${num((rows * ch) / 100)}mm">`,
    `  <rect x="0" y="0" width="${cols * cw}" height="${rows * ch}" fill="#ffffff"/>`,
  ];
  symbols.forEach((def, i) => {
    const cx = (i % cols) * cw;
    const cy = Math.floor(i / cols) * ch;
    const b = symbolBounds(def);
    const dx = Math.round(cx + cw / 2 - (b.minX + b.maxX) / 2);
    const dy = Math.round(cy + (ch - 500) / 2 - (b.minY + b.maxY) / 2);
    lines.push(
      `  <rect x="${cx}" y="${cy}" width="${cw}" height="${ch}" fill="none" stroke="#dddddd" stroke-width="10"/>`,
    );
    lines.push(`  <g transform="translate(${dx} ${dy})">`);
    lines.push(...symbolSvgElements(def, { showTextSlots: false }).map((e) => `    ${e}`));
    lines.push('  </g>');
    lines.push(
      '  ' +
        textElement(
          {
            position: { x: cx + cw / 2, y: cy + ch - 250 },
            height: 180,
            rotation: 0,
            hAlign: 'center',
            vAlign: 'middle',
          },
          def.key,
          '#444444',
        ),
    );
  });
  lines.push('</svg>', '');
  return lines.join('\n');
}
