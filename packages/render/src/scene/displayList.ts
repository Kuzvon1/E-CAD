import type {
  BuildPageDisplayList,
  DisplayItem,
  EntityId,
  PageDisplayList,
  SceneContext,
  TextMetricsProvider,
} from '@ecad/core';
import {
  PageFormats,
  approximateTextMetrics,
  createSymbolLayoutResolver,
  type SymbolLayoutResolver,
} from '@ecad/core';
import { SheetColor } from './constants';
import { createFieldResolver } from './fields';
import { buildFrameItems } from './frame';
import { stableJson } from './json';
import { buildObjectItems } from './objects';
import { collectAffectedObjectIds, isLayerShown, type SymbolSceneChange } from './symbol';

export interface BuildOptions {
  /** Textmaße; Standard: Näherung aus core (bis die gebündelte Schrift vermessen ist). */
  readonly metrics?: TextMetricsProvider | undefined;
  /** Zwischengespeicherte Symbolauflösung (Standard: je Aufruf neu, an den Zustand gebunden). */
  readonly symbolLayout?: SymbolLayoutResolver | undefined;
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

  const oc = {
    layers: state.layers,
    metrics,
    language: context.language,
    purpose: context.purpose,
    symbolLayout: options?.symbolLayout ?? createSymbolLayoutResolver(() => state, metrics),
    state,
    wireColors: context.wireColors,
  };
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

export interface AffectedItems {
  /** Neu aufgebaute Items (für `PageRenderer.updateItems`). */
  readonly changed: DisplayItem[];
  /** Objekte, die nicht mehr gezeichnet werden (gelöscht oder Layer ausgeblendet). */
  readonly removedObjectIds: EntityId[];
}

/**
 * Inkrementelle Aktualisierung nach Änderungen: baut genau die Items der betroffenen Objekte neu
 * (genannte Objekte, alle Darstellungen genannter Betriebsmittel, alle Instanzen genannter Projektsymbole,
 * M3: angehängte Leitungen, betroffene Knoten, Verbinder geänderter Potenziale; `collectAffectedObjectIds`).
 * `pageId` beschränkt auf Objekte einer Seite. `state` ist der Zustand NACH der Änderung.
 */
export function buildAffectedItems(
  state: SceneContext['state'],
  context: Pick<SceneContext, 'language' | 'purpose'> & Pick<Partial<SceneContext>, 'wireColors'>,
  change: SymbolSceneChange,
  options?: BuildOptions & { readonly pageId?: EntityId | undefined },
): AffectedItems {
  const metrics = options?.metrics ?? approximateTextMetrics;
  const oc = {
    layers: state.layers,
    metrics,
    language: context.language,
    purpose: context.purpose,
    symbolLayout: options?.symbolLayout ?? createSymbolLayoutResolver(() => state, metrics),
    state,
    wireColors: context.wireColors,
  };
  const changed: DisplayItem[] = [];
  const removedObjectIds: EntityId[] = [];
  for (const id of collectAffectedObjectIds(state, change)) {
    const object = state.pageObjects.get(id);
    if (!object) {
      removedObjectIds.push(id);
      continue;
    }
    if (options?.pageId !== undefined && object.pageId !== options.pageId) continue;
    if (!isLayerShown(state.layers, object.layerId, context.purpose)) {
      removedObjectIds.push(id);
      continue;
    }
    changed.push(...buildObjectItems(object, oc));
  }
  return { changed, removedObjectIds };
}
