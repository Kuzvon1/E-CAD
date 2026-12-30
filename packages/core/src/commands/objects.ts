import type { EntityChange } from '../contracts/changes';
import type { Command } from '../contracts/commands';
import type { EntityId, PageObject, PageObjectKind } from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import { err, ok } from '../result';
import { ChangeBuilder } from './builder';
import { WireDraft, reconcileWires } from './wireSupport';
import {
  fail,
  failResult,
  isLayerLocked,
  lookupObject,
  pageObjectChange,
  roundDeep,
} from './helpers';

/** Objekt ohne `id` (wird erzeugt, falls nicht angegeben); `layerId` und `z` optional. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type NewPageObject = DistributiveOmit<PageObject, 'id' | 'z' | 'layerId'> & {
  readonly id?: EntityId;
  readonly layerId?: EntityId;
  readonly z?: number;
};

/** Teiländerung eines Objekts (alle Felder außer `id`, `kind`, `pageId`). */
type PatchOf<O> = O extends PageObject ? Partial<Omit<O, 'id' | 'kind' | 'pageId'>> : never;
export type PageObjectPatch = PatchOf<PageObject>;

export interface CommandOptions {
  readonly labelKey?: string;
  readonly mergeKey?: string;
}

const drawLabel: Readonly<Record<PageObjectKind, string>> = {
  line: 'commands.drawLine',
  polyline: 'commands.drawPolyline',
  rectangle: 'commands.drawRectangle',
  circle: 'commands.drawCircle',
  arc: 'commands.drawArc',
  text: 'commands.drawText',
  dimension: 'commands.drawDimension',
  symbol: 'commands.placeSymbol',
  wire: 'commands.drawWire',
  junction: 'commands.placeJunction',
  potentialConnector: 'commands.placePotentialConnector',
  continuation: 'commands.placeContinuation',
  cableDefinition: 'commands.placeCableDefinition',
  cabinetView: 'commands.placeCabinetView',
  image: 'commands.placeImage',
};

function defaultLayer(kind: PageObjectKind): EntityId {
  if (kind === 'text') return BuiltinIds.layers.text;
  if (kind === 'dimension') return BuiltinIds.layers.dimensions;
  if (kind === 'symbol') return BuiltinIds.layers.symbols;
  if (kind === 'wire' || kind === 'junction') return BuiltinIds.layers.wires;
  if (kind === 'potentialConnector' || kind === 'continuation') {
    return BuiltinIds.layers.connectors;
  }
  if (kind === 'cableDefinition') return BuiltinIds.layers.cables;
  if (kind === 'cabinetView') return BuiltinIds.layers.cabinet;
  return BuiltinIds.layers.graphics;
}

/** Legt Objekte an. `z` fehlt → oberhalb aller Objekte desselben Layers auf der Seite. */
export function createObjects(
  objects: readonly NewPageObject[],
  options: CommandOptions = {},
): Command {
  const kinds = new Set(objects.map((o) => o.kind));
  const only = kinds.size === 1 ? [...kinds][0] : undefined;
  return {
    labelKey: options.labelKey ?? (only === undefined ? 'commands.createObjects' : drawLabel[only]),
    mergeKey: options.mergeKey,
    prepare({ state, generateId }) {
      const changes: EntityChange[] = [];
      const topZ = new Map<string, number>();
      const topOf = (pageId: EntityId, layerId: EntityId): number => {
        const key = `${pageId}|${layerId}`;
        let v = topZ.get(key);
        if (v === undefined) {
          v = 0;
          for (const id of state.getPageObjectIds(pageId)) {
            const o = state.pageObjects.get(id);
            if (o?.layerId === layerId && o.z > v) v = o.z;
          }
          topZ.set(key, v);
        }
        return v;
      };
      for (const input of objects) {
        const pageId = (input as { pageId: EntityId }).pageId;
        if (!state.pages.has(pageId)) return failResult('unknownPage', { id: pageId });
        const layerId = input.layerId ?? defaultLayer(input.kind);
        const layer = state.layers.get(layerId);
        if (layer === undefined) return failResult('unknownLayer', { id: layerId });
        if (layer.locked) return failResult('layerLocked', { id: layerId });
        let z = input.z;
        if (z === undefined) {
          z = topOf(pageId, layerId) + 1;
          topZ.set(`${pageId}|${layerId}`, z);
        }
        const id = input.id ?? generateId();
        const after = roundDeep({ ...input, id, layerId, z }) as PageObject;
        changes.push(pageObjectChange(null, after));
      }
      return ok({ changes });
    },
  };
}

