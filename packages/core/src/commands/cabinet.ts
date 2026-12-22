import {
  CabinetDimensionSets,
  CabinetLimits,
  type Cabinet,
  type CabinetCommandFactories,
  type CabinetDimensionSet,
  type CabinetDuct,
  type CabinetPlacement,
  type CabinetPlacementTarget,
  type CabinetRail,
  type CabinetSurface,
  type CabinetViewObject,
  type NewCabinetSurfaceInput,
} from '../contracts/cabinet';
import type { EntityId, Page } from '../contracts/document';
import { ProjectSettingsId } from '../contracts/document';
import type { EcadResult } from '../contracts/errors';
import { planCabinetPlacements } from '../cabinet/check';
import { ok } from '../result';
import { ChangeBuilder } from './builder';
import {
  CabinetLayerId,
  autoScale,
  cabinetCommand,
  checkedCabinetChanges,
  defined,
  drawingArea,
  nextFreeName,
  removeRail,
  removeSurfaceContents,
  viewPositions,
} from './cabinetSupport';
import { failResult, lookupObject, nextPageNumber, roundDeep } from './helpers';
import { reject } from './stripSupport';

/**
 * Commands of the cabinet layout (Contract `CabinetCommandFactories`, cabinet.ts; ADR 0045, 0047). One
 * ChangeSet per command. Errors: `commandErrors.cabinet.<reason>`. Collisions are never rejected.
 */

const done: EcadResult<void> = ok(undefined);

function lookupCabinet(b: ChangeBuilder, id: EntityId): EcadResult<Cabinet> {
  const c = b.get('cabinet', id);
  return c === undefined ? reject('commandErrors.cabinet.unknownCabinet', { id }) : ok(c);
}

function lookupSurface(b: ChangeBuilder, id: EntityId): EcadResult<CabinetSurface> {
  const s = b.get('cabinetSurface', id);
  return s === undefined ? reject('commandErrors.cabinet.unknownSurface', { id }) : ok(s);
}

function lookupRail(b: ChangeBuilder, id: EntityId): EcadResult<CabinetRail> {
  const r = b.get('cabinetRail', id);
  return r === undefined ? reject('commandErrors.cabinet.unknownRail', { id }) : ok(r);
}

function lookupDuct(b: ChangeBuilder, id: EntityId): EcadResult<CabinetDuct> {
  const d = b.get('cabinetDuct', id);
  return d === undefined ? reject('commandErrors.cabinet.unknownDuct', { id }) : ok(d);
}

function lookupPlacement(b: ChangeBuilder, id: EntityId): EcadResult<CabinetPlacement> {
  const p = b.get('cabinetPlacement', id);
  return p === undefined ? reject('commandErrors.cabinet.unknownPlacement', { id }) : ok(p);
}

function newSurface(
  input: NewCabinetSurfaceInput,
  id: EntityId,
  cabinetId: EntityId,
  sortIndex: number,
): CabinetSurface {
  const s = roundDeep(input);
  return {
    id,
    cabinetId,
    kind: s.kind,
    name: s.name,
    width: s.width,
    height: s.height,
    availableDepth: s.availableDepth,
    wireTransition: s.wireTransition ?? { x: 0, y: Math.round(s.height / 2) },
    sortIndex,
  };
}

export const createCabinet: CabinetCommandFactories['createCabinet'] = (input) =>
  cabinetCommand('commands.createCabinet', (b, newId) => {
    const cabinet: Cabinet = { ...roundDeep(input.cabinet), id: newId() };
    b.put('cabinet', cabinet);
    input.surfaces.forEach((s, i) => {
      b.put(
        'cabinetSurface',
        newSurface(s, newId(), cabinet.id, (i + 1) * CabinetLimits.sortIndexStep),
      );
    });
    return done;
  });

export const updateCabinet: CabinetCommandFactories['updateCabinet'] = (id, patch) =>
  cabinetCommand('commands.updateCabinet', (b) => {
    const c = lookupCabinet(b, id);
    if (!c.ok) return c;
    b.put('cabinet', { ...c.value, ...roundDeep(defined(patch)), id });
    return done;
  });

export const deleteCabinet: CabinetCommandFactories['deleteCabinet'] = (id) =>
  cabinetCommand('commands.deleteCabinet', (b) => {
    const c = lookupCabinet(b, id);
    if (!c.ok) return c;
    for (const s of b.surfacesOfCabinet(id)) {
      const r = removeSurfaceContents(b, s.id);
      if (!r.ok) return r;
    }
    b.remove('cabinet', id);
    return done;
  });

