import type {
  Color,
  ConnectorObject,
  DisplayItem,
  DocumentState,
  DrawCommand,
  EntityId,
  JunctionObject,
  Layer,
  TextMetricsProvider,
  WireColorCode,
  WireObject,
} from '@ecad/core';
import {
  BuiltinIds,
  JunctionLimits,
  WireColorDisplayValues,
  layoutConnector,
  layoutJunction,
  layoutWire,
  wireLabelsEnabled,
  wireLabelTextInput,
} from '@ecad/core';
import { FallbackStroke } from './constants';
import { r } from './round';
import { resolveStroke } from './style';
import { graphicCommand, isLayerShown, symbolStroke, type PlainGraphic } from './symbol';
import { textCommands } from './text';

/**
 * Zeichenbefehle für Leitungen, Knoten, Potenzialverbinder und Unterbrechungsstellen (M3, T7).
 * Geometrie ausschließlich über core (`layoutWire`, `layoutJunction`, `layoutConnector`), damit Hüllkörper,
 * Hit-Test, Fang und Zeichnen übereinstimmen. Je Objekt genau ein Display-Item.
 */
export interface WiringBuildContext {
  readonly state: DocumentState;
  readonly layers: ReadonlyMap<EntityId, Layer>;
  readonly metrics: TextMetricsProvider;
  readonly purpose?: 'screen' | 'print' | undefined;
  /** Ansicht „Leitungen in Aderfarbe“ (`SceneContext.wireColors`). */
  readonly wireColors?: boolean | undefined;
}

/** Bildschirm-/Druckfarbe eines gespeicherten Farbwerts (erstes Kürzel) oder `null`. */
export function wireDisplayColor(color: string | null): Color | null {
  if (color === null || color.length < 2) return null;
  const code = color.slice(0, 2) as WireColorCode;
  return Object.prototype.hasOwnProperty.call(WireColorDisplayValues, code)
    ? WireColorDisplayValues[code]
    : null;
}

/** Werden die Beschriftungen der Leitungen dieser Seite gezeichnet (Projekteinstellung und Layer `wireLabels`)? */
export function wireLabelsShown(ctx: WiringBuildContext, pageId: EntityId): boolean {
  if (!wireLabelsEnabled(ctx.state, pageId)) return false;
  return isLayerShown(ctx.layers, BuiltinIds.layers.wireLabels, ctx.purpose);
}

/** Leitung: ein Linienzug, danach (optional) die Nummer auf Layer `wireLabels`. */
export function buildWireItem(wire: WireObject, ctx: WiringBuildContext): DisplayItem {
  const layout = layoutWire(ctx.state, wire, ctx.metrics);
  const layer = ctx.layers.get(wire.layerId);
  const base = resolveStroke(wire.stroke, layer);
  const colored = ctx.wireColors === true ? wireDisplayColor(wire.attributes.color) : null;
  const stroke = colored === null ? base : { ...base, color: colored };
  const commands: DrawCommand[] = [];
  if (layout.points.length >= 2) {
    const points: number[] = [];
    for (const p of layout.points) points.push(r(p.x), r(p.y));
    commands.push({ op: 'polyline', points, closed: false, stroke, fill: null });
  }
  if (layout.label !== null && wireLabelsShown(ctx, wire.pageId)) {
    const labelLayer = ctx.layers.get(BuiltinIds.layers.wireLabels);
    commands.push(
      ...textCommands(
        wireLabelTextInput(layout.label),
        labelLayer?.color ?? FallbackStroke.color,
        ctx.metrics,
      ),
    );
  }
  return {
    source: { type: 'object', objectId: wire.id },
    layerId: wire.layerId,
    bounds: layout.bounds,
    commands,
  };
}

/** Knoten: gefüllter Punkt (`JunctionLimits.dotRadius`) nur bei `drawDot`, sonst keine Befehle. */
export function buildJunctionItem(junction: JunctionObject, ctx: WiringBuildContext): DisplayItem {
  const layout = layoutJunction(ctx.state, junction);
  const layer = ctx.layers.get(junction.layerId);
  const commands: DrawCommand[] = layout.drawDot
    ? [
        {
          op: 'circle',
          cx: r(layout.position.x),
          cy: r(layout.position.y),
          r: JunctionLimits.dotRadius,
          stroke: null,
          fill: layer?.color ?? FallbackStroke.color,
        },
      ]
    : [];
  return {
    source: { type: 'object', objectId: junction.id },
    layerId: junction.layerId,
    bounds: layout.bounds,
    commands,
  };
}

/** Potenzialverbinder/Unterbrechungsstelle: feste Grafik aus core, dann die Beschriftung. */
export function buildConnectorItem(
  connector: ConnectorObject,
  ctx: WiringBuildContext,
): DisplayItem {
  const layout = layoutConnector(ctx.state, connector, ctx.metrics);
  const layer = ctx.layers.get(connector.layerId);
  const commands: DrawCommand[] = [];
  for (const g of layout.graphics) {
    const p = g as PlainGraphic;
    commands.push(graphicCommand(p, symbolStroke(p.stroke, layer, null)));
  }
  const color = layer?.color ?? FallbackStroke.color;
  for (const t of layout.texts) {
    commands.push(
      ...textCommands(
        {
          position: t.position,
          content: t.content,
          height: t.height,
          rotation: t.rotation,
          hAlign: t.hAlign,
          vAlign: t.vAlign,
          font: 'standard',
        },
        color,
        ctx.metrics,
      ),
    );
  }
  return {
    source: { type: 'object', objectId: connector.id },
    layerId: connector.layerId,
    bounds: layout.bounds,
    commands,
  };
}