/** Ändert Felder mehrerer Objekte. Alle Zahlen im Patch werden gerundet. */
export function updateObjects(
  updates: readonly { readonly id: EntityId; readonly patch: PageObjectPatch }[],
  options: CommandOptions = {},
): Command {
  return {
    labelKey: options.labelKey ?? 'commands.updateObjects',
    mergeKey: options.mergeKey,
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      const seen = new Set<EntityId>();
      for (const u of updates) {
        if (seen.has(u.id)) return failResult('duplicateObject', { id: u.id });
        seen.add(u.id);
        const r = lookupObject(state, u.id);
        if (!r.ok) return r;
        const patch = roundDeep(u.patch) as Record<string, unknown>;
        const newLayer = patch['layerId'];
        if (typeof newLayer === 'string' && newLayer !== r.value.layerId) {
          if (!state.layers.has(newLayer)) return failResult('unknownLayer', { id: newLayer });
          if (isLayerLocked(state, newLayer)) return failResult('layerLocked', { id: newLayer });
        }
        const after = {
          ...r.value,
          ...patch,
          id: r.value.id,
          kind: r.value.kind,
          pageId: r.value.pageId,
        } as PageObject;
        b.putObject(after);
      }
      // Pflicht 5 (wiringEditing.ts): angehängte Leitungen wie beim Verschieben nachführen
      reconcileWires(new WireDraft(b));
      return ok(b.build());
    },
  };
}

export function deleteObjects(ids: readonly EntityId[], options: CommandOptions = {}): Command {
  return {
    labelKey: options.labelKey ?? 'commands.deleteObjects',
    mergeKey: options.mergeKey,
    prepare({ state }) {
      const b = new ChangeBuilder(state);
      for (const id of new Set(ids)) {
        const r = lookupObject(state, id);
        if (!r.ok) return r;
        b.removeObject(id);
      }
      // Pflicht 2: Leitungsenden an gelöschten Objekten werden frei, verwaiste Knoten entfallen
      reconcileWires(new WireDraft(b));
      return ok(b.build());
    },
  };
}

/** Verschiebt ein Objekt um (dx, dy) (rein, ohne Rundung). */
export function translatePageObject(o: PageObject, dx: number, dy: number): PageObject {
  const mv = (p: { x: number; y: number }): { x: number; y: number } => ({
    x: p.x + dx,
    y: p.y + dy,
  });
  switch (o.kind) {
    case 'line':
    case 'dimension':
    case 'cableDefinition':
      return { ...o, start: mv(o.start), end: mv(o.end) };
    case 'polyline':
      return { ...o, points: o.points.map(mv) };
    case 'rectangle':
    case 'image':
      return { ...o, origin: mv(o.origin) };
    case 'circle':
    case 'arc':
      return { ...o, center: mv(o.center) };
    case 'text':
    case 'symbol':
    case 'junction':
    case 'potentialConnector':
    case 'continuation':
    case 'cabinetView':
      return { ...o, position: mv(o.position) };
    case 'wire':
      // Verankerte Enden folgen ihrem Ziel; die Anschlusssegmente führt `reconcileWires` nach.
      return {
        ...o,
        from: o.from.type === 'free' ? { ...o.from, point: mv(o.from.point) } : o.from,
        to: o.to.type === 'free' ? { ...o.to, point: mv(o.to.point) } : o.to,
        vertices: o.vertices.map(mv),
      };
  }
}

