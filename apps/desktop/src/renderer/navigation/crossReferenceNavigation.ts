import { layoutCrossReferences } from '@ecad/core';
import {
  BuiltinIds,
  type Box,
  type ChangeSet,
  type CrossReferenceHitRegion,
  type CrossReferenceLayout,
  type CrossReferenceModel,
  type CrossReferenceTarget,
  type CrossReferenceUpdate,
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
 * gezeichnetes Objekt gewinnt), liefert aber den Klickbereich mit (Hover-Rahmen).
 *
 * Die Layouts werden je Objekt gemerkt und inkrementell nachgeführt (M4 Review S2): `update` meldet jede
 * Zustandsänderung (ChangeSet) und jedes Engine-Update; beim nächsten `regionAt` werden nur die betroffenen
 * Objekte neu angelegt (Objekte der Seite aus dem ChangeSet, Darstellungen geänderter Betriebsmittel,
 * Instanzen geänderter Projektsymbole, Verbinder geänderter Potenziale, `changedObjectIds` der Engine),
 * alle übrigen Layouts werden übernommen. Andere Änderungen (Layer, Seiten, Einstellungen …), `all` der
 * Engine, ein Seitenwechsel oder ein nicht gemeldeter Zustand bauen alles neu auf.
 */
export class CrossReferenceHitIndex {
  #key: {
    readonly state: DocumentState;
    readonly model: CrossReferenceModel;
    readonly pageId: EntityId;
    readonly metrics: TextMetricsProvider;
  } | null = null;
  readonly #byObject = new Map<EntityId, CrossReferenceLayout>();
  #layouts: readonly CrossReferenceLayout[] = [];
  /** Gemeldete Änderungen seit `#key.state` (Ziel: `state`/`model`), `all` = vollständig neu. */
  #pending: {
    state: DocumentState;
    model: CrossReferenceModel;
    all: boolean;
    readonly dirty: Set<EntityId>;
  } | null = null;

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

  /**
   * M13: Objekte, unter deren Querverweisen oder Kontaktspiegel (samt Linien und Zeilen ohne Ziel) `point`
   * liegt, oberstes zuerst. Vorfilter für das Anfassen der Texte.
   */
  objectsAt(
    state: DocumentState,
    model: CrossReferenceModel,
    pageId: EntityId,
    point: Vec2,
    tolerance: number,
    metrics: TextMetricsProvider,
  ): EntityId[] {
    const layouts = this.#layoutsOf(state, model, pageId, metrics);
    const out: EntityId[] = [];
    for (let i = layouts.length - 1; i >= 0; i--) {
      const layout = layouts[i];
      if (layout !== undefined && contains(layout.bounds, point, tolerance)) {
        out.push(layout.objectId);
      }
    }
    return out;
  }

  /**
   * Meldet einen neuen Zustand bzw. ein neues Querverweismodell. `delta`: Änderungen gegenüber dem zuletzt
   * gemeldeten Zustand (`null` = nur das Modell hat sich geändert, z. B. Abschluss einer Transaktion);
   * `crossReferences`: Update der Engine zu diesem Zustand (`null` = keins, z. B. während einer Transaktion).
   * Jede Zustandsänderung muss gemeldet werden, sonst baut der nächste Aufruf alles neu auf.
   */
  update(
    state: DocumentState,
    model: CrossReferenceModel,
    delta: ChangeSet | null,
    crossReferences: CrossReferenceUpdate | null,
  ): void {
    const key = this.#key;
    if (key === null) return; // nichts gemerkt: der nächste Aufruf baut ohnehin neu auf
    const pending = (this.#pending ??= { state, model, all: false, dirty: new Set() });
    pending.state = state;
    pending.model = model;
    if (pending.all) return;
    if (crossReferences?.all === true) {
      pending.all = true;
      return;
    }
    const dirty = pending.dirty;
    for (const id of crossReferences?.changedObjectIds ?? []) dirty.add(id);
    for (const change of delta?.changes ?? []) {
      switch (change.kind) {
        case 'pageObject':
          if (change.before?.pageId === key.pageId || change.after?.pageId === key.pageId) {
            dirty.add(change.id);
          }
          break;
        case 'device':
          for (const id of state.getDeviceObjectIds(change.id)) dirty.add(id);
          break;
        case 'projectSymbol':
          for (const id of state.getSymbolUsage(change.id)) dirty.add(id);
          break;
        case 'potential':
          for (const id of state.getPotentialConnectorIds(change.id)) dirty.add(id);
          break;
        default:
          pending.all = true;
          return;
      }
    }
  }

  /** Vergisst die gemerkten Layouts (z. B. Seitenwechsel, Projekt geschlossen). */
  clear(): void {
    this.#key = null;
    this.#pending = null;
    this.#byObject.clear();
    this.#layouts = [];
  }

  #layoutsOf(
    state: DocumentState,
    model: CrossReferenceModel,
    pageId: EntityId,
    metrics: TextMetricsProvider,
  ): readonly CrossReferenceLayout[] {
    const key = this.#key;
    if (
      key?.state === state &&
      key.model === model &&
      key.pageId === pageId &&
      key.metrics === metrics
    ) {
      return this.#layouts;
    }
    const pending = this.#pending;
    const incremental =
      key !== null &&
      pending !== null &&
      !pending.all &&
      pending.state === state &&
      pending.model === model &&
      key.pageId === pageId &&
      key.metrics === metrics &&
      layerVisible(key.state) === layerVisible(state);
    this.#pending = null;
    this.#key = { state, model, pageId, metrics };
    const byObject = this.#byObject;
    if (incremental) {
      for (const id of pending.dirty) {
        const layout = layoutOf(state, model, pageId, id, metrics);
        if (layout === null) byObject.delete(id);
        else byObject.set(id, layout);
      }
    } else {
      byObject.clear();
    }
    const out: CrossReferenceLayout[] = [];
    if (layerVisible(state)) {
      for (const id of state.getPageObjectIds(pageId)) {
        let layout: CrossReferenceLayout | null | undefined = byObject.get(id);
        if (layout === undefined && !incremental) {
          layout = layoutOf(state, model, pageId, id, metrics);
          if (layout !== null) byObject.set(id, layout);
        }
        if (layout !== undefined && layout !== null) out.push(layout);
      }
    }
    this.#layouts = out;
    return out;
  }
}

const layerVisible = (state: DocumentState): boolean =>
  state.layers.get(BuiltinIds.layers.crossReferences)?.visible === true;

/** Layout der Querverweise eines Objekts der Seite, `null` ohne Querverweise oder bei unsichtbarem Layer. */
function layoutOf(
  state: DocumentState,
  model: CrossReferenceModel,
  pageId: EntityId,
  id: EntityId,
  metrics: TextMetricsProvider,
): CrossReferenceLayout | null {
  const object = state.pageObjects.get(id);
  if (object?.pageId !== pageId || model.getObjectReferences(id) === null) return null;
  if (state.layers.get(object.layerId)?.visible === false) return null;
  return layoutCrossReferences(state, model, id, metrics);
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
