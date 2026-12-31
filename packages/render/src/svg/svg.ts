import type {
  DrawBackend,
  DrawCommand,
  ImageBytesProvider,
  ImageDrawCommand,
  ImageRef,
  PageDisplayList,
  ResolvedStroke,
} from '@ecad/core';
import {
  LineTypePatterns,
  encodeBase64,
  imageHeaderFits,
  imagePlaceholderCommands,
} from '@ecad/core';
import { CapHeightRatio, StandardFontFamily } from '../scene/constants';
import { isCrossReferenceItem } from '../scene/crossReference';
import { unrotatedImageSize } from '../scene/imagePlacement';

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

/** Farbwert für ein Attribut; alles andere (etwa `url(…)`) wird schwarz. */
function color(value: string): string {
  return /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]+)$/.test(value) ? value : '#000000';
}

function strokeAttrs(s: ResolvedStroke | null): string {
  if (!s) return ' stroke="none"';
  let out = ` stroke="${color(s.color)}" stroke-width="${n(s.width)}"`;
  const pattern = LineTypePatterns[s.lineType];
  if (pattern.length > 0) {
    out += ` stroke-dasharray="${pattern.map((p) => n(p * s.width)).join(' ')}"`;
  }
  return out;
}

function fillAttr(fill: string | null): string {
  return ` fill="${fill === null ? 'none' : color(fill)}"`;
}

function point(cx: number, cy: number, r: number, angle: number): [number, number] {
  const a = (angle * Math.PI) / 180_000;
  return [Math.round(cx + r * Math.cos(a)), Math.round(cy + r * Math.sin(a))];
}

/** M15: Adresse eines Bilds (`data:` oder im Druckdokument `image/<hash>`), `null`: Daten fehlen. */
export type SvgImageHref = (image: ImageRef) => string | null;

export interface SvgImageOptions {
  /** Bilddaten zum Einbetten; ohne sie oder bei `null` erscheint der Rahmen mit Kreuz. */
  readonly images?: ImageBytesProvider | undefined;
}

/** `data:`-Adressen aus den Bilddaten, je Bild einmal gebildet. */
export function embeddedImageHref(images: ImageBytesProvider | undefined): SvgImageHref {
  const known = new Map<string, string | null>();
  return (ref) => {
    const { hash, format } = ref;
    let href = known.get(hash);
    if (href === undefined) {
      const bytes = images?.(hash) ?? null;
      href =
        bytes === null || !imageHeaderFits({ ref, bytes })
          ? null
          : `data:image/${format};base64,${encodeBase64(bytes)}`;
      known.set(hash, href);
    }
    return href;
  };
}

function imageToSvg(c: ImageDrawCommand, href: string): string {
  const size = unrotatedImageSize(c);
  const parts = [`translate(${n(c.x + c.width / 2)} ${n(c.y + c.height / 2)})`];
  if (c.quarterTurns !== 0) parts.push(`rotate(${n(c.quarterTurns * 90)})`);
  if (c.mirrored) parts.push('scale(-1 1)');
  return `<image href="${esc(href)}" x="${n(-size.width / 2)}" y="${n(-size.height / 2)}" width="${n(size.width)}" height="${n(size.height)}" preserveAspectRatio="none" transform="${parts.join(' ')}"/>`;
}

/** SVG-Element (eine Zeile) für einen Zeichenbefehl. */
export function commandToSvg(c: DrawCommand, imageHref?: SvgImageHref): string {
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
    case 'image': {
      const href = imageHref?.(c.image) ?? null;
      return href === null
        ? imagePlaceholderCommands(c)
            .map((p) => commandToSvg(p))
            .join('')
        : imageToSvg(c, href);
    }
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
      return `<text transform="${parts.join(' ')}" font-family="${esc(StandardFontFamily)}" font-size="${n(c.height / CapHeightRatio)}" text-anchor="${anchor}" fill="${color(c.color)}">${esc(c.text)}</text>`;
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

export function createSvgBackend(imageHref?: SvgImageHref): SvgBackend {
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
      lines.push(pad() + commandToSvg(command, imageHref));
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
export function displayListToSvg(list: PageDisplayList, options?: SvgImageOptions): string {
  const b = createSvgBackend(
    options?.images === undefined ? undefined : embeddedImageHref(options.images),
  );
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
