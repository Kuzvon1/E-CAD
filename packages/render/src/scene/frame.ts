import type {
  Box,
  DisplayItem,
  DrawCommand,
  EntityId,
  FrameLayout,
  Layer,
  Page,
  ResolvedStroke,
  TemplateGraphic,
  TextMetricsProvider,
  TitleBlockTemplate,
} from '@ecad/core';
import { BuiltinIds, computeFrameLayout, rotateVector } from '@ecad/core';
import type { FieldResolver } from './fields';
import { FallbackStroke } from './constants';
import { fontTextMetrics } from './fontWidths';
import { r } from './round';
import { textCommands } from './text';

/** Hüllkörper aus Zeichenbefehlen (nur für Rahmen/Schriftfeld; Objekte nutzen core). */
export function boundsOfCommands(
  commands: readonly DrawCommand[],
  metrics: TextMetricsProvider,
): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number, pad: number): void => {
    minX = Math.min(minX, x - pad);
    minY = Math.min(minY, y - pad);
    maxX = Math.max(maxX, x + pad);
    maxY = Math.max(maxY, y + pad);
  };
  for (const c of commands) {
    switch (c.op) {
      case 'line':
        add(c.x1, c.y1, c.stroke.width / 2);
        add(c.x2, c.y2, c.stroke.width / 2);
        break;
      case 'polyline':
        for (let i = 0; i < c.points.length; i += 2) {
          add(c.points[i] ?? 0, c.points[i + 1] ?? 0, (c.stroke?.width ?? 0) / 2);
        }
        break;
      case 'rect': {
        const p = (c.stroke?.width ?? 0) / 2;
        add(c.x, c.y, p);
        add(c.x + c.width, c.y + c.height, p);
        break;
      }
      case 'image':
        add(c.x, c.y, 0);
        add(c.x + c.width, c.y + c.height, 0);
        break;
      case 'circle':
      case 'arc': {
        const p = (c.stroke?.width ?? 0) / 2;
        add(c.cx - c.r, c.cy - c.r, p);
        add(c.cx + c.r, c.cy + c.r, p);
        break;
      }
      case 'text': {
        const w = metrics.measureLine(c.text, c.height, c.font) * c.scaleX;
        const x0 = c.hAlign === 'left' ? 0 : c.hAlign === 'center' ? -w / 2 : -w;
        for (const [dx, dy] of [
          [x0, -c.height],
          [x0 + w, -c.height],
          [x0, c.height * 0.25],
          [x0 + w, c.height * 0.25],
        ] as const) {
          const v = rotateVector(dx, dy, c.rotation);
          add(c.x + v.x, c.y + v.y, 0);
        }
        break;
      }
    }
  }
  return {
    minX: Math.floor(minX) + 0,
    minY: Math.floor(minY) + 0,
    maxX: Math.ceil(maxX) + 0,
    maxY: Math.ceil(maxY) + 0,
  };
}

export interface FrameBuildContext {
  readonly page: Page;
  readonly template: TitleBlockTemplate;
  readonly sheetWidth: number;
  readonly sheetHeight: number;
  readonly layers: ReadonlyMap<EntityId, Layer>;
  readonly metrics: TextMetricsProvider;
  readonly fields: FieldResolver;
  readonly translate: (key: string) => string;
}

function lineCmd(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  stroke: ResolvedStroke,
): DrawCommand {
  return { op: 'line', x1: r(x1), y1: r(y1), x2: r(x2), y2: r(y2), stroke };
}

