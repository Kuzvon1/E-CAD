import type { CabinetPlacement, CabinetRail, CabinetSurface } from '../contracts/cabinet';
import type {
  CabinetDeviceSize,
  CabinetItem,
  CabinetRailUsage,
  DuctGeometry,
} from '../contracts/cabinetLayout';
import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import type { Box } from '../contracts/geometry';
import { createNaturalCompare } from '../connectivity/natural';
import { isOutsideCircuit } from '../rules/discipline';
import { resolveCabinetDeviceSizes } from './deviceSize';
import { boxAt, linearPartAxis, linearPartBox, railSpace, rotatedSize } from './geometry';
import { findCabinetOfLocation } from './membership';

/**
 * Where the parts of the cabinet layout lie (ADR 0045): rails, ducts and mounted devices in surface
 * coordinates. No findings here, see check.ts.
 */

export interface RailGeometry {
  readonly rail: CabinetRail;
  readonly box: Box;
}

export interface SurfaceGeometry {
  readonly surface: CabinetSurface;
  /** Nach (oben, links, ID). */
  readonly rails: readonly RailGeometry[];
  /** Nach (oben, links, ID). */
  readonly ducts: readonly DuctGeometry[];
  /** Nach (oben, links, ID). */
  readonly items: readonly CabinetItem[];
}

