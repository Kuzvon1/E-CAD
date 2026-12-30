import type {
  BuildPageDisplayList,
  CrossReferenceModel,
  DisplayItem,
  EntityId,
  PageDisplayList,
  PageLink,
  SceneContext,
  TextMetricsProvider,
} from '@ecad/core';
import {
  BuiltinIds,
  PageFormats,
  approximateTextMetrics,
  computeCrossReferences,
  createSymbolLayoutResolver,
  type SymbolLayoutResolver,
} from '@ecad/core';
import { SheetColor } from './constants';
import { createFieldResolver } from './fields';
import {
  buildCrossReferenceItem,
  crossReferenceItemId,
  crossReferencesShown,
  type CrossReferenceBuildContext,
} from './crossReference';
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
      fields: createFieldResolver(
        state,
        page,
        context.projectInfo,
        context.translate,
        context.pageNumbering,
        context.textLanguage,
      ),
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
  // M4: Querverweise nur, wenn der Layer `crossReferences` sichtbar/druckbar ist (Modell sonst nicht nötig)
  const xref: CrossReferenceBuildContext | null = crossReferencesShown(
    state.layers,
    context.purpose,
  )
    ? {
        state,
        model: context.crossReferences ?? computeCrossReferences(state),
        metrics,
        purpose: context.purpose,
      }
    : null;
  // M15: Sprünge nur auf Verlangen und nur, wenn der Layer der Querverweise druckbar ist (ADR 0093).
  const links: PageLink[] | undefined =
    context.links === true &&
    state.layers.get(BuiltinIds.layers.crossReferences)?.printable !== false
      ? []
      : undefined;
  for (const id of state.getPageObjectIds(pageId)) {
    const object = state.pageObjects.get(id);
    if (!object || !shown(object.layerId)) continue;
    for (const it of buildObjectItems(object, oc)) items.push(it);
    if (xref !== null) {
      const it = buildCrossReferenceItem(id, xref, links);
      if (it !== null) items.push(it);
    }
  }
  return {
    pageId,
    sheetWidth,
    sheetHeight,
    items,
    ...(links === undefined || links.length === 0 ? {} : { links }),
  };
}

/** Contract-Funktion `BuildPageDisplayList` (Standard-Textmaße). */
export const buildPageDisplayList: BuildPageDisplayList = (pageId, context) =>
  buildPageDisplayListWith(pageId, context);

/** Stabile JSON-Darstellung der Display-Liste (2 Leerzeichen, Zeilenumbruch am Ende). */
export function displayListToJson(list: PageDisplayList): string {
  return stableJson(list);
}

export interface AffectedItems {
  /** Neu aufgebaute Items (für `PageRenderer.updateItems`), je Objekt Objekt-Item vor Querverweis-Item. */
  readonly changed: DisplayItem[];
  /**
   * Nicht mehr gezeichnete Items: Objekt-IDs (gelöscht oder Layer ausgeblendet → alle Items des Objekts)
   * und `crossReferenceItemId(objectId)` (nur das Querverweis-Item entfällt, das Objekt bleibt).
   */
  readonly removedObjectIds: EntityId[];
}

/** Kontext für `buildAffectedItems`. */
export type AffectedItemsContext = Pick<SceneContext, 'language' | 'purpose'> &
  Pick<Partial<SceneContext>, 'wireColors' | 'crossReferences'>;

/**
 * Inkrementelle Aktualisierung nach Änderungen: baut genau die Items der betroffenen Objekte neu
 * (genannte Objekte, alle Darstellungen genannter Betriebsmittel, alle Instanzen genannter Projektsymbole,
 * M3: angehängte Leitungen, betroffene Knoten, Verbinder geänderter Potenziale; `collectAffectedObjectIds`).
 * `pageId` beschränkt auf Objekte einer Seite. `state` ist der Zustand NACH der Änderung.
 *
 * M4 Querverweise: aktiv, wenn `context.crossReferences` (Modell der Engine) übergeben wird oder die
 * Änderung `crossReferenceObjectIds`/`crossReferencesAll` nennt (Modell fehlt → `computeCrossReferences`).
 * Dann wird das Querverweis-Item neu aufgebaut bzw. entfernt für: alle neu aufgebauten Objekte (Lage hängt
 * am Objekt), `crossReferenceObjectIds` (Anzeige geändert, auch auf anderen Seiten) und bei
 * `crossReferencesAll` alle Objekte der Seite (`pageId`) bzw. des Dokuments. Ohne beides: Verhalten wie M3.
 */
export function buildAffectedItems(
  state: SceneContext['state'],
  context: AffectedItemsContext,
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
  const pageId = options?.pageId;
  const changed: DisplayItem[] = [];
  const removedObjectIds: EntityId[] = [];

  const xrefRequested =
    change.crossReferencesAll === true || change.crossReferenceObjectIds !== undefined;
  const xrefActive = context.crossReferences !== undefined || xrefRequested;
  const xrefShown = xrefActive && crossReferencesShown(state.layers, context.purpose);
  let model: CrossReferenceModel | undefined = context.crossReferences;
  const xrefCtx = (): CrossReferenceBuildContext => {
    model ??= computeCrossReferences(state);
    return { state, model, metrics, purpose: context.purpose };
  };
  /** Querverweis-Item eines (vorhandenen, sichtbaren) Objekts neu aufbauen bzw. entfernen. */
  const rebuildXref = (id: EntityId): void => {
    const it = xrefShown ? buildCrossReferenceItem(id, xrefCtx()) : null;
    if (it === null) removedObjectIds.push(crossReferenceItemId(id));
    else changed.push(it);
  };

  const done = new Set<EntityId>();
  for (const id of collectAffectedObjectIds(state, change)) {
    const object = state.pageObjects.get(id);
    if (!object) {
      removedObjectIds.push(id);
      done.add(id);
      continue;
    }
    if (pageId !== undefined && object.pageId !== pageId) continue;
    done.add(id);
    if (!isLayerShown(state.layers, object.layerId, context.purpose)) {
      removedObjectIds.push(id);
      continue;
    }
    changed.push(...buildObjectItems(object, oc));
    if (xrefActive) rebuildXref(id);
  }
  if (!xrefActive) return { changed, removedObjectIds };

  const xrefIds: Iterable<EntityId> = change.crossReferencesAll
    ? pageId !== undefined
      ? state.getPageObjectIds(pageId)
      : state.pageObjects.keys()
    : (change.crossReferenceObjectIds ?? []);
  for (const id of xrefIds) {
    if (done.has(id)) continue;
    done.add(id);
    const object = state.pageObjects.get(id);
    if (!object) {
      removedObjectIds.push(id);
      continue;
    }
    if (pageId !== undefined && object.pageId !== pageId) continue;
    if (!isLayerShown(state.layers, object.layerId, context.purpose)) {
      removedObjectIds.push(crossReferenceItemId(id));
      continue;
    }
    rebuildXref(id);
  }
  return { changed, removedObjectIds };
}
