import type {
  CrossReferenceLayout,
  CrossReferenceModel,
  DisplayItem,
  DocumentState,
  DrawCommand,
  EntityId,
  Layer,
  PageLink,
  PageLinkTarget,
  TextMetricsProvider,
} from '@ecad/core';
import {
  BuiltinIds,
  PdfLinkLimits,
  getObjectReferencePoint,
  layoutCrossReferences,
} from '@ecad/core';
import { FallbackStroke } from './constants';
import { r } from './round';
import { graphicCommand, isLayerShown, symbolStroke, type PlainGraphic } from './symbol';
import { textCommands } from './text';

/**
 * Querverweise (M4, ADR 0026/0027): je Quellobjekt ein eigenes Display-Item auf dem mitgelieferten Layer
 * `crossReferences`, gezeichnet direkt nach den Items des Objekts. Der Hüllkörper des Items ist der
 * Layout-Hüllkörper aus core `layoutCrossReferences`; der Hüllkörper des Quellobjekts bleibt unverändert.
 */
export const CrossReferenceLayerId: EntityId = BuiltinIds.layers.crossReferences;

/** Suffix des Item-Schlüssels von Querverweis-Items (siehe `crossReferenceItemId`). */
export const CrossReferenceItemSuffix = '#crossReference';

/**
 * Schlüssel des Querverweis-Items eines Objekts. In `AffectedItems.removedObjectIds` (und damit
 * `PageRenderer.updateItems`) entfernt dieser Schlüssel NUR das Querverweis-Item; die Objekt-ID selbst
 * entfernt alle Items des Objekts.
 */
export function crossReferenceItemId(objectId: EntityId): string {
  return objectId + CrossReferenceItemSuffix;
}

/**
 * Ist das Item ein Querverweis-Item? Entscheidet allein das Contract-Feld `DisplayItem.role`
 * (M5, Review M4 N1): übersteht Kopie, JSON-Roundtrip und Worker. Objekte, die selbst auf dem Layer
 * `crossReferences` liegen, tragen keine Rolle und bleiben Objekt-Items.
 */
export function isCrossReferenceItem(item: DisplayItem): boolean {
  return item.role === 'crossReference' && item.source.type === 'object';
}

/**
 * Schlüssel eines Display-Items für inkrementelle Updates: Objekt-ID für das Objekt-Item,
 * `crossReferenceItemId(objectId)` für das Querverweis-Item, `null` für Blatt/Rahmen. Auch Objekte, die
 * selbst auf dem Layer `crossReferences` liegen, behalten ihre Objekt-ID als Schlüssel.
 */
export function displayItemKey(item: DisplayItem): string | null {
  if (item.source.type !== 'object') return null;
  return isCrossReferenceItem(item)
    ? crossReferenceItemId(item.source.objectId)
    : item.source.objectId;
}

/** Zeichenbefehle eines Querverweis-Layouts: erst Linien (Kontaktspiegel), dann Texte. */
export function crossReferenceLayoutCommands(
  layout: CrossReferenceLayout,
  layer: Layer | undefined,
  metrics: TextMetricsProvider,
): DrawCommand[] {
  const out: DrawCommand[] = [];
  for (const g of layout.graphics) {
    const p = g as PlainGraphic;
    out.push(graphicCommand(p, symbolStroke(p.stroke, layer, null)));
  }
  const color = layer?.color ?? FallbackStroke.color;
  for (const t of layout.texts) {
    out.push(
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
        metrics,
      ),
    );
  }
  return out;
}

/** Eingaben für Querverweis-Items. */
export interface CrossReferenceBuildContext {
  readonly state: DocumentState;
  readonly model: CrossReferenceModel;
  readonly metrics: TextMetricsProvider;
  readonly purpose: 'screen' | 'print' | undefined;
}

/** Ist der Layer `crossReferences` für den Zweck sichtbar bzw. druckbar? */
export function crossReferencesShown(
  layers: ReadonlyMap<EntityId, Layer>,
  purpose: 'screen' | 'print' | undefined,
): boolean {
  return isLayerShown(layers, CrossReferenceLayerId, purpose);
}

/** M15 (ADR 0093): Ziel auf einer Projektseite, am Bezugspunkt des Objekts (ganze 1/100 mm). */
export function objectLinkTarget(
  state: DocumentState,
  pageId: EntityId,
  objectId: EntityId,
): PageLinkTarget {
  const point = getObjectReferencePoint(state, objectId);
  return { pageId, point: point === null ? null : { x: r(point.x), y: r(point.y) } };
}

/**
 * Querverweis-Item eines Objekts oder `null` (nichts anzuzeigen). Prüft keine Layer-Sichtbarkeit
 * (siehe `crossReferencesShown`, Layer des Quellobjekts).
 */
export function buildCrossReferenceItem(
  objectId: EntityId,
  ctx: CrossReferenceBuildContext,
  /** M15: sammelt die Sprünge aus den Klickflächen desselben Layouts. */
  links?: PageLink[],
): DisplayItem | null {
  const layout = layoutCrossReferences(ctx.state, ctx.model, objectId, ctx.metrics);
  if (layout === null) return null;
  if (links !== undefined) {
    for (const { box, target } of layout.hitRegions) {
      if (links.length >= PdfLinkLimits.maxLinksPerPage) break;
      links.push({ box, target: objectLinkTarget(ctx.state, target.pageId, target.objectId) });
    }
  }
  return {
    source: { type: 'object', objectId },
    layerId: CrossReferenceLayerId,
    role: 'crossReference',
    bounds: layout.bounds,
    commands: crossReferenceLayoutCommands(
      layout,
      ctx.state.layers.get(CrossReferenceLayerId),
      ctx.metrics,
    ),
  };
}
