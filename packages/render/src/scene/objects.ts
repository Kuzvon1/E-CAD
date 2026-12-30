import type {
  Box,
  CabinetViewObject,
  DisplayItem,
  DocumentState,
  DrawCommand,
  EntityId,
  Language,
  Layer,
  PageObject,
  SymbolLayoutResolver,
  TextMetricsProvider,
} from '@ecad/core';
import { computeDimensionGeometry, getObjectBounds, layoutCabinetView } from '@ecad/core';
import { cabinetViewCommands } from '../cabinet/view';
import { r } from './round';
import { resolveStroke, resolveTextColor } from './style';
import { buildCableDefinitionItem } from './cableDefinition';
import { buildSymbolItem } from './symbol';
import { textCommands } from './text';
import { buildConnectorItem, buildJunctionItem, buildWireItem } from './wiring';

/** Eingaben zum Aufbau der Items eines Objekts. */
export interface ObjectBuildContext {
  readonly layers: ReadonlyMap<EntityId, Layer>;
  readonly metrics: TextMetricsProvider;
  readonly language: Language;
  /** Zweck (Layer-Sichtbarkeit der Symboltexte); Standard `screen`. */
  readonly purpose?: 'screen' | 'print' | undefined;
  /**
   * Auflösung von Symbolinstanzen (core `createSymbolLayoutResolver`). Fehlt sie, bleiben Symbolinstanzen
   * ohne Zeichenbefehle.
   */
  readonly symbolLayout?: SymbolLayoutResolver | undefined;
  /**
   * M3: Dokumentzustand für Leitungen, Knoten und Verbinder (Anker, Potenziale, Einstellungen), M5 auch für
   * Kabeldefinitionslinien (Kabel, Typ, Adern). Fehlt er,
   * bleiben diese Objekte ohne Zeichenbefehle (Hüllkörper wie core ohne Auflösung).
   */
  readonly state?: DocumentState | undefined;
  /** M3: Leitungen in Aderfarbe (`SceneContext.wireColors`). */
  readonly wireColors?: boolean | undefined;
}

/** Hüllkörper nach außen auf ganze 1/100 mm gerundet. */
export function integerBox(b: Box): Box {
  return {
    minX: Math.floor(b.minX) + 0,
    minY: Math.floor(b.minY) + 0,
    maxX: Math.ceil(b.maxX) + 0,
    maxY: Math.ceil(b.maxY) + 0,
  };
}