export const addSurface: CabinetCommandFactories['addSurface'] = (cabinetId, input) =>
  cabinetCommand('commands.addCabinetSurface', (b, newId) => {
    const c = lookupCabinet(b, cabinetId);
    if (!c.ok) return c;
    const last = b.surfacesOfCabinet(cabinetId).at(-1)?.sortIndex ?? 0;
    b.put(
      'cabinetSurface',
      newSurface(input, newId(), cabinetId, last + CabinetLimits.sortIndexStep),
    );
    return done;
  });

export const updateSurface: CabinetCommandFactories['updateSurface'] = (id, patch) =>
  cabinetCommand('commands.updateCabinetSurface', (b) => {
    const s = lookupSurface(b, id);
    if (!s.ok) return s;
    b.put('cabinetSurface', {
      ...s.value,
      ...roundDeep(defined(patch)),
      id,
      cabinetId: s.value.cabinetId,
      sortIndex: s.value.sortIndex,
    });
    return done;
  });

export const deleteSurface: CabinetCommandFactories['deleteSurface'] = (id) =>
  cabinetCommand('commands.deleteCabinetSurface', (b) => {
    const s = lookupSurface(b, id);
    if (!s.ok) return s;
    return removeSurfaceContents(b, id);
  });

export const addRail: CabinetCommandFactories['addRail'] = (input) =>
  cabinetCommand('commands.addCabinetRail', (b, newId) => {
    const s = lookupSurface(b, input.surfaceId);
    if (!s.ok) return s;
    const name = input.name ?? nextFreeName('TS', b.railsOfSurface(input.surfaceId));
    b.put('cabinetRail', { ...roundDeep(input), name, id: newId() });
    return done;
  });

export const updateRail: CabinetCommandFactories['updateRail'] = (id, patch) =>
  cabinetCommand('commands.updateCabinetRail', (b) => {
    const r = lookupRail(b, id);
    if (!r.ok) return r;
    b.put('cabinetRail', {
      ...r.value,
      ...roundDeep(defined(patch)),
      id,
      surfaceId: r.value.surfaceId,
    });
    return done;
  });

export const addDuct: CabinetCommandFactories['addDuct'] = (input) =>
  cabinetCommand('commands.addCabinetDuct', (b, newId) => {
    const s = lookupSurface(b, input.surfaceId);
    if (!s.ok) return s;
    const name = input.name ?? nextFreeName('KK', b.ductsOfSurface(input.surfaceId));
    b.put('cabinetDuct', { ...roundDeep(input), name, id: newId() });
    return done;
  });

export const updateDuct: CabinetCommandFactories['updateDuct'] = (id, patch) =>
  cabinetCommand('commands.updateCabinetDuct', (b) => {
    const d = lookupDuct(b, id);
    if (!d.ok) return d;
    b.put('cabinetDuct', {
      ...d.value,
      ...roundDeep(defined(patch)),
      id,
      surfaceId: d.value.surfaceId,
    });
    return done;
  });

/** Platziert bzw. setzt um; Lage wie die Vorschau (`planCabinetPlacements`). */
function placeInDraft(
  b: ChangeBuilder,
  deviceIds: readonly EntityId[],
  target: CabinetPlacementTarget,
  newId: () => EntityId,
): EcadResult<void> {
  const ids = [...new Set(deviceIds)];
  for (const id of ids) {
    if (b.device(id) === undefined) return failResult('unknownDevice', { id });
    if (b.cableOfDevice(id) !== undefined) {
      return reject('commandErrors.cabinet.deviceIsCable', { id });
    }
  }
  if (target.type === 'notMounted') {
    for (const deviceId of ids) {
      const existing = b.placementOfDevice(deviceId);
      b.put('cabinetPlacement', {
        id: existing?.id ?? newId(),
        deviceId,
        mount: { type: 'notMounted' },
        clearance: existing?.clearance ?? null,
      });
    }
    return done;
  }
  const exists =
    target.type === 'rail' ? lookupRail(b, target.railId) : lookupSurface(b, target.surfaceId);
  if (!exists.ok) return exists;
  for (const placement of planCabinetPlacements(b.state, ids, roundDeep(target), newId)) {
    b.put('cabinetPlacement', placement);
  }
  return done;
}

