import type { EntityChange } from '../contracts/changes';
import type { Command } from '../contracts/commands';
import type { Color, EntityId, Layer, LineType, PageObject } from '../contracts/document';
import { BuiltinIds } from '../contracts/document';
import { ok } from '../result';
import { failResult, lookupLayer, pageObjectChange } from './helpers';

export interface NewLayer {
  readonly name: string;
  readonly color: Color;
  readonly lineWidth?: number;
  readonly lineType?: LineType;
  readonly visible?: boolean;
  readonly locked?: boolean;
  readonly printable?: boolean;
  readonly sortOrder?: number;
}

export function createLayer(input: NewLayer): Command {
  return {
    labelKey: 'commands.createLayer',
    prepare({ state, generateId }) {
      let top = -1;
      for (const l of state.layers.values()) top = Math.max(top, l.sortOrder);
      const layer: Layer = {
        id: generateId(),
        name: input.name,
        builtinKey: null,
        color: input.color,
        lineWidth: Math.round(input.lineWidth ?? 25),
        lineType: input.lineType ?? 'solid',
        visible: input.visible ?? true,
        locked: input.locked ?? false,
        printable: input.printable ?? true,
        sortOrder: Math.round(input.sortOrder ?? top + 1),
      };
      return ok({ changes: [{ kind: 'layer', id: layer.id, before: null, after: layer }] });
    },
  };
}

export type LayerPatch = Partial<Omit<Layer, 'id' | 'builtinKey'>>;

/** Ändert Layer-Eigenschaften (auch Sichtbarkeit/Sperre; undo-fähig, weil in der Datei gespeichert). */
export function updateLayer(id: EntityId, patch: LayerPatch): Command {
  return {
    labelKey: 'commands.updateLayer',
    prepare({ state }) {
      const r = lookupLayer(state, id);
      if (!r.ok) return r;
      const rounded: Record<string, unknown> = { ...patch };
      for (const k of ['lineWidth', 'sortOrder'] as const) {
        const v = patch[k];
        if (v !== undefined) rounded[k] = Math.round(v);
      }
      const after = { ...r.value, ...rounded, id, builtinKey: r.value.builtinKey } as Layer;
      return ok({ changes: [{ kind: 'layer', id, before: r.value, after }] });
    },
  };
}

/** Löscht einen eigenen Layer; seine Objekte wandern im selben ChangeSet auf den Layer „Grafik“. */
export function deleteLayer(id: EntityId): Command {
  return {
    labelKey: 'commands.deleteLayer',
    prepare({ state }) {
      const r = lookupLayer(state, id);
      if (!r.ok) return r;
      if (r.value.builtinKey !== null) return failResult('builtinDelete', { id });
      const target = BuiltinIds.layers.graphics;
      const changes: EntityChange[] = [];
      const topZ = new Map<EntityId, number>();
      const moved: PageObject[] = [];
      for (const o of state.pageObjects.values()) if (o.layerId === id) moved.push(o);
      moved.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
      for (const o of moved) {
        let top = topZ.get(o.pageId);
        if (top === undefined) {
          top = 0;
          for (const oid of state.getPageObjectIds(o.pageId)) {
            const x = state.pageObjects.get(oid);
            if (x?.layerId === target && x.z > top) top = x.z;
          }
        }
        top++;
        topZ.set(o.pageId, top);
        changes.push(pageObjectChange(o, { ...o, layerId: target, z: top }));
      }
      changes.push({ kind: 'layer', id, before: r.value, after: null });
      return ok({ changes });
    },
  };
}
