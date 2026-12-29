import type { ChangeSet, EntityKind } from '../contracts/changes';
import type { PageAreaQuery } from '../contracts/placementWiring';
import type { CabinetViewObject } from '../contracts/cabinet';
import type { CabinetViewLayout } from '../contracts/cabinetLayout';
import { layoutCabinetView } from '../cabinet/viewLayout';
import type { DocumentEditor, DocumentState } from '../contracts/commands';
import type { DeviceDesignationFormatter } from '../contracts/device';
import type { EntityId, PageObject } from '../contracts/document';
import type { Box } from '../contracts/geometry';
import type {
  HitResult,
  PageQueries,
  SelectionMode,
  SnapOptions,
  SnapResult,
  SpatialIndex,
  TextMetricsProvider,
} from '../contracts/query';
import { boxContains, boxFromPoints } from '../geometry/box';
import { roundCoord } from '../geometry/angle';
import { getObjectBounds } from '../model/bounds';
import { createObjectComparator } from '../model/state';
import { createSpatialIndex } from '../spatial/rtree';
import { createSymbolLayoutResolver } from '../symbols/resolver';
import { objectDistance, objectIntersectsBox, type GeometryContext } from './hit';
import { snapCandidates, snapOnPolyline } from './snap';
import { layoutConnector, layoutWire } from '../wiring/layout';
import type { ConnectorObject, WireObject } from '../contracts/wiring';
import type { CableDefinitionObject } from '../contracts/cables';
import type { EntityChange } from '../contracts/changes';
import { layoutCableDefinition } from '../terminalCable/cableDefinition';

/** Kabel-Devices, deren Kabeldefinitionslinien von einer Kabel-/Ader-/Kabeltypänderung betroffen sind. */
function cableDevicesOf(prev: DocumentState, next: DocumentState, c: EntityChange): Set<EntityId> {
  const out = new Set<EntityId>();
  const cableDevice = (s: DocumentState, cableId: EntityId): void => {
    const cable = s.cables.get(cableId);
    if (cable !== undefined) out.add(cable.deviceId);
  };
  if (c.kind === 'cable') {
    if (c.before !== null) out.add(c.before.deviceId);
    if (c.after !== null) out.add(c.after.deviceId);
  } else if (c.kind === 'cableCore') {
    for (const v of [c.before, c.after]) {
      if (v === null) continue;
      cableDevice(prev, v.cableId);
      cableDevice(next, v.cableId);
    }
  } else if (c.kind === 'cableType') {
    for (const cable of next.cables.values())
      if (cable.cableTypeId === c.id) out.add(cable.deviceId);
  }
  return out;
}

/**
 * Entitätsarten, die Inhalt und Hüllkörper einer Schrankansicht ändern können, ohne dass sich das
 * Ansichtsobjekt ändert (Einstellungen und Strukturknoten verwerfen ohnehin alle Indizes).
 */
export const CabinetViewDependencies: ReadonlySet<EntityKind> = new Set<EntityKind>([
  'cabinet',
  'cabinetSurface',
  'cabinetRail',
  'cabinetDuct',
  'cabinetPlacement',
  'device',
  'article',
  'articleAssignment',
  'terminalStrip',
  'stripEntry',
  'terminalType',
]);

interface PageIndex {
  readonly tree: SpatialIndex<EntityId>;
  readonly boxes: Map<EntityId, Box>;
}

export interface PageQueriesOptions {
  /**
   * Erzeugt den Formatierer für Gerätekennzeichen (Textplatzhalter `device.designation`) für einen Zustand.
   * Standard: `createStateDesignationFormatter` (rules `formatDeviceDesignation`).
   */
  readonly createFormatter?: ((state: DocumentState) => DeviceDesignationFormatter) | undefined;
}

/** Wie `PageQueries`, mit Freigabe des Editor-Listeners (siehe `bindPageQueries`). */
export interface BoundPageQueries extends PageQueries, PageAreaQuery {
  dispose(): void;
}

/**
 * Räumliche Abfragen (ADR 0011). Je Seite ein R-Baum, lazy beim ersten Zugriff aufgebaut und über
 * `update(state, delta)` inkrementell gepflegt. Änderungen der Layer-Linienbreite verwerfen alle Indizes
 * (Hüllkörper hängen von ByLayer-Breiten ab). Layer-Sichtbarkeit/-Sperre wird bei jeder Abfrage aus dem
 * aktuellen Zustand gelesen, nicht im Index gehalten.
 */
