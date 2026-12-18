import type {
  BuildPageDisplayList,
  DisplayItem,
  EntityId,
  PageDisplayList,
  SceneContext,
  TextMetricsProvider,
} from '@ecad/core';
import { PageFormats, approximateTextMetrics } from '@ecad/core';
import { SheetColor } from './constants';
import { createFieldResolver } from './fields';
import { buildFrameItems } from './frame';
import { stableJson } from './json';
import { buildObjectItems } from './objects';

export interface BuildOptions {
  /** Textmaße; Standard: Näherung aus core (bis die gebündelte Schrift vermessen ist). */
  readonly metrics?: TextMetricsProvider | undefined;
}

/**
 * Baut die Display-Liste einer Seite: Blatt, Rahmen/Schriftfeld, dann Objekte in Zeichenreihenfolge.
 * Rein und deterministisch. Layer: `screen` entfernt unsichtbare, `print` nicht druckbare Layer.
 * Wirft `RangeError`, wenn die Seite unbekannt ist.
 */
export function buildPageDisplayListWith(
  pageId: EntityId,
  context: SceneContext,
  options?: BuildOptions,
): PageDisplayList {
  const { state } = context;
  const page = state.pages.get(pageId);
  if (!page) throw new RangeError(`buildPageDisplayList: unbekannte Seite ${pageId}`);
  const metrics = options?.metrics ?? approximateTextMetrics;
  const fmt = PageFormats[page.format];
  const landscape = page.orientation === 'landscape';
  const sheetWidth = landscape ? fmt.height : fmt.width;
  const sheetHeight = landscape ? fmt.width : fmt.height;

  const items: DisplayItem[] = [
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
  ];
  const shown = (layerId: EntityId): boolean => {
    const l = state.layers.get(layerId);
    if (!l) return true;
    return context.purpose === 'screen' ? l.visible : l.printable;
  };

  const template =
    page.templateId === null ? undefined : state.titleBlockTemplates.get(page.templateId);
  if (template) {
    const frameItems = buildFrameItems({
      page,
      template,
      sheetWidth,
      sheetHeight,
      layers: state.layers,
      metrics,
      fields: createFieldResolver(state, page, context.projectInfo, context.translate),
      translate: context.translate,
    });
    for (const it of frameItems) if (it.layerId === null || shown(it.layerId)) items.push(it);
  }

  const oc = { layers: state.layers, metrics, language: context.language };
  for (const id of state.getPageObjectIds(pageId)) {
    const object = state.pageObjects.get(id);
    if (!object || !shown(object.layerId)) continue;
    for (const it of buildObjectItems(object, oc)) items.push(it);
  }
  return { pageId, sheetWidth, sheetHeight, items };
}

/** Contract-Funktion `BuildPageDisplayList` (Standard-Textmaße). */
export const buildPageDisplayList: BuildPageDisplayList = (pageId, context) =>
  buildPageDisplayListWith(pageId, context);

/** Stabile JSON-Darstellung der Display-Liste (2 Leerzeichen, Zeilenumbruch am Ende). */
export function displayListToJson(list: PageDisplayList): string {
  return stableJson(list);
}
