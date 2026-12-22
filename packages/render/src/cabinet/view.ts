import type {
  CabinetGraphic,
  CabinetGraphicRole,
  CabinetViewLayout,
  DrawCommand,
  Layer,
  ResolvedStroke,
  TextMetricsProvider,
} from '@ecad/core';
import { cabinetTextInput } from '@ecad/core';
import { SheetColor } from '../scene/constants';
import { resolveStroke, resolveTextColor } from '../scene/style';
import { textCommands } from '../scene/text';

/** Draws the graphics of `layoutCabinetView`. All geometry comes from core; only strokes and fills are chosen here. */

/** Line width per role as a factor of the layer line width (0.25 mm → 0.5 / 0.35 / 0.25 / 0.18 / 0.13 mm). */
const WidthFactors: Readonly<Record<CabinetGraphicRole, number>> = {
  surface: 2,
  device: 1.4,
  deviceFallback: 1.4,
  rail: 1,
  duct: 0.72,
  stripEntry: 0.52,
  dimension: 0.52,
  label: 1,
};

/** Devices cover the rail behind them. */
const Filled: ReadonlySet<CabinetGraphicRole> = new Set(['device', 'deviceFallback']);

function strokeOf(role: CabinetGraphicRole, layer: Layer | undefined): ResolvedStroke {
  const base = resolveStroke({ color: null, width: null, lineType: null }, layer);
  return {
    color: base.color,
    width: Math.max(1, Math.round(base.width * WidthFactors[role])),
    lineType: role === 'deviceFallback' ? 'dashed' : 'solid',
  };
}

function graphicCommands(
  graphic: CabinetGraphic,
  layer: Layer | undefined,
  metrics: TextMetricsProvider,
): readonly DrawCommand[] {
  switch (graphic.kind) {
    case 'line':
      return [
        {
          op: 'line',
          x1: graphic.start.x,
          y1: graphic.start.y,
          x2: graphic.end.x,
          y2: graphic.end.y,
          stroke: strokeOf(graphic.role, layer),
        },
      ];
    case 'rect':
      return [
        {
          op: 'rect',
          x: graphic.box.minX,
          y: graphic.box.minY,
          width: graphic.box.maxX - graphic.box.minX,
          height: graphic.box.maxY - graphic.box.minY,
          stroke: strokeOf(graphic.role, layer),
          fill: Filled.has(graphic.role) ? SheetColor : null,
        },
      ];
    case 'arrow':
      return [
        {
          op: 'polyline',
          points: graphic.points.flatMap((p) => [p.x, p.y]),
          closed: true,
          stroke: null,
          fill: strokeOf(graphic.role, layer).color,
        },
      ];
    case 'text':
      return textCommands(cabinetTextInput(graphic), resolveTextColor(null, layer), metrics);
  }
}

export function cabinetViewCommands(
  layout: CabinetViewLayout,
  layer: Layer | undefined,
  metrics: TextMetricsProvider,
): DrawCommand[] {
  return layout.graphics.flatMap((g) => graphicCommands(g, layer, metrics));
}
