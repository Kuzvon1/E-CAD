import type {
  CableDefinitionObject,
  DisplayItem,
  DocumentState,
  DrawCommand,
  EntityId,
  Layer,
  TextMetricsProvider,
} from '@ecad/core';
import { layoutCableDefinition } from '@ecad/core';
import { FallbackStroke } from './constants';
import { resolveStroke } from './style';
import { graphicCommand, type PlainGraphic } from './symbol';
import { textCommands } from './text';

/**
 * Kabeldefinitionslinie (M5, ADR 0029): Geometrie und Beschriftung ausschließlich aus core
 * `layoutCableDefinition`, damit Hüllkörper, Hit-Test, Fang und Zeichnen übereinstimmen. Strich (Farbe,
 * Breite, Linienart) und Textfarbe vom Layer des Objekts (Standard: mitgelieferter Layer `cables`). Je Objekt genau ein Item.
 */
export interface CableDefinitionBuildContext {
  readonly state: DocumentState;
  readonly layers: ReadonlyMap<EntityId, Layer>;
  readonly metrics: TextMetricsProvider;
}

export function buildCableDefinitionItem(
  object: CableDefinitionObject,
  ctx: CableDefinitionBuildContext,
): DisplayItem {
  const layout = layoutCableDefinition(ctx.state, object, ctx.metrics);
  const layer = ctx.layers.get(object.layerId);
  const commands: DrawCommand[] = [];
  for (const g of layout.graphics) {
    const p = g as PlainGraphic;
    // Strich „nach Layer“ (Breite, Farbe, Linienart des Layers `cables`), wie Grafikobjekte
    const stroke = resolveStroke(
      { color: null, width: p.stroke.width, lineType: p.stroke.lineType },
      layer,
    );
    commands.push(graphicCommand(p, stroke));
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
    source: { type: 'object', objectId: object.id },
    layerId: object.layerId,
    bounds: layout.bounds,
    commands,
  };
}