/** Rahmen, Feldeinteilung und Schriftfeld als Display-Items (Quelle `frame`, Layer `frame`). */
export function buildFrameItems(ctx: FrameBuildContext): DisplayItem[] {
  const def = ctx.template.definition;
  const layer = ctx.layers.get(BuiltinIds.layers.frame);
  const color = layer?.color ?? FallbackStroke.color;
  const solid = (width: number): ResolvedStroke => ({
    color,
    width: Math.max(1, r(width)),
    lineType: 'solid',
  });
  const tb = def.titleBlock;
  let layout: FrameLayout;
  try {
    layout = computeFrameLayout(ctx.sheetWidth, ctx.sheetHeight, def.frame, {
      width: tb.width,
      height: tb.height,
    });
  } catch {
    // Unbrauchbares Layout (z. B. Ränder größer als das Blatt): nur die Blattkante zeichnen,
    // niemals werfen, damit die Seite bedienbar bleibt.
    const commands: DrawCommand[] = [
      {
        op: 'rect',
        x: 0,
        y: 0,
        width: ctx.sheetWidth,
        height: ctx.sheetHeight,
        stroke: solid(def.frame.lineWidth),
        fill: null,
      },
    ];
    return [
      {
        source: { type: 'frame' },
        layerId: BuiltinIds.layers.frame,
        bounds: boundsOfCommands(commands, ctx.metrics),
        commands,
      },
    ];
  }
  const items: DisplayItem[] = [];
  const push = (commands: DrawCommand[]): void => {
    if (commands.length === 0) return;
    items.push({
      source: { type: 'frame' },
      layerId: BuiltinIds.layers.frame,
      bounds: boundsOfCommands(commands, ctx.metrics),
      commands,
    });
  };

  // Rahmenlinien
  const lw = def.frame.lineWidth;
  const frameCmds: DrawCommand[] = [];
  if (layout.zones) {
    frameCmds.push({
      op: 'rect',
      x: layout.outer.x,
      y: layout.outer.y,
      width: layout.outer.width,
      height: layout.outer.height,
      stroke: solid(lw / 2),
      fill: null,
    });
  }
  frameCmds.push({
    op: 'rect',
    x: layout.inner.x,
    y: layout.inner.y,
    width: layout.inner.width,
    height: layout.inner.height,
    stroke: solid(lw),
    fill: null,
  });
  push(frameCmds);

  // Feldeinteilung
  if (layout.zones && def.frame.zones) {
    const zc: DrawCommand[] = [];
    const { outer, inner } = layout;
    const thin = solid(lw / 2);
    const th = def.frame.zones.textHeight;
    const label = (x: number, y: number, text: string): DrawCommand[] =>
      textCommands(
        {
          position: { x, y },
          content: text,
          height: th,
          rotation: 0,
          hAlign: 'center',
          vAlign: 'middle',
          font: 'standard',
        },
        color,
        ctx.metrics,
      );
    const midTop = outer.y + (inner.y - outer.y) / 2;
    const midBottom = inner.y + inner.height + (inner.y - outer.y) / 2;
    const midLeft = outer.x + (inner.x - outer.x) / 2;
    const midRight = inner.x + inner.width + (inner.x - outer.x) / 2;
    const bottomOuter = outer.y + outer.height;
    const rightOuter = outer.x + outer.width;
    layout.zones.columns.forEach((c, i) => {
      if (i > 0) {
        zc.push(lineCmd(c.start, outer.y, c.start, inner.y, thin));
        zc.push(lineCmd(c.start, inner.y + inner.height, c.start, bottomOuter, thin));
      }
      zc.push(...label(c.center, midTop, c.label), ...label(c.center, midBottom, c.label));
    });
    layout.zones.rows.forEach((z, i) => {
      if (i > 0) {
        zc.push(lineCmd(outer.x, z.start, inner.x, z.start, thin));
        zc.push(lineCmd(inner.x + inner.width, z.start, rightOuter, z.start, thin));
      }
      zc.push(...label(midLeft, z.center, z.label), ...label(midRight, z.center, z.label));
    });
    push(zc);
  }

  // Schriftfeld
  const o = layout.titleBlockOrigin;
  const tc: DrawCommand[] = [];
  const graphic = (g: TemplateGraphic): void => {
    switch (g.kind) {
      case 'line':
        tc.push(
          lineCmd(o.x + g.start.x, o.y + g.start.y, o.x + g.end.x, o.y + g.end.y, {
            color,
            width: Math.max(1, r(g.width)),
            lineType: g.lineType,
          }),
        );
        break;
      case 'rectangle':
        tc.push({
          op: 'rect',
          x: r(o.x + g.origin.x),
          y: r(o.y + g.origin.y),
          width: r(g.width),
          height: r(g.height),
          stroke: solid(g.lineWidth),
          fill: g.fill,
        });
        break;
      case 'image':
        tc.push({
          op: 'image',
          x: r(o.x + g.origin.x),
          y: r(o.y + g.origin.y),
          width: r(g.width),
          height: r(g.height),
          quarterTurns: g.quarterTurns,
          mirrored: g.mirrored,
          image: g.image,
        });
        break;
      case 'text': {
        const t = g.labelKey === null ? '' : ctx.translate(g.labelKey);
        const content = t === '' || t === g.labelKey ? g.content : t;
        tc.push(
          ...textCommands(
            { ...g, position: { x: o.x + g.position.x, y: o.y + g.position.y }, content },
            color,
            ctx.metrics,
          ),
        );
        break;
      }
    }
  };
  tb.graphics.forEach(graphic);
  for (const f of tb.fields) {
    const text = ctx.fields.resolve(f.source);
    if (text === '') continue;
    tc.push(
      ...textCommands(
        {
          position: { x: o.x + f.position.x, y: o.y + f.position.y },
          content: text,
          height: f.height,
          rotation: 0,
          hAlign: f.hAlign,
          vAlign: f.vAlign,
          font: f.font,
          maxWidth: f.maxWidth,
        },
        color,
        // Gestaucht wird nach der wirklichen Schriftbreite, sonst ragt ein langer Titel aus dem Feld.
        f.maxWidth === null ? ctx.metrics : fontTextMetrics,
      ),
    );
  }
  push(tc);
  return items;
}