export interface CabinetGeometry {
  readonly cabinetId: EntityId;
  /** Nach (`sortIndex`, ID). */
  readonly surfaces: readonly SurfaceGeometry[];
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const byTopLeft = (aBox: Box, aId: string, bBox: Box, bId: string): number =>
  aBox.minY - bBox.minY || aBox.minX - bBox.minX || cmp(aId, bId);

export function railBox(rail: CabinetRail): Box {
  return linearPartBox(rail.orientation, rail.position, rail.length, rail.profileWidth);
}

/** Box and rotation of a mounted device; `null` for `notMounted` or a missing rail. */
export function cabinetItem(
  state: DocumentState,
  placement: CabinetPlacement,
  size: CabinetDeviceSize,
): CabinetItem | null {
  const mount = placement.mount;
  const base = { placementId: placement.id, deviceId: placement.deviceId, size };
  if (mount.type === 'surface') {
    const { width, height } = rotatedSize(size.width, size.height, mount.rotation);
    return {
      ...base,
      surfaceId: mount.surfaceId,
      railId: null,
      box: boxAt(mount.position, width, height),
      rotation: mount.rotation,
    };
  }
  if (mount.type !== 'rail') return null;
  const rail = state.cabinetRails.get(mount.railId);
  if (rail === undefined) return null;
  const rotation = rail.orientation === 'horizontal' ? 0 : 90_000;
  const { width, height } = rotatedSize(size.width, size.height, rotation);
  const axis = linearPartAxis(rail.orientation, railBox(rail)) + mount.axisOffset;
  const position =
    rail.orientation === 'horizontal'
      ? { x: rail.position.x + mount.offset, y: axis - Math.floor(height / 2) }
      : { x: axis - Math.floor(width / 2), y: rail.position.y + mount.offset };
  return {
    ...base,
    surfaceId: rail.surfaceId,
    railId: rail.id,
    box: boxAt(position, width, height),
    rotation,
  };
}

/** Cabinets in natural order of their names. */
export function orderedCabinetIds(state: DocumentState): EntityId[] {
  const natural = createNaturalCompare();
  return [...state.cabinets.values()]
    .sort((a, b) => natural(a.name, b.name) || cmp(a.id, b.id))
    .map((c) => c.id);
}

/**
 * Geometry of the given cabinets for a set of placements (the stored ones, or those of a preview).
 */
export function buildCabinetGeometry(
  state: DocumentState,
  cabinetIds: readonly EntityId[],
  placements: Iterable<CabinetPlacement>,
): readonly CabinetGeometry[] {
  const surfaceIds = new Set<EntityId>(cabinetIds.flatMap((id) => state.getCabinetSurfaceIds(id)));
  const mounted: CabinetPlacement[] = [];
  for (const placement of placements) {
    const mount = placement.mount;
    const surfaceId =
      mount.type === 'rail'
        ? state.cabinetRails.get(mount.railId)?.surfaceId
        : mount.type === 'surface'
          ? mount.surfaceId
          : undefined;
    if (surfaceId !== undefined && surfaceIds.has(surfaceId)) mounted.push(placement);
  }
  const sizes = resolveCabinetDeviceSizes(
    state,
    mounted.map((p) => p.deviceId),
  );
  const items = new Map<EntityId, CabinetItem[]>();
  for (const placement of mounted) {
    const size = sizes.get(placement.deviceId);
    const item = size === undefined ? null : cabinetItem(state, placement, size);
    if (item === null) continue;
    const list = items.get(item.surfaceId);
    if (list === undefined) items.set(item.surfaceId, [item]);
    else list.push(item);
  }

  const surfaceGeometry = (surfaceId: EntityId): SurfaceGeometry[] => {
    const surface = state.cabinetSurfaces.get(surfaceId);
    if (surface === undefined) return [];
    const rails = state.getCabinetRailIds(surfaceId).flatMap((id): RailGeometry[] => {
      const rail = state.cabinetRails.get(id);
      return rail === undefined ? [] : [{ rail, box: railBox(rail) }];
    });
    const ducts = state.getCabinetDuctIds(surfaceId).flatMap((id): DuctGeometry[] => {
      const d = state.cabinetDucts.get(id);
      return d === undefined
        ? []
        : [
            {
              id,
              orientation: d.orientation,
              box: linearPartBox(d.orientation, d.position, d.length, d.faceWidth),
            },
          ];
    });
    return [
      {
        surface,
        rails: rails.sort((a, b) => byTopLeft(a.box, a.rail.id, b.box, b.rail.id)),
        ducts: ducts.sort((a, b) => byTopLeft(a.box, a.id, b.box, b.id)),
        items: (items.get(surfaceId) ?? []).sort((a, b) =>
          byTopLeft(a.box, a.placementId, b.box, b.placementId),
        ),
      },
    ];
  };

  return cabinetIds.map((cabinetId) => ({
    cabinetId,
    surfaces: state.getCabinetSurfaceIds(cabinetId).flatMap(surfaceGeometry),
  }));
}

/** Occupancy per rail. */
export function railUsages(
  geometry: readonly CabinetGeometry[],
): ReadonlyMap<EntityId, CabinetRailUsage> {
  const out = new Map<EntityId, CabinetRailUsage>();
  for (const { surfaces } of geometry) {
    for (const { rails, items } of surfaces) {
      const occupied = new Map<EntityId, { start: number; end: number }[]>();
      for (const { rail } of rails) occupied.set(rail.id, []);
      for (const item of items) {
        if (item.railId === null) continue;
        const rail = rails.find((r) => r.rail.id === item.railId);
        if (rail === undefined) continue;
        const horizontal = rail.rail.orientation === 'horizontal';
        const start = horizontal ? item.box.minX - rail.box.minX : item.box.minY - rail.box.minY;
        const end = start + item.size.width;
        occupied.get(item.railId)?.push({ start, end });
      }
      for (const { rail } of rails) {
        out.set(rail.id, {
          railId: rail.id,
          ...railSpace(rail.length, occupied.get(rail.id) ?? []),
        });
      }
    }
  }
  return out;
}

/**
 * Devices per cabinet that belong there by location but have no placement at all. Parts outside the circuit
 * (`isOutsideCircuit`) are not missing; `outsideCircuit` returns exactly those instead.
 */
export function unplacedDevices(
  state: DocumentState,
  cabinetIds: readonly EntityId[],
  isPlaced: (deviceId: EntityId) => boolean,
  outsideCircuit = false,
): ReadonlyMap<EntityId, readonly EntityId[]> {
  const out = new Map<EntityId, EntityId[]>(cabinetIds.map((id) => [id, []]));
  if (out.size === 0) return out;
  const byLocation = new Map<EntityId | null, EntityId | null>();
  for (const device of state.devices.values()) {
    let cabinetId = byLocation.get(device.locationNodeId);
    if (cabinetId === undefined) {
      cabinetId = findCabinetOfLocation(state, device.locationNodeId);
      byLocation.set(device.locationNodeId, cabinetId);
    }
    const list = cabinetId === null ? undefined : out.get(cabinetId);
    if (list === undefined || isPlaced(device.id)) continue;
    if (state.getCableByDevice(device.id) !== undefined) continue;
    if (isOutsideCircuit(state, device.id) === outsideCircuit) list.push(device.id);
  }
  const natural = createNaturalCompare();
  const code = (id: EntityId): string => state.devices.get(id)?.productCode ?? '';
  for (const list of out.values()) list.sort((a, b) => natural(code(a), code(b)) || cmp(a, b));
  return out;
}

/** Unplaced parts outside the circuit per cabinet: no finding, but e.g. the label list still needs them. */
export function unplacedOutsideCircuit(
  state: DocumentState,
): ReadonlyMap<EntityId, readonly EntityId[]> {
  return unplacedDevices(
    state,
    orderedCabinetIds(state),
    (deviceId) => state.getPlacementByDevice(deviceId) !== undefined,
    true,
  );
}
