import type {
  CrossReferenceLayout,
  CrossReferenceModel,
  DisplayItem,
  DocumentState,
  DrawCommand,
  EntityId,
  Layer,
  TextMetricsProvider,
} from '@ecad/core';
import { BuiltinIds, layoutCrossReferences } from '@ecad/core';
import { FallbackStroke } from './constants';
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
 * Objekt-Items von Seitenobjekten, die selbst auf dem Layer `crossReferences` liegen. Der Layer allein
 * unterscheidet nicht sicher: Objekte können über Commands (nicht über die UI) dorthin gelegt werden;
 * ihr Objekt-Item trüge dann denselben Schlüssel wie ihr Querverweis-Item (QA M4 T8). Die Kennung hängt
 * am Item-Objekt, nicht am Format (Display-Liste/JSON unverändert).
 */
const objectItemsOnCrossReferenceLayer = new WeakSet<DisplayItem>();

/** Markiert ein Objekt-Item (aus `buildObjectItems`), falls es auf dem Layer `crossReferences` liegt. */
export function markObjectItem(item: DisplayItem): DisplayItem {
  if (item.layerId === CrossReferenceLayerId) objectItemsOnCrossReferenceLayer.add(item);
  return item;
}

/**
 * Ist das Item ein Querverweis-Item (Quelle Objekt, Layer `crossReferences`, nicht als Objekt-Item
 * markiert, siehe `markObjectItem`)?
 */
export function isCrossReferenceItem(item: DisplayItem): boolean {
  return (
    item.source.type === 'object' &&
    item.layerId === CrossReferenceLayerId &&
    !objectItemsOnCrossReferenceLayer.has(item)
  );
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

/**
 * Querverweis-Item eines Objekts oder `null` (nichts anzuzeigen). Prüft keine Layer-Sichtbarkeit
 * (siehe `crossReferencesShown`, Layer des Quellobjekts).
 */
export function buildCrossReferenceItem(
  objectId: EntityId,
  ctx: CrossReferenceBuildContext,
): DisplayItem | null {
  const layout = layoutCrossReferences(ctx.state, ctx.model, objectId, ctx.metrics);
  if (layout === null) return null;
  return {
    source: { type: 'object', objectId },
    layerId: CrossReferenceLayerId,
    bounds: layout.bounds,
    commands: crossReferenceLayoutCommands(
      layout,
      ctx.state.layers.get(CrossReferenceLayerId),
      ctx.metrics,
    ),
  };
}
