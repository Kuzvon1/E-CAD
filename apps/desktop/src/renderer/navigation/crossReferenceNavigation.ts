import { layoutCrossReferences } from '@ecad/core';
import {
  BuiltinIds,
  type Box,
  type CrossReferenceHitRegion,
  type CrossReferenceLayout,
  type CrossReferenceModel,
  type CrossReferenceTarget,
  type DocumentState,
  type EntityId,
  type TextMetricsProvider,
  type Vec2,
} from '@ecad/core/contracts';

const contains = (box: Box, point: Vec2, tolerance: number): boolean =>
  point.x >= box.minX - tolerance &&
  point.x <= box.maxX + tolerance &&
  point.y >= box.minY - tolerance &&
  point.y <= box.maxY + tolerance;

/**
 * Klickbereiche der Querverweise einer Seite für Hover und Doppelklick (M4). Gleiche Regeln wie core
 * `hitTestCrossReference` (Layer `crossReferences` und Layer des Quellobjekts sichtbar, zuletzt
 * gezeichnetes Objekt gewinnt), liefert aber den Klickbereich mit (Hover-Rahmen) und merkt sich die
 * Layouts je Zustand, Modell und Seite: Mausbewegungen kosten nach dem ersten Aufruf nur den Vergleich
 * der Hüllkörper.
 */
export class CrossReferenceHitIndex {
  #key: {
    readonly state: DocumentState;
    readonly model: CrossReferenceModel;
    readonly pageId: EntityId;
  } | null = null;
  #layouts: readonly CrossReferenceLayout[] = [];

  regionAt(
    state: DocumentState,
    model: CrossReferenceModel,
    pageId: EntityId,
    point: Vec2,
    tolerance: number,
    metrics: TextMetricsProvider,
  ): CrossReferenceHitRegion | null {
    const layouts = this.#layoutsOf(state, model, pageId, metrics);
    for (let i = layouts.length - 1; i >= 0; i--) {
      const layout = layouts[i];
      if (layout === undefined || !contains(layout.bounds, point, tolerance)) continue;
      for (let r = layout.hitRegions.length - 1; r >= 0; r--) {
        const region = layout.hitRegions[r];
        if (region !== undefined && contains(region.box, point, tolerance)) return region;
      }
    }
    return null;
  }

  /** Vergisst die gemerkten Layouts (z. B. Seitenwechsel, Projekt geschlossen). */
  clear(): void {
    this.#key = null;
    this.#layouts = [];
  }

  #layoutsOf(
    state: DocumentState,
    model: CrossReferenceModel,
    pageId: EntityId,
    metrics: TextMetricsProvider,
  ): readonly CrossReferenceLayout[] {
    const key = this.#key;
    if (key !== null && key.state === state && key.model === model && key.pageId === pageId) {
      return this.#layouts;
    }
    const out: CrossReferenceLayout[] = [];
    if (state.layers.get(BuiltinIds.layers.crossReferences)?.visible === true) {
      for (const id of state.getPageObjectIds(pageId)) {
        if (model.getObjectReferences(id) === null) continue;
        const object = state.pageObjects.get(id);
        if (object === undefined || state.layers.get(object.layerId)?.visible === false) continue;
        const layout = layoutCrossReferences(state, model, id, metrics);
        if (layout !== null) out.push(layout);
      }
    }
    this.#key = { state, model, pageId };
    this.#layouts = out;
    return out;
  }
}

/**
 * Ziele, zu denen „Querverweis folgen“ an einem Objekt springen kann: Zieltexte und Einträge des
 * Kontaktspiegels in Anzeigereihenfolge (Hauptkontakte, dann Hilfskontakte; Schließer vor Öffner), je
 * Zielobjekt einmal (ein Wechsler steht im Spiegel zweimal). Leer ohne Querverweise.
 */
export function crossReferenceTargetsOf(
  model: CrossReferenceModel,
  objectId: EntityId,
): readonly CrossReferenceTarget[] {
  const refs = model.getObjectReferences(objectId);
  if (refs === null) return [];
  const out: CrossReferenceTarget[] = [];
  const seen = new Set<EntityId>();
  const add = (target: CrossReferenceTarget): void => {
    if (seen.has(target.objectId)) return;
    seen.add(target.objectId);
    out.push(target);
  };
  const mirror = refs.contactMirror;
  if (mirror !== null) {
    for (const block of [mirror.main, mirror.auxiliary]) {
      for (const entry of [...block.no, ...block.nc]) add(entry.target);
    }
  }
  for (const target of refs.targets) add(target);
  return out;
}