function commandsFor(object: PageObject, ctx: ObjectBuildContext): DrawCommand[] {
  const layer = ctx.layers.get(object.layerId);
  switch (object.kind) {
    case 'line':
      return [
        {
          op: 'line',
          x1: r(object.start.x),
          y1: r(object.start.y),
          x2: r(object.end.x),
          y2: r(object.end.y),
          stroke: resolveStroke(object.stroke, layer),
        },
      ];
    case 'polyline': {
      const points: number[] = [];
      for (const p of object.points) points.push(r(p.x), r(p.y));
      return [
        {
          op: 'polyline',
          points,
          closed: object.closed,
          stroke: resolveStroke(object.stroke, layer),
          fill: object.closed ? object.fill : null,
        },
      ];
    }
    case 'rectangle':
      return [
        {
          op: 'rect',
          x: r(object.origin.x),
          y: r(object.origin.y),
          width: r(object.width),
          height: r(object.height),
          stroke: resolveStroke(object.stroke, layer),
          fill: object.fill,
        },
      ];
    case 'image':
      return [
        {
          op: 'image',
          x: r(object.origin.x),
          y: r(object.origin.y),
          width: r(object.width),
          height: r(object.height),
          quarterTurns: object.quarterTurns,
          mirrored: object.mirrored,
          image: object.image,
        },
      ];
    case 'circle':
      return [
        {
          op: 'circle',
          cx: r(object.center.x),
          cy: r(object.center.y),
          r: r(object.radius),
          stroke: resolveStroke(object.stroke, layer),
          fill: object.fill,
        },
      ];
    case 'arc':
      return [
        {
          op: 'arc',
          cx: r(object.center.x),
          cy: r(object.center.y),
          r: r(object.radius),
          startAngle: r(object.startAngle),
          sweepAngle: r(object.sweepAngle),
          stroke: resolveStroke(object.stroke, layer),
        },
      ];
    case 'text':
      return textCommands(object, resolveTextColor(object.color, layer), ctx.metrics);
    case 'dimension': {
      const g = computeDimensionGeometry(object, { locale: ctx.language });
      const stroke = resolveStroke(object.stroke, layer);
      const out: DrawCommand[] = [];
      for (const e of g.extensionLines) {
        out.push({
          op: 'line',
          x1: r(e.start.x),
          y1: r(e.start.y),
          x2: r(e.end.x),
          y2: r(e.end.y),
          stroke,
        });
      }
      out.push({
        op: 'line',
        x1: r(g.dimensionLine.start.x),
        y1: r(g.dimensionLine.start.y),
        x2: r(g.dimensionLine.end.x),
        y2: r(g.dimensionLine.end.y),
        stroke,
      });
      for (const a of g.arrowheads) {
        out.push({
          op: 'polyline',
          points: [r(a.tip.x), r(a.tip.y), r(a.base1.x), r(a.base1.y), r(a.base2.x), r(a.base2.y)],
          closed: true,
          stroke: null,
          fill: stroke.color,
        });
      }
      out.push(
        ...textCommands(
          {
            position: g.textPosition,
            content: g.text,
            height: object.textHeight,
            rotation: g.textRotation,
            hAlign: 'center',
            vAlign: 'baseline',
            font: 'standard',
          },
          stroke.color,
          ctx.metrics,
        ),
      );
      return out;
    }
    case 'symbol':
      // Symbolinstanzen: siehe buildObjectItems (eigenes Item mit Layout-Hüllkörper)
      return [];
    case 'wire':
    case 'junction':
    case 'potentialConnector':
    case 'continuation':
      // ohne Zustand nicht auflösbar (siehe buildObjectItems)
      return [];
    case 'cableDefinition':
      // ohne Zustand nicht auflösbar (siehe buildObjectItems, `buildCableDefinitionItem`)
      return [];
    case 'cabinetView':
      // ohne Zustand nicht auflösbar (siehe buildObjectItems)
      return [];
  }
}

function buildCabinetViewItem(
  object: CabinetViewObject,
  ctx: ObjectBuildContext & { readonly state: DocumentState },
): DisplayItem {
  const layout = layoutCabinetView(ctx.state, object, {
    metrics: ctx.metrics,
    language: ctx.language,
  });
  return {
    source: { type: 'object', objectId: object.id },
    layerId: object.layerId,
    bounds: integerBox(
      getObjectBounds(object, ctx.metrics, {
        resolveLineWidth: (layerId) => ctx.layers.get(layerId)?.lineWidth ?? 0,
        resolveCabinetView: () => layout,
      }),
    ),
    commands: cabinetViewCommands(layout, ctx.layers.get(object.layerId), ctx.metrics),
  };
}

/**
 * Zeichenbefehle eines Objekts als Display-Item (genau eines). Rein; Hüllkörper über core
 * (`getObjectBounds`), damit Culling und Auswahl übereinstimmen.
 */
export function buildObjectItems(object: PageObject, ctx: ObjectBuildContext): DisplayItem[] {
  if (object.kind === 'symbol') {
    return [buildSymbolItem(object, ctx.symbolLayout?.(object) ?? null, ctx)];
  }
  if (ctx.state !== undefined) {
    const wc = { ...ctx, state: ctx.state };
    switch (object.kind) {
      case 'wire':
        return [buildWireItem(object, wc)];
      case 'junction':
        return [buildJunctionItem(object, wc)];
      case 'potentialConnector':
      case 'continuation':
        return [buildConnectorItem(object, wc)];
      case 'cableDefinition':
        return [buildCableDefinitionItem(object, wc)];
      case 'cabinetView':
        return [buildCabinetViewItem(object, wc)];
      default:
        break;
    }
  }
  const bounds = integerBox(
    getObjectBounds(object, ctx.metrics, {
      resolveLineWidth: (layerId) => ctx.layers.get(layerId)?.lineWidth ?? 0,
    }),
  );
  return [
    {
      source: { type: 'object', objectId: object.id },
      layerId: object.layerId,
      bounds,
      commands: commandsFor(object, ctx),
    },
  ];
}
