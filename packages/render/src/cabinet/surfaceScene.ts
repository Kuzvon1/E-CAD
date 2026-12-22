import type {
  CabinetDimensionSet,
  CabinetLayoutModel,
  CabinetViewLayout,
  DocumentState,
  EntityId,
  Language,
  PageDisplayList,
  Point,
  TextMetricsProvider,
} from '@ecad/core';
import {
  BuiltinIds,
  CabinetDimensionSets,
  approximateTextMetrics,
  layoutCabinetView,
} from '@ecad/core';
import { SheetColor } from '../scene/constants';
import { cabinetViewCommands } from './view';

/**
 * Drawing area of the cabinet window: one mounting surface without frame and title block. The display list
 * has the usual form, so the page renderer (canvas) can show it unchanged.
 */

export interface CabinetSurfaceSceneOptions {
  readonly surfaceId: EntityId;
  /** Scale denominator; text and line sizes are sheet sizes, so it also sets their size. Default 5. */
  readonly scale?: number | undefined;
  readonly dimensions?: readonly CabinetDimensionSet[] | undefined;
  readonly language: Language;
  readonly metrics?: TextMetricsProvider | undefined;
  readonly layout?: CabinetLayoutModel | undefined;
  /** Free border around the content in 1/100 mm. Default 500. */
  readonly margin?: number | undefined;
}

export interface CabinetSurfaceScene {
  /** `pageId` and the object source are the surface ID. */
  readonly list: PageDisplayList;
  readonly view: CabinetViewLayout;
  /** Surface coordinates (real size) → drawing coordinates. */
  toSheet(point: Point): Point;
  /** Drawing coordinates → surface coordinates, rounded. */
  toSurface(point: { readonly x: number; readonly y: number }): Point;
}

export function buildCabinetSurfaceScene(
  state: DocumentState,
  options: CabinetSurfaceSceneOptions,
): CabinetSurfaceScene {
  const metrics = options.metrics ?? approximateTextMetrics;
  const scale = options.scale ?? 5;
  const margin = options.margin ?? 500;
  const layoutAt = (position: Point): CabinetViewLayout =>
    layoutCabinetView(
      state,
      {
        surfaceId: options.surfaceId,
        position,
        scale,
        dimensions: options.dimensions ?? CabinetDimensionSets,
      },
      { metrics, language: options.language, layout: options.layout },
    );
  // The layout is translation invariant: measure at the origin, then move the content into the area.
  const measured = layoutAt({ x: 0, y: 0 }).bounds;
  const origin = { x: margin - measured.minX, y: margin - measured.minY };
  const view = layoutAt(origin);
  const sheetWidth = view.bounds.maxX + margin;
  const sheetHeight = view.bounds.maxY + margin;
  const layer = state.layers.get(BuiltinIds.layers.cabinet);
  return {
    view,
    list: {
      pageId: options.surfaceId,
      sheetWidth,
      sheetHeight,
      items: [
        {
          source: { type: 'sheet' },
          layerId: null,
          bounds: { minX: 0, minY: 0, maxX: sheetWidth, maxY: sheetHeight },
          commands: [
            {
              op: 'rect',
              x: 0,
              y: 0,
              width: sheetWidth,
              height: sheetHeight,
              stroke: null,
              fill: SheetColor,
            },
          ],
        },
        {
          source: { type: 'object', objectId: options.surfaceId },
          layerId: BuiltinIds.layers.cabinet,
          bounds: view.bounds,
          commands: cabinetViewCommands(view, layer, metrics),
        },
      ],
    },
    toSheet: (p) => ({
      x: origin.x + Math.round(p.x / scale),
      y: origin.y + Math.round(p.y / scale),
    }),
    toSurface: (p) => ({
      x: Math.round((p.x - origin.x) * scale),
      y: Math.round((p.y - origin.y) * scale),
    }),
  };
}
