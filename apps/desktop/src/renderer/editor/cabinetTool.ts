import {
  approximateTextMetrics,
  CabinetViewDependencies,
  getObjectBounds,
  layoutCabinetView,
} from '@ecad/core';
import { buildObjectItems } from '@ecad/render';
import {
  BuiltinIds,
  CabinetDimensionSets,
  type CabinetViewObject,
  type DocumentState,
  type DrawCommand,
  type EntityChange,
  type EntityId,
  type Language,
  type Vec2,
} from '@ecad/core/contracts';

/**
 * M8 T9 (ADR 0047): Schrankansichten im Seiteneditor. Auf der Seite ist eine Ansicht nur als Ganzes
 * bearbeitbar; alles Innere gehört dem Fenster „Schaltschrankaufbau“.
 */

/** Ansichten einer Seite in Objektreihenfolge. */
export function cabinetViewsOnPage(state: DocumentState, pageId: EntityId): CabinetViewObject[] {
  return state.getPageObjectIds(pageId).flatMap((id) => {
    const object = state.pageObjects.get(id);
    return object?.kind === 'cabinetView' ? [object] : [];
  });
}

/** Die Änderungen können Inhalt oder Maße einer Ansicht ändern, ohne ihr Seitenobjekt anzufassen. */
export function changesCabinetViews(changes: readonly EntityChange[]): boolean {
  return changes.some(
    (c) =>
      CabinetViewDependencies.has(c.kind) || c.kind === 'settings' || c.kind === 'structureNode',
  );
}

/** Liegt der Punkt in einer Ansicht der Seite (Fläche samt Maßketten und Überschrift)? */
export function isInCabinetView(
  state: DocumentState,
  pageId: EntityId,
  point: Vec2,
  language: Language,
): boolean {
  return cabinetViewsOnPage(state, pageId).some((view) => {
    if (state.layers.get(view.layerId)?.visible === false) return false;
    const box = getObjectBounds(view, approximateTextMetrics, {
      resolveLineWidth: (layerId) => state.layers.get(layerId)?.lineWidth ?? 0,
      resolveCabinetView: (o) =>
        layoutCabinetView(state, o, { metrics: approximateTextMetrics, language }),
    });
    return point.x >= box.minX && point.x <= box.maxX && point.y >= box.minY && point.y <= box.maxY;
  });
}

/** Vorschau am Cursor: die Ansicht, wie sie eingefügt wird, mit der Fläche bei (0, 0). */
export function cabinetViewGhost(
  state: DocumentState,
  pageId: EntityId,
  surfaceId: EntityId,
  scale: number,
  language: Language,
): DrawCommand[] {
  const view: CabinetViewObject = {
    id: 'cabinet-view-ghost',
    pageId,
    layerId: BuiltinIds.layers.cabinet,
    z: 0,
    kind: 'cabinetView',
    surfaceId,
    position: { x: 0, y: 0 },
    scale,
    dimensions: [...CabinetDimensionSets],
  };
  return buildObjectItems(view, {
    state,
    layers: state.layers,
    metrics: approximateTextMetrics,
    language,
  }).flatMap((item) => [...item.commands]);
}
