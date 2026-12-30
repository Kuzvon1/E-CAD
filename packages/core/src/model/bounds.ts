import type { Coord, Box, Vec2 } from '../contracts/geometry';
import type { SymbolInstanceObject } from '../contracts/device';
import type { CabinetViewObject } from '../contracts/cabinet';
import type { CabinetViewLayout } from '../contracts/cabinetLayout';
import type { EntityId, PageObject, StrokeStyle } from '../contracts/document';
import type { SymbolInstanceLayout } from '../contracts/editing';
import type { TextMetricsProvider } from '../contracts/query';
import { arcBox } from '../geometry/arc';
import { boxExpand, boxFromPoints, boxUnion } from '../geometry/box';
import { layoutText } from '../text/layout';
import { computeDimensionGeometry } from './dimension';
import type { ConnectorLayout, ConnectorObject, WireLayout, WireObject } from '../contracts/wiring';
import { junctionBounds } from '../wiring/layout';
import type { CableDefinitionLayout, CableDefinitionObject } from '../contracts/cables';

export interface BoundsOptions {
  /**
   * Liefert die Linienbreite des Layers für Objekte mit `stroke.width === null` (ByLayer).
   * Fehlt die Funktion, zählt ByLayer-Breite als 0.
   */
  readonly resolveLineWidth?: ((layerId: EntityId) => Coord) | undefined;
  /**
   * Liefert die aufgelöste Lage einer Symbolinstanz (siehe `createSymbolLayoutResolver`). Fehlt sie oder
   * ist das Projektsymbol unbekannt, zählt der Einfügepunkt als Hüllkörper.
   */
  readonly resolveSymbolLayout?:
    ((instance: SymbolInstanceObject) => SymbolInstanceLayout | null) | undefined;
  /**
   * Liefert die aufgelöste Lage einer Leitung (`layoutWire`, braucht den Zustand für die Endpunkte).
   * Fehlt sie, zählen Knickpunkte und freie Enden.
   */
  readonly resolveWireLayout?: ((wire: WireObject) => WireLayout | null) | undefined;
  /** Aufgelöste Lage eines Verbinders (`layoutConnector`); fehlt sie, zählt der Anschlusspunkt. */
  readonly resolveConnectorLayout?:
    ((connector: ConnectorObject) => ConnectorLayout | null) | undefined;
  /** Aufgelöste Lage einer Kabeldefinitionslinie (`layoutCableDefinition`); fehlt sie, zählt die Strecke. */
  readonly resolveCableDefinitionLayout?:
    ((object: CableDefinitionObject) => CableDefinitionLayout | null) | undefined;
  /**
   * Aufgelöste Ansicht eines Schaltschranks (M8, `layoutCabinetView`, braucht den Zustand). Fehlt sie, zählt der
   * Einfügepunkt.
   */
  readonly resolveCabinetView?:
    ((object: CabinetViewObject) => CabinetViewLayout | null) | undefined;
}

function pointBox(p: Vec2): Box {
  return { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y };
}

function strokeWidth(object: PageObject, stroke: StrokeStyle, options?: BoundsOptions): number {
  if (stroke.width !== null) return stroke.width;
  return options?.resolveLineWidth?.(object.layerId) ?? 0;
}

function must(box: Box | null): Box {
  if (box === null) throw new Error('bounds of empty point list');
  return box;
}

/**
 * Hüllkörper (Dokumentkoordinaten) eines Seitenobjekts inklusive halber Linienbreite. Texte über
 * `layoutText` (identisch zum Zeichnen). Bemaßung: Maßhilfslinien, Maßlinie, Pfeile und Text.
 */
export function getObjectBounds(
  object: PageObject,
  metrics: TextMetricsProvider,
  options?: BoundsOptions,
): Box {
  switch (object.kind) {
    case 'cabinetView': {
      const layout = options?.resolveCabinetView?.(object) ?? null;
      if (layout === null) return pointBox(object.position);
      // Der dickste Strich (Umriss der Fläche) ist doppelt so breit wie der Layer.
      return boxExpand(layout.bounds, options?.resolveLineWidth?.(object.layerId) ?? 0);
    }
    case 'line':
      return boxExpand(
        must(boxFromPoints([object.start, object.end])),
        strokeWidth(object, object.stroke, options) / 2,
      );
    case 'polyline':
      return boxExpand(
        must(boxFromPoints(object.points)),
        strokeWidth(object, object.stroke, options) / 2,
      );
    case 'rectangle':
      return boxExpand(
        {
          minX: object.origin.x,
          minY: object.origin.y,
          maxX: object.origin.x + object.width,
          maxY: object.origin.y + object.height,
        },
        strokeWidth(object, object.stroke, options) / 2,
      );
    case 'image':
      return {
        minX: object.origin.x,
        minY: object.origin.y,
        maxX: object.origin.x + object.width,
        maxY: object.origin.y + object.height,
      };
    case 'circle':
      return boxExpand(
        {
          minX: object.center.x - object.radius,
          minY: object.center.y - object.radius,
          maxX: object.center.x + object.radius,
          maxY: object.center.y + object.radius,
        },
        strokeWidth(object, object.stroke, options) / 2,
      );
    case 'arc':
      return boxExpand(
        arcBox(object.center, object.radius, object.startAngle, object.sweepAngle),
        strokeWidth(object, object.stroke, options) / 2,
      );
    case 'text':
      return layoutText(object, metrics).bounds;
    case 'dimension': {
      const g = computeDimensionGeometry(object);
      const pts: Vec2[] = [g.dimensionLine.start, g.dimensionLine.end];
      for (const e of g.extensionLines) pts.push(e.start, e.end);
      for (const a of g.arrowheads) pts.push(a.tip, a.base1, a.base2);
      const lineBox = boxExpand(
        must(boxFromPoints(pts)),
        strokeWidth(object, object.stroke, options) / 2,
      );
      const text = layoutText(
        {
          position: { x: g.textPosition.x, y: g.textPosition.y },
          content: g.text,
          height: object.textHeight,
          rotation: g.textRotation,
          hAlign: 'center',
          vAlign: 'baseline',
          font: 'standard',
        },
        metrics,
      );
      return boxUnion(lineBox, text.bounds);
    }
    case 'symbol': {
      const layout = options?.resolveSymbolLayout?.(object) ?? null;
      if (layout !== null) return layout.bounds;
      return pointBox(object.position);
    }
    case 'wire': {
      const layout = options?.resolveWireLayout?.(object) ?? null;
      if (layout !== null) return layout.bounds;
      const pts: Vec2[] = [...object.vertices];
      if (object.from.type === 'free') pts.push(object.from.point);
      if (object.to.type === 'free') pts.push(object.to.point);
      return boxFromPoints(pts) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    }
    case 'junction':
      return junctionBounds(object);
    case 'potentialConnector':
    case 'continuation': {
      const layout = options?.resolveConnectorLayout?.(object) ?? null;
      return layout === null ? pointBox(object.position) : layout.bounds;
    }
    case 'cableDefinition': {
      const layout = options?.resolveCableDefinitionLayout?.(object) ?? null;
      return layout === null ? must(boxFromPoints([object.start, object.end])) : layout.bounds;
    }
  }
}