export function createPageQueries(
  initial: DocumentState,
  metrics: TextMetricsProvider,
  options: PageQueriesOptions = {},
): PageQueries & PageAreaQuery {
  let state = initial;
  const pages = new Map<EntityId, PageIndex>();

  const layerWidth = (layerId: EntityId): number => state.layers.get(layerId)?.lineWidth ?? 0;
  const symbolLayout = createSymbolLayoutResolver(() => state, metrics, options.createFormatter);
  const wireLayout = (w: WireObject) => layoutWire(state, w, metrics);
  const connectorLayout = (c: ConnectorObject) => layoutConnector(state, c, metrics);
  const cableDefinitionLayout = (o: CableDefinitionObject) =>
    layoutCableDefinition(state, o, metrics);
  // Je Ansichtsobjekt einmal je Zustand berechnet (Trefferprüfung läuft bei jeder Mausbewegung).
  let cabinetViews = new WeakMap<CabinetViewObject, CabinetViewLayout>();
  const cabinetViewLayout = (o: CabinetViewObject): CabinetViewLayout => {
    let layout = cabinetViews.get(o);
    if (layout === undefined) {
      layout = layoutCabinetView(state, o, { metrics, language: 'de' });
      cabinetViews.set(o, layout);
    }
    return layout;
  };
  const geomCtx: GeometryContext = {
    metrics,
    layerLineWidth: layerWidth,
    symbolLayout,
    wireLayout,
    connectorLayout,
    cableDefinitionLayout,
    cabinetViewLayout,
  };
  const boundsOf = (o: PageObject): Box =>
    getObjectBounds(o, metrics, {
      resolveLineWidth: layerWidth,
      resolveSymbolLayout: symbolLayout,
      resolveWireLayout: wireLayout,
      resolveConnectorLayout: connectorLayout,
      resolveCableDefinitionLayout: cableDefinitionLayout,
      resolveCabinetView: cabinetViewLayout,
    });

  function pageIndex(pageId: EntityId): PageIndex {
    let idx = pages.get(pageId);
    if (idx === undefined) {
      const tree = createSpatialIndex<EntityId>();
      const boxes = new Map<EntityId, Box>();
      const entries: { key: EntityId; box: Box }[] = [];
      for (const id of state.getPageObjectIds(pageId)) {
        const o = state.pageObjects.get(id);
        if (o === undefined) continue;
        const box = boundsOf(o);
        boxes.set(id, box);
        entries.push({ key: id, box });
      }
      tree.load(entries);
      idx = { tree, boxes };
      pages.set(pageId, idx);
    }
    return idx;
  }

  /** Ausgewählte Kandidaten in Zeichenreihenfolge. */
  function ordered(pageId: EntityId, ids: readonly EntityId[]): EntityId[] {
    const all = state.getPageObjectIds(pageId);
    if (ids.length * 8 > all.length) {
      const set = new Set(ids);
      return all.filter((id) => set.has(id));
    }
    const cmp = createObjectComparator(state.layers, state.pageObjects);
    return ids.slice().sort(cmp);
  }

  const interactive = (o: PageObject): boolean => {
    const l = state.layers.get(o.layerId);
    return l !== undefined && l.visible && !l.locked;
  };

  const queries: PageQueries & PageAreaQuery = {
    getBounds: boundsOf,

    objectIdsInBox(pageId, box) {
      if (state.getPageObjectIds(pageId).length === 0) return [];
      return pageIndex(pageId).tree.search(box);
    },

    visibleObjects(pageId, viewBox) {
      if (state.getPageObjectIds(pageId).length === 0) return [];
      const hits = pageIndex(pageId).tree.search(viewBox);
      return ordered(
        pageId,
        hits.filter((id) => {
          const o = state.pageObjects.get(id);
          return o !== undefined && state.layers.get(o.layerId)?.visible === true;
        }),
      );
    },

    hitTest(pageId, point, tolerance) {
      if (state.getPageObjectIds(pageId).length === 0) return [];
      const idx = pageIndex(pageId);
      const area: Box = {
        minX: point.x - tolerance,
        minY: point.y - tolerance,
        maxX: point.x + tolerance,
        maxY: point.y + tolerance,
      };
      const result: HitResult[] = [];
      for (const id of ordered(pageId, idx.tree.search(area)).reverse()) {
        const o = state.pageObjects.get(id);
        if (o === undefined || !interactive(o)) continue;
        const distance = objectDistance(o, point, geomCtx);
        if (distance <= tolerance) result.push({ objectId: id, distance });
      }
      return result;
    },

    selectInBox(pageId, box, mode: SelectionMode) {
      if (state.getPageObjectIds(pageId).length === 0) return [];
      const idx = pageIndex(pageId);
      const out: EntityId[] = [];
      for (const id of idx.tree.search(box)) {
        const o = state.pageObjects.get(id);
        if (o === undefined || !interactive(o)) continue;
        const full = idx.boxes.get(id);
        if (full === undefined) continue;
        // Symbole: `inside` gilt gegen die Grafik (Texte dürfen aus dem Rahmen ragen), Leitungen gegen
        // den Linienzug (Beschriftung darf herausragen).
        const b =
          o.kind === 'symbol'
            ? (symbolLayout(o)?.graphicBounds ?? full)
            : o.kind === 'wire'
              ? (boxFromPoints(wireLayout(o).points) ?? full)
              : full;
        if (mode === 'inside' ? boxContains(box, b) : objectIntersectsBox(o, box, geomCtx)) {
          out.push(id);
        }
      }
      return ordered(pageId, out);
    },

    snap(pageId, point, options: SnapOptions): SnapResult {
      const kinds = options.kinds;
      const objectKinds = kinds.filter((k) => k !== 'grid');
      if (objectKinds.length > 0 && state.getPageObjectIds(pageId).length > 0) {
        const tol = options.tolerance;
        const area: Box = {
          minX: point.x - tol,
          minY: point.y - tol,
          maxX: point.x + tol,
          maxY: point.y + tol,
        };
        let bestConnection: { d: number; id: EntityId; x: number; y: number } | null = null;
        let bestJunction: { d: number; id: EntityId; x: number; y: number } | null = null;
        let bestWire: { d: number; id: EntityId; x: number; y: number } | null = null;
        const better = (
          cur: { d: number; id: EntityId } | null,
          d: number,
          id: EntityId,
        ): boolean => cur === null || d < cur.d || (d === cur.d && id < cur.id);
        const wantWire = objectKinds.includes('wire');
        let best: {
          d: number;
          prio: number;
          id: EntityId;
          x: number;
          y: number;
          kind: SnapResult['kind'];
        } | null = null;
        for (const id of pageIndex(pageId).tree.search(area)) {
          if (options.excludeIds?.has(id) === true) continue;
          const o = state.pageObjects.get(id);
          if (o === undefined || !interactive(o)) continue;
          if (o.kind === 'wire' && wantWire) {
            const hit = snapOnPolyline(wireLayout(o).points, point, options.gridSize);
            if (hit !== null && hit.distance <= tol && better(bestWire, hit.distance, id)) {
              bestWire = { d: hit.distance, id, x: hit.point.x, y: hit.point.y };
            }
          }
          for (const c of snapCandidates(o, o.kind === 'symbol' ? symbolLayout(o) : null)) {
            const prio = objectKinds.indexOf(c.kind);
            if (prio < 0) continue;
            const x = roundCoord(c.point.x);
            const y = roundCoord(c.point.y);
            const d = Math.hypot(x - point.x, y - point.y);
            if (d > tol) continue;
            if (c.kind === 'connection') {
              // Anschlusspunkte haben Vorrang vor allen anderen Fangarten (auch bei größerem Abstand).
              if (
                bestConnection === null ||
                d < bestConnection.d ||
                (d === bestConnection.d && id < bestConnection.id)
              ) {
                bestConnection = { d, id, x, y };
              }
              continue;
            }
            if (c.kind === 'junction') {
              // Knoten und Verbinder-Anschlüsse: Vorrang vor Leitung und M1-Arten
              if (better(bestJunction, d, id)) bestJunction = { d, id, x, y };
              continue;
            }
            if (
              best === null ||
              d < best.d ||
              (d === best.d && (prio < best.prio || (prio === best.prio && id < best.id)))
            ) {
              best = { d, prio, id, x, y, kind: c.kind };
            }
          }
        }
        if (bestConnection !== null) {
          return {
            point: { x: bestConnection.x, y: bestConnection.y },
            kind: 'connection',
            sourceId: bestConnection.id,
          };
        }
        if (bestJunction !== null) {
          return {
            point: { x: bestJunction.x, y: bestJunction.y },
            kind: 'junction',
            sourceId: bestJunction.id,
          };
        }
        if (bestWire !== null) {
          return { point: { x: bestWire.x, y: bestWire.y }, kind: 'wire', sourceId: bestWire.id };
        }
        if (best !== null) {
          return { point: { x: best.x, y: best.y }, kind: best.kind, sourceId: best.id };
        }
      }
      if (kinds.includes('grid') && options.gridSize > 0) {
        const g = options.gridSize;
        return {
          point: {
            x: roundCoord(Math.round(point.x / g) * g),
            y: roundCoord(Math.round(point.y / g) * g),
          },
          kind: 'grid',
          sourceId: null,
        };
      }
      return {
        point: { x: roundCoord(point.x), y: roundCoord(point.y) },
        kind: null,
        sourceId: null,
      };
    },

    update(next: DocumentState, delta: ChangeSet | null) {
      const prev = state;
      state = next;
      if (next === prev) return;
      cabinetViews = new WeakMap();
      if (delta === null || (delta.changes.length === 0 && next.pageObjects !== prev.pageObjects)) {
        pages.clear();
        return;
      }
      for (const c of delta.changes) {
        if (c.kind === 'layer' && c.before?.lineWidth !== c.after?.lineWidth) {
          pages.clear();
          return;
        }
        // Symbolgeometrie hängt von Projektsymbolen, Kennzeichen (Strukturcodes, Einstellungen) und
        // Betriebsmitteln ab: betroffene Indizes verwerfen.
        if (c.kind === 'projectSymbol' || c.kind === 'structureNode') {
          pages.clear();
          return;
        }
        if (c.kind === 'settings' && prev.settings !== next.settings) {
          pages.clear();
          return;
        }
        if (c.kind === 'device') {
          for (const oid of next.getCableDefinitionIds(c.id)) {
            const pid = next.pageObjects.get(oid)?.pageId;
            if (pid !== undefined) pages.delete(pid);
          }
          for (const oid of new Set([
            ...prev.getDeviceObjectIds(c.id),
            ...next.getDeviceObjectIds(c.id),
          ])) {
            const pid = (next.pageObjects.get(oid) ?? prev.pageObjects.get(oid))?.pageId;
            if (pid !== undefined) pages.delete(pid);
          }
        }
        if (c.kind === 'page' && c.after !== null && c.before !== null) {
          // Seitenstruktur (=/+) beeinflusst die angezeigten Kennzeichen
          if (
            c.before.functionNodeId !== c.after.functionNodeId ||
            c.before.locationNodeId !== c.after.locationNodeId
          ) {
            pages.delete(c.id);
          }
        }
      }
      for (const c of delta.changes) {
        if (c.kind === 'page' && c.after === null) pages.delete(c.id);
      }
      const touched = new Set<EntityId>();
      for (const c of delta.changes) {
        if (c.kind !== 'pageObject') continue;
        if (c.before !== null) {
          const idx = pages.get(c.before.pageId);
          if (idx !== undefined) {
            idx.tree.remove(c.id);
            idx.boxes.delete(c.id);
            touched.add(c.before.pageId);
          }
        }
        if (c.after !== null) {
          const idx = pages.get(c.after.pageId);
          if (idx !== undefined) {
            const box = boundsOf(c.after);
            idx.tree.insert(c.id, box);
            idx.boxes.set(c.id, box);
            touched.add(c.after.pageId);
          }
        }
      }
      // Abhängige Hüllkörper: Leitungen an geänderten Ankerobjekten, Verbinder geänderter Potenziale
      const dependents = new Set<EntityId>();
      for (const c of delta.changes) {
        if (c.kind === 'pageObject') {
          if (c.before?.kind === 'wire' || c.after?.kind === 'wire') continue;
          for (const wid of prev.getAttachedWireIds(c.id)) dependents.add(wid);
          for (const wid of next.getAttachedWireIds(c.id)) dependents.add(wid);
        } else if (c.kind === 'potential') {
          for (const oid of next.getPotentialConnectorIds(c.id)) dependents.add(oid);
        } else if (c.kind === 'cable' || c.kind === 'cableCore' || c.kind === 'cableType') {
          // Beschriftung der Kabeldefinitionslinien (Typ, Kurzaufbau) hängt am Kabel
          for (const deviceId of cableDevicesOf(prev, next, c)) {
            for (const oid of next.getCableDefinitionIds(deviceId)) dependents.add(oid);
          }
        }
      }
      for (const c of delta.changes) if (c.kind === 'pageObject') dependents.delete(c.id);
      // Schrankansichten hängen am Modell, nicht an ihrem Seitenobjekt
      if (delta.changes.some((c) => CabinetViewDependencies.has(c.kind))) {
        for (const pageId of pages.keys()) {
          for (const oid of next.getPageObjectIds(pageId)) {
            if (next.pageObjects.get(oid)?.kind === 'cabinetView') dependents.add(oid);
          }
        }
      }
      for (const oid of dependents) {
        const o = next.pageObjects.get(oid);
        if (o === undefined) continue;
        const idx = pages.get(o.pageId);
        if (idx === undefined) continue;
        const box = boundsOf(o);
        idx.tree.update(oid, box);
        idx.boxes.set(oid, box);
      }
      // Absicherung gegen verpasste Ereignisse: Größe muss zum Seitenindex passen
      for (const pageId of touched) {
        const idx = pages.get(pageId);
        if (idx !== undefined && idx.tree.size !== next.getPageObjectIds(pageId).length) {
          pages.delete(pageId);
        }
      }
    },
  };
  return queries;
}

/** Erzeugt `PageQueries` und hält sie über `onStateChanged` des Editors aktuell. */
export function bindPageQueries(
  editor: DocumentEditor,
  metrics: TextMetricsProvider,
  options: PageQueriesOptions = {},
): BoundPageQueries {
  const q = createPageQueries(editor.getState(), metrics, options);
  const off = editor.onStateChanged((e) => {
    q.update(e.state, e.origin === 'reset' ? null : e.delta);
  });
  return { ...q, dispose: off };
}