export const placeDevices: CabinetCommandFactories['placeDevices'] = (deviceIds, target) =>
  cabinetCommand('commands.placeCabinetDevices', (b, newId) =>
    placeInDraft(b, deviceIds, target, newId),
  );

export const placePlcRack: CabinetCommandFactories['placePlcRack'] = (input) =>
  cabinetCommand('commands.placeCabinetPlcRack', (b, newId) => {
    if (b.get('plcStation', input.stationId) === undefined) {
      return reject('commandErrors.plc.unknownStation', { id: input.stationId });
    }
    // `modulesOfStation` liefert nach (Rack, Steckplatz)
    const deviceIds = b
      .modulesOfStation(input.stationId)
      .filter((m) => m.rack === input.rack)
      .map((m) => m.deviceId);
    if (deviceIds.length === 0) return reject('commandErrors.cabinet.emptyRack');
    return placeInDraft(
      b,
      deviceIds,
      { type: 'rail', railId: input.railId, offset: input.offset },
      newId,
    );
  });

export const updatePlacements: CabinetCommandFactories['updatePlacements'] = (ids, patch) =>
  cabinetCommand('commands.updateCabinetPlacements', (b) => {
    for (const id of new Set(ids)) {
      const p = lookupPlacement(b, id);
      if (!p.ok) return p;
      if (patch.clearance !== undefined) {
        b.put('cabinetPlacement', { ...p.value, clearance: roundDeep(patch.clearance) });
      }
    }
    return done;
  });