/** Verschiebt Objekte um (dx, dy) in 1/100 mm (gerundet). `mergeKey` fasst wiederholtes Verschieben zusammen. */
export function moveObjects(
  ids: readonly EntityId[],
  dx: number,
  dy: number,
  mergeKey?: string,
): Command {
  const rx = Math.round(dx) + 0;
  const ry = Math.round(dy) + 0;
  return {
    labelKey: 'commands.moveObjects',
    mergeKey,
    prepare({ state }) {
      if (!Number.isFinite(rx) || !Number.isFinite(ry)) return err(fail('invalidOffset'));
      if (rx === 0 && ry === 0) {
        for (const id of new Set(ids)) {
          const r = lookupObject(state, id);
          if (!r.ok) return r;
        }
        return ok({ changes: [] });
      }
      const b = new ChangeBuilder(state);
      const moved = new Set<EntityId>();
      for (const id of new Set(ids)) {
        const r = lookupObject(state, id);
        if (!r.ok) return r;
        b.putObject(translatePageObject(r.value, rx, ry));
        moved.add(id);
      }
      // Pflicht 1: Leitungen mitführen (ganz verschieben, neu routen oder Gummiband)
      reconcileWires(new WireDraft(b), {
        whole: { ids: moved, map: (p) => ({ x: p.x + rx, y: p.y + ry }) },
      });
      return ok(b.build());
    },
  };
}

/** Verschiebt Objekte auf einen anderen Layer (Zielayer darf nicht gesperrt sein). */
export function changeLayer(ids: readonly EntityId[], layerId: EntityId): Command {
  return {
    labelKey: 'commands.changeLayer',
    prepare({ state }) {
      const layer = state.layers.get(layerId);
      if (layer === undefined) return failResult('unknownLayer', { id: layerId });
      if (layer.locked) return failResult('layerLocked', { id: layerId });
      const changes: EntityChange[] = [];
      for (const id of new Set(ids)) {
        const r = lookupObject(state, id);
        if (!r.ok) return r;
        if (r.value.layerId === layerId) continue;
        changes.push(pageObjectChange(r.value, { ...r.value, layerId }));
      }
      return ok({ changes });
    },
  };
}

function reorder(ids: readonly EntityId[], front: boolean, labelKey: string): Command {
  return {
    labelKey,
    prepare({ state }) {
      const selected = new Map<string, PageObject[]>();
      for (const id of new Set(ids)) {
        const r = lookupObject(state, id);
        if (!r.ok) return r;
        const key = `${r.value.pageId}|${r.value.layerId}`;
        const list = selected.get(key);
        if (list === undefined) selected.set(key, [r.value]);
        else list.push(r.value);
      }
      const changes: EntityChange[] = [];
      for (const [key, list] of selected) {
        const [pageId, layerId] = key.split('|') as [string, string];
        const picked = new Set(list.map((o) => o.id));
        // Zeichenreihenfolge innerhalb des Layers (Seitenindex ist nach Layer, z, id sortiert)
        const ordered = state
          .getPageObjectIds(pageId)
          .filter((id) => picked.has(id))
          .map((id) => state.pageObjects.get(id))
          .filter((o): o is PageObject => o !== undefined);
        let bound = front ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
        for (const id of state.getPageObjectIds(pageId)) {
          const o = state.pageObjects.get(id);
          if (o?.layerId !== layerId || picked.has(id)) continue;
          bound = front ? Math.max(bound, o.z) : Math.min(bound, o.z);
        }
        if (!Number.isFinite(bound)) bound = front ? 0 : 1;
        ordered.forEach((o, i) => {
          const z = front ? bound + 1 + i : bound - ordered.length + i;
          if (z !== o.z) changes.push(pageObjectChange(o, { ...o, z }));
        });
      }
      return ok({ changes });
    },
  };
}

export function bringToFront(ids: readonly EntityId[]): Command {
  return reorder(ids, true, 'commands.bringToFront');
}

export function sendToBack(ids: readonly EntityId[]): Command {
  return reorder(ids, false, 'commands.sendToBack');
}