export const moveParts: CabinetCommandFactories['moveParts'] = (refs, delta) => {
  const command = cabinetCommand('commands.moveCabinetParts', (b) => {
    const { x: dx, y: dy } = roundDeep(delta);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return failResult('invalidOffset');
    const movedRails = new Set(refs.filter((r) => r.type === 'rail').map((r) => r.id));
    const shift = (p: { x: number; y: number }) => ({ x: p.x + dx, y: p.y + dy });
    const seen = new Set<string>();
    for (const ref of refs) {
      const key = `${ref.type}|${ref.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (ref.type === 'rail') {
        const r = lookupRail(b, ref.id);
        if (!r.ok) return r;
        b.put('cabinetRail', { ...r.value, position: shift(r.value.position) });
      } else if (ref.type === 'duct') {
        const d = lookupDuct(b, ref.id);
        if (!d.ok) return d;
        b.put('cabinetDuct', { ...d.value, position: shift(d.value.position) });
      } else {
        const p = lookupPlacement(b, ref.id);
        if (!p.ok) return p;
        const mount = p.value.mount;
        if (mount.type === 'surface') {
          b.put('cabinetPlacement', {
            ...p.value,
            mount: { ...mount, position: shift(mount.position) },
          });
        } else if (mount.type === 'rail' && !movedRails.has(mount.railId)) {
          // Parts on a rail only move along it; a moved rail takes its parts with it.
          const rail = lookupRail(b, mount.railId);
          if (!rail.ok) return rail;
          const along = rail.value.orientation === 'horizontal' ? dx : dy;
          b.put('cabinetPlacement', {
            ...p.value,
            mount: { ...mount, offset: mount.offset + along },
          });
        }
      }
    }
    return done;
  });
  return command;
};

export const removeParts: CabinetCommandFactories['removeParts'] = (refs) =>
  cabinetCommand('commands.removeCabinetParts', (b) => {
    // Placements first: a removed rail takes the same placements with it.
    const order = { placement: 0, duct: 1, rail: 2 } as const;
    const seen = new Set<string>();
    for (const ref of [...refs].sort((a, c) => order[a.type] - order[c.type])) {
      const key = `${ref.type}|${ref.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (ref.type === 'placement') {
        const p = lookupPlacement(b, ref.id);
        if (!p.ok) return p;
        b.remove('cabinetPlacement', ref.id);
      } else if (ref.type === 'duct') {
        const d = lookupDuct(b, ref.id);
        if (!d.ok) return d;
        b.remove('cabinetDuct', ref.id);
      } else {
        const r = lookupRail(b, ref.id);
        if (!r.ok) return r;
        removeRail(b, ref.id);
      }
    }
    return done;
  });

/** Dimension sets without repetition in the order of `CabinetDimensionSets`. */
function normalizedDimensions(sets: readonly CabinetDimensionSet[]): CabinetDimensionSet[] {
  return CabinetDimensionSets.filter((s) => sets.includes(s));
}

export const createLayoutPage: CabinetCommandFactories['createLayoutPage'] = (input) => ({
  labelKey: 'commands.createCabinetLayoutPage',
  prepare({ state, generateId }) {
    const b = new ChangeBuilder(state);
    const surfaces: CabinetSurface[] = [];
    for (const id of new Set(input.surfaceIds)) {
      const s = lookupSurface(b, id);
      if (!s.ok) return s;
      surfaces.push(s.value);
    }
    const first = surfaces[0];
    if (first === undefined) return reject('commandErrors.cabinet.noSurface');
    if (state.layers.get(CabinetLayerId)?.locked === true) {
      return failResult('layerLocked', { id: CabinetLayerId });
    }
    const location = b.get('cabinet', first.cabinetId)?.locationNodeId ?? null;
    const templateId = state.settings.defaultTemplateId;
    const page: Page = {
      id: generateId(),
      kind: 'cabinetLayout',
      functionNodeId: input.functionNodeId,
      locationNodeId: location,
      number: nextPageNumber(state, input.functionNodeId, location),
      title: input.title,
      format: input.format,
      orientation: input.orientation,
      templateId,
      gridSize: null,
      fieldValues: {},
    };
    b.putPage(page);
    const area = drawingArea(state, input.format, input.orientation, templateId);
    const scale = input.scale === 'auto' ? autoScale(state, surfaces, area) : input.scale;
    if (scale === null) return reject('commandErrors.cabinet.viewsDoNotFit');
    const positions = viewPositions(state, surfaces, scale, area);
    surfaces.forEach((surface, i) => {
      const view: CabinetViewObject = {
        id: generateId(),
        pageId: page.id,
        layerId: CabinetLayerId,
        z: i + 1,
        kind: 'cabinetView',
        surfaceId: surface.id,
        position: positions[i] ?? { x: 0, y: 0 },
        scale,
        dimensions: [...CabinetDimensionSets],
      };
      b.putObject(view);
    });
    return checkedCabinetChanges(state, b.build());
  },
});

export const placeCabinetView: CabinetCommandFactories['placeCabinetView'] = (input) =>
  cabinetCommand('commands.placeCabinetView', (b, newId) => {
    if (b.page(input.pageId) === undefined) return failResult('unknownPage', { id: input.pageId });
    const s = lookupSurface(b, input.surfaceId);
    if (!s.ok) return s;
    if (b.state.layers.get(CabinetLayerId)?.locked === true) {
      return failResult('layerLocked', { id: CabinetLayerId });
    }
    b.putObject({
      id: newId(),
      pageId: input.pageId,
      layerId: CabinetLayerId,
      z: b.topZ(input.pageId, CabinetLayerId) + 1,
      kind: 'cabinetView',
      surfaceId: input.surfaceId,
      position: roundDeep(input.position),
      scale: input.scale,
      dimensions: normalizedDimensions(input.dimensions ?? CabinetDimensionSets),
    });
    return done;
  });

export const updateCabinetView: CabinetCommandFactories['updateCabinetView'] = (objectId, patch) =>
  cabinetCommand('commands.updateCabinetView', (b) => {
    const o = lookupObject(b.state, objectId);
    if (!o.ok) return o;
    const view = o.value;
    if (view.kind !== 'cabinetView') return failResult('wrongObjectKind', { id: objectId });
    b.putObject({
      ...view,
      ...(patch.position === undefined ? {} : { position: roundDeep(patch.position) }),
      ...(patch.scale === undefined ? {} : { scale: patch.scale }),
      ...(patch.dimensions === undefined
        ? {}
        : { dimensions: normalizedDimensions(patch.dimensions) }),
    });
    return done;
  });

export const setCabinetSettings: CabinetCommandFactories['setCabinetSettings'] = (patch) => ({
  labelKey: 'commands.setCabinetSettings',
  prepare({ state }) {
    const before = state.settings;
    const after = {
      ...before,
      cabinet: { ...before.cabinet, ...roundDeep(defined(patch)) },
    };
    return checkedCabinetChanges(state, {
      changes: [{ kind: 'settings', id: ProjectSettingsId, before, after }],
    });
  },
});
