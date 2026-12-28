import type {
  CabinetClearance,
  CabinetPartRef,
  CabinetPlacement,
  CabinetPlacementTarget,
  CabinetSurface,
} from '../contracts/cabinet';
import type {
  CabinetItem,
  CabinetIssue,
  CabinetIssueCode,
  CabinetLayoutModel,
  CheckCabinetPlacement,
  ComputeCabinetLayout,
} from '../contracts/cabinetLayout';
import { CabinetIssueCodes } from '../contracts/cabinetLayout';
import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import type { Box, Coord } from '../contracts/geometry';
import { resolveCabinetDeviceSizes } from './deviceSize';
import {
  expandBox,
  findRailGap,
  intersectionArea,
  overlapsBeyond,
  protrusion,
  rotatedClearance,
  rotatedSize,
} from './geometry';
import {
  buildCabinetGeometry,
  orderedCabinetIds,
  railUsages,
  unplacedDevices,
  type CabinetGeometry,
  type SurfaceGeometry,
} from './layout';
import { findCabinetOfDevice } from './membership';

/**
 * Findings of the cabinet layout (ADR 0048), used by the dialog, the drag preview and the rule check.
 *
 * `params` of a `CabinetIssue` (lengths in 1/100 mm):
 * - `outsideSurface`, `beyondRail`: `excess` (largest overshoot)
 * - `clearance`: `required`, `actual`
 * - `depthExceeded`: `available`, and `actual` if the depth of the device is known (else severity `info`)
 * - `plcSlotOrder`: `rack`, `station` (name)
 * - all other codes: none
 */

/**
 * ADR 0048: a pair is dropped only when BOTH parts already have this many partners for the code, so every
 * part concerned keeps at least one finding and the list stays linear in the number of parts.
 */
export const MaxPartnersPerPart = 20;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const partKey = (p: CabinetPartRef): string => `${p.type}:${p.id}`;

/** A rectangle on a surface, taking part in the collision check. */
interface Part {
  readonly ref: CabinetPartRef;
  readonly box: Box;
  readonly item: CabinetItem | null;
  /** Turned with the part; `null` for rails and ducts. */
  readonly clearance: CabinetClearance | null;
}

interface Context {
  readonly state: DocumentState;
  readonly cabinetId: EntityId;
  readonly tolerance: Coord;
  readonly issues: CabinetIssue[];
}

function usesFallback(item: CabinetItem | null): boolean {
  return (
    item !== null && (item.size.missing.includes('width') || item.size.missing.includes('height'))
  );
}

function addIssue(
  ctx: Context,
  code: CabinetIssueCode,
  severity: CabinetIssue['severity'],
  surfaceId: EntityId | null,
  parts: readonly CabinetPartRef[],
  deviceIds: readonly EntityId[],
  area: Box | null = null,
  params: CabinetIssue['params'] = {},
): void {
  const sorted = [...parts].sort((a, b) => cmp(a.type, b.type) || cmp(a.id, b.id));
  ctx.issues.push({
    code,
    severity,
    cabinetId: ctx.cabinetId,
    surfaceId,
    parts: sorted,
    deviceIds: [...deviceIds].sort(cmp),
    area,
    params,
  });
}

/** Gap between `owner` and `other` and the side of `owner` that faces `other`. */
function separation(
  owner: Box,
  other: Box,
): {
  readonly actual: Coord;
  readonly side: keyof CabinetClearance;
  readonly opposite: keyof CabinetClearance;
} {
  const below = other.minY - owner.maxY;
  const above = owner.minY - other.maxY;
  const right = other.minX - owner.maxX;
  const left = owner.minX - other.maxX;
  const vertical = Math.max(below, above);
  const horizontal = Math.max(right, left);
  if (vertical >= horizontal) {
    return below >= above
      ? { actual: Math.max(0, vertical), side: 'bottom', opposite: 'top' }
      : { actual: Math.max(0, vertical), side: 'top', opposite: 'bottom' };
  }
  return right >= left
    ? { actual: Math.max(0, horizontal), side: 'right', opposite: 'left' }
    : { actual: Math.max(0, horizontal), side: 'left', opposite: 'right' };
}

/** Required and actual distance if a clearance of either part is violated, else `null`. */
function clearanceViolation(
  a: Part,
  b: Part,
  tolerance: Coord,
): { readonly required: Coord; readonly actual: Coord; readonly area: Box } | null {
  const hit = (owner: Part, other: Part): Box | null => {
    if (owner.clearance === null) return null;
    const grown = expandBox(owner.box, owner.clearance);
    return overlapsBeyond(grown, other.box, tolerance) ? intersectionArea(grown, other.box) : null;
  };
  const areaA = hit(a, b);
  const area = areaA ?? hit(b, a);
  if (area === null) return null;
  const { actual, side, opposite } = separation(a.box, b.box);
  // The larger of the two clearances applies, not their sum.
  const required = Math.max(a.clearance?.[side] ?? 0, b.clearance?.[opposite] ?? 0);
  return { required, actual, area };
}

/** True if this pair is not checked at all: rails and ducts have no clearance, items sit on their rail. */
function sitsOn(item: Part, other: Part): boolean {
  return item.item !== null && other.ref.type === 'rail' && item.item.railId === other.ref.id;
}

/** `limited`: parts whose partner count bounds a pair; `null` = all parts (the preview passes the moved ones). */
function* checkPairs(
  ctx: Context,
  surfaceId: EntityId,
  parts: readonly Part[],
  limited: ReadonlySet<string> | null,
): Generator<undefined, void, undefined> {
  const sorted = [...parts].sort(
    (a, b) =>
      a.box.minX - b.box.minX || a.box.minY - b.box.minY || cmp(partKey(a.ref), partKey(b.ref)),
  );
  const reach = sorted.reduce(
    (max, p) => Math.max(max, p.clearance?.left ?? 0, p.clearance?.right ?? 0),
    0,
  );
  const partners = new Map<string, number>();
  /** Counts the pair for both parts; `false` if all parts that bound it already have the maximum. */
  const take = (code: CabinetIssueCode, a: Part, b: Part): boolean => {
    const keys = [a, b]
      .map((part) => partKey(part.ref))
      .filter((key) => limited === null || limited.has(key))
      .map((key) => `${code}|${key}`);
    // A pair without a bounding part does not concern the preview.
    if (keys.every((key) => (partners.get(key) ?? 0) >= MaxPartnersPerPart)) return false;
    for (const key of keys) partners.set(key, (partners.get(key) ?? 0) + 1);
    return true;
  };

  for (let i = 0; i < sorted.length; i++) {
    yield;
    const a = sorted[i];
    if (a === undefined) continue;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      if (b === undefined) continue;
      if (b.box.minX >= a.box.maxX + reach) break;
      if (sitsOn(a, b) || sitsOn(b, a)) continue;
      const deviceIds = [a, b].flatMap((p) => (p.item === null ? [] : [p.item.deviceId]));
      if (overlapsBeyond(a.box, b.box, ctx.tolerance)) {
        const ducts = a.ref.type === 'duct' && b.ref.type === 'duct';
        const code = ducts ? 'ductOverlap' : 'overlap';
        if (!take(code, a, b)) continue;
        const soft = ducts || usesFallback(a.item) || usesFallback(b.item);
        addIssue(
          ctx,
          code,
          soft ? 'warning' : 'error',
          surfaceId,
          [a.ref, b.ref],
          deviceIds,
          intersectionArea(a.box, b.box),
        );
        continue;
      }
      // Clearance concerns devices against devices and ducts only (ADR 0048).
      if (a.ref.type === 'rail' || b.ref.type === 'rail') continue;
      const violation = clearanceViolation(a, b, ctx.tolerance);
      if (violation === null || !take('clearance', a, b)) continue;
      addIssue(ctx, 'clearance', 'warning', surfaceId, [a.ref, b.ref], deviceIds, violation.area, {
        required: violation.required,
        actual: violation.actual,
      });
    }
  }
}

function surfaceParts(state: DocumentState, geometry: SurfaceGeometry): Part[] {
  const fallback = state.settings.cabinet.defaultClearance;
  return [
    ...geometry.items.map((item): Part => {
      const own = state.cabinetPlacements.get(item.placementId)?.clearance;
      return {
        ref: { type: 'placement', id: item.placementId },
        box: item.box,
        item,
        clearance: rotatedClearance(own ?? fallback, item.rotation),
      };
    }),
    ...geometry.ducts.map((d): Part => ({
      ref: { type: 'duct', id: d.id },
      box: d.box,
      item: null,
      clearance: null,
    })),
    ...geometry.rails.map((r): Part => ({
      ref: { type: 'rail', id: r.rail.id },
      box: r.box,
      item: null,
      clearance: null,
    })),
  ];
}

function surfaceBox(surface: CabinetSurface): Box {
  return { minX: 0, minY: 0, maxX: surface.width, maxY: surface.height };
}

/** Findings of single parts: outside the surface, beyond the rail, depth, missing size, wrong location. */
function checkSingleParts(ctx: Context, geometry: SurfaceGeometry, parts: readonly Part[]): void {
  const { surface } = geometry;
  const bounds = surfaceBox(surface);
  for (const part of parts) {
    const item = part.item;
    const deviceIds = item === null ? [] : [item.deviceId];
    const over = protrusion(bounds, part.box);
    const excess = Math.max(over.top, over.right, over.bottom, over.left);
    if (excess > ctx.tolerance) {
      addIssue(ctx, 'outsideSurface', 'error', surface.id, [part.ref], deviceIds, null, { excess });
    }
    if (item === null) continue;

    const rail = item.railId === null ? undefined : ctx.state.cabinetRails.get(item.railId);
    if (rail !== undefined) {
      const horizontal = rail.orientation === 'horizontal';
      const start = horizontal ? item.box.minX - rail.position.x : item.box.minY - rail.position.y;
      const beyond = Math.max(0, -start, start + item.size.width - rail.length);
      if (beyond > ctx.tolerance) {
        addIssue(ctx, 'beyondRail', 'warning', surface.id, [part.ref], deviceIds, null, {
          excess: beyond,
        });
      }
    }

    const available = surface.availableDepth;
    const depth = item.size.depth;
    if (available !== null && depth !== null && depth > available + ctx.tolerance) {
      addIssue(ctx, 'depthExceeded', 'warning', surface.id, [part.ref], deviceIds, null, {
        available,
        actual: depth,
      });
    } else if (available !== null && item.size.missing.includes('depth')) {
      addIssue(ctx, 'depthExceeded', 'info', surface.id, [part.ref], deviceIds, null, {
        available,
      });
    }

    if (usesFallback(item)) {
      addIssue(ctx, 'sizeMissing', 'warning', surface.id, [part.ref], deviceIds);
    }
    if (findCabinetOfDevice(ctx.state, item.deviceId) !== ctx.cabinetId) {
      addIssue(ctx, 'locationMismatch', 'warning', surface.id, [part.ref], deviceIds);
    }
  }
}

/** Modules of a rack must follow each other in slot order (surface, then row, then position). */
function checkSlotOrder(ctx: Context, cabinet: CabinetGeometry): void {
  if (ctx.state.plcModules.size === 0) return;
  interface Mounted {
    readonly item: CabinetItem;
    readonly slot: number;
    readonly surfaceIndex: number;
  }
  const items = new Map<EntityId, { item: CabinetItem; surfaceIndex: number }>();
  cabinet.surfaces.forEach((s, surfaceIndex) => {
    for (const item of s.items) items.set(item.deviceId, { item, surfaceIndex });
  });
  const racks = new Map<string, { stationId: EntityId; rack: number; modules: Mounted[] }>();
  for (const module of ctx.state.plcModules.values()) {
    const mounted = items.get(module.deviceId);
    if (mounted === undefined || module.stationId === null) continue;
    const key = `${module.stationId}|${String(module.rack)}`;
    let rack = racks.get(key);
    if (rack === undefined) {
      rack = { stationId: module.stationId, rack: module.rack, modules: [] };
      racks.set(key, rack);
    }
    rack.modules.push({ ...mounted, slot: module.slot });
  }

  /** Negative: `a` is mounted before `b`. */
  const mountingOrder = (a: Mounted, b: Mounted): number => {
    if (a.surfaceIndex !== b.surfaceIndex) return a.surfaceIndex - b.surfaceIndex;
    const railA = a.item.railId === null ? undefined : ctx.state.cabinetRails.get(a.item.railId);
    if (railA !== undefined && a.item.railId === b.item.railId) {
      return railA.orientation === 'horizontal'
        ? a.item.box.minX - b.item.box.minX
        : a.item.box.minY - b.item.box.minY;
    }
    const railB = b.item.railId === null ? undefined : ctx.state.cabinetRails.get(b.item.railId);
    const rowA = railA?.position ?? { x: a.item.box.minX, y: a.item.box.minY };
    const rowB = railB?.position ?? { x: b.item.box.minX, y: b.item.box.minY };
    return rowA.y - rowB.y || rowA.x - rowB.x;
  };

  for (const rack of racks.values()) {
    const modules = rack.modules.sort(
      (a, b) => a.slot - b.slot || cmp(a.item.deviceId, b.item.deviceId),
    );
    const wrong = new Set<Mounted>();
    for (let i = 1; i < modules.length; i++) {
      const previous = modules[i - 1];
      const next = modules[i];
      if (previous === undefined || next === undefined || previous.slot === next.slot) continue;
      if (mountingOrder(previous, next) > 0) wrong.add(previous).add(next);
    }
    const first = modules.find((m) => wrong.has(m));
    if (first === undefined) continue;
    const involved = modules.filter((m) => wrong.has(m));
    addIssue(
      ctx,
      'plcSlotOrder',
      'info',
      first.item.surfaceId,
      involved.map((m) => ({ type: 'placement', id: m.item.placementId })),
      involved.map((m) => m.item.deviceId),
      null,
      { rack: rack.rack, station: ctx.state.plcStations.get(rack.stationId)?.name ?? '' },
    );
  }
}

/** Findings in a fixed order: cabinet, surface, code, parts, devices. */
function sortIssues(state: DocumentState, issues: CabinetIssue[]): void {
  const codeRank = new Map(CabinetIssueCodes.map((c, i) => [c, i]));
  const cabinetRank = new Map(orderedCabinetIds(state).map((id, i) => [id, i]));
  const surfaceRank = (id: EntityId | null): number => {
    if (id === null) return Number.MAX_SAFE_INTEGER;
    return state.cabinetSurfaces.get(id)?.sortIndex ?? 0;
  };
  const rows = issues.map((issue) => ({
    issue,
    key: `${issue.parts.map(partKey).join(',')}|${issue.deviceIds.join(',')}`,
  }));
  rows.sort(
    (a, b) =>
      (cabinetRank.get(a.issue.cabinetId) ?? 0) - (cabinetRank.get(b.issue.cabinetId) ?? 0) ||
      surfaceRank(a.issue.surfaceId) - surfaceRank(b.issue.surfaceId) ||
      cmp(a.issue.surfaceId ?? '', b.issue.surfaceId ?? '') ||
      (codeRank.get(a.issue.code) ?? 0) - (codeRank.get(b.issue.code) ?? 0) ||
      cmp(a.key, b.key),
  );
  rows.forEach((row, i) => {
    issues[i] = row.issue;
  });
}

/**
 * Layout and findings of some cabinets for a set of placements. `isPlaced` answers for the same set.
 * `limited` restricts the partner limit to these parts (preview), see `checkPairs`.
 */
function drain(steps: Generator<undefined, CabinetLayoutModel, undefined>): CabinetLayoutModel {
  for (;;) {
    const next = steps.next();
    if (next.done === true) return next.value;
  }
}

function* layoutSteps(
  state: DocumentState,
  cabinetIds: readonly EntityId[],
  placements: Iterable<CabinetPlacement>,
  isPlaced: (deviceId: EntityId) => boolean,
  limited: ReadonlySet<string> | null = null,
): Generator<undefined, CabinetLayoutModel, undefined> {
  const geometry = buildCabinetGeometry(state, cabinetIds, placements);
  yield;
  const unplaced = unplacedDevices(state, cabinetIds, isPlaced);
  yield;
  const issues: CabinetIssue[] = [];
  for (const cabinet of geometry) {
    const ctx: Context = {
      state,
      cabinetId: cabinet.cabinetId,
      tolerance: state.settings.cabinet.collisionTolerance,
      issues,
    };
    for (const surface of cabinet.surfaces) {
      const parts = surfaceParts(state, surface);
      checkSingleParts(ctx, surface, parts);
      yield* checkPairs(ctx, surface.surface.id, parts, limited);
    }
    checkSlotOrder(ctx, cabinet);
    for (const deviceId of unplaced.get(cabinet.cabinetId) ?? []) {
      addIssue(ctx, 'notPlaced', 'info', null, [], [deviceId]);
    }
  }
  yield;
  sortIssues(state, issues);
  yield;
  const items = geometry.flatMap((c) => c.surfaces.flatMap((s) => s.items));
  return {
    revision: state.revision,
    items,
    itemByDevice: new Map(items.map((i) => [i.deviceId, i])),
    unplaced,
    rails: railUsages(geometry),
    issues,
  };
}

/** `computeCabinetLayout` in steps (ADR 0076), with the same result. */
export function computeCabinetLayoutSteps(
  state: DocumentState,
): Generator<undefined, CabinetLayoutModel, undefined> {
  return layoutSteps(
    state,
    orderedCabinetIds(state),
    state.cabinetPlacements.values(),
    (deviceId) => state.getPlacementByDevice(deviceId) !== undefined,
  );
}

export const computeCabinetLayout: ComputeCabinetLayout = (state) =>
  drain(computeCabinetLayoutSteps(state));

type MountTarget = Exclude<CabinetPlacementTarget, { readonly type: 'notMounted' }>;

/** ID of a placement that does not exist yet (preview). */
export const previewPlacementId = (deviceId: EntityId): EntityId => `preview:${deviceId}`;

/**
 * The placements that placing `deviceIds` on `target` produces (contract `placeDevices`), shared by the drag
 * preview and the command. Cables, unknown and repeated devices are left out. Existing placements keep ID and
 * clearance; new ones get `newId(deviceId)`.
 * - Rail: seamlessly one after another from `offset`; without `offset` from the first gap that takes all of
 *   them, else behind the last part.
 * - Surface: side by side from `position`, separated by the larger of the two clearances.
 */
export function planCabinetPlacements(
  state: DocumentState,
  deviceIds: readonly EntityId[],
  target: MountTarget,
  newId: (deviceId: EntityId) => EntityId = previewPlacementId,
): readonly CabinetPlacement[] {
  const devices = [...new Set(deviceIds)].filter(
    (id) => state.devices.has(id) && state.getCableByDevice(id) === undefined,
  );
  const sizes = resolveCabinetDeviceSizes(state, devices);
  const make = (deviceId: EntityId, mount: CabinetPlacement['mount']): CabinetPlacement => {
    const existing = state.getPlacementByDevice(deviceId);
    return {
      id: existing?.id ?? newId(deviceId),
      deviceId,
      mount,
      clearance: existing?.clearance ?? null,
    };
  };

  if (target.type === 'rail') {
    const rail = state.cabinetRails.get(target.railId);
    if (rail === undefined) return [];
    let offset = target.offset ?? freeRailOffset(state, rail.id, devices, sizes);
    return devices.map((deviceId) => {
      const placement = make(deviceId, {
        type: 'rail',
        railId: rail.id,
        offset,
        axisOffset: target.axisOffset ?? 0,
      });
      offset += sizes.get(deviceId)?.width ?? 0;
      return placement;
    });
  }

  if (!state.cabinetSurfaces.has(target.surfaceId)) return [];
  const rotation = target.rotation ?? 0;
  const clearanceOf = (deviceId: EntityId): CabinetClearance =>
    rotatedClearance(
      state.getPlacementByDevice(deviceId)?.clearance ?? state.settings.cabinet.defaultClearance,
      rotation,
    );
  let x = target.position.x;
  return devices.map((deviceId, i) => {
    const previous = devices[i - 1];
    if (previous !== undefined) {
      x += Math.max(clearanceOf(previous).right, clearanceOf(deviceId).left);
    }
    const placement = make(deviceId, {
      type: 'surface',
      surfaceId: target.surfaceId,
      position: { x, y: target.position.y },
      rotation,
    });
    const size = sizes.get(deviceId);
    if (size !== undefined) x += rotatedSize(size.width, size.height, rotation).width;
    return placement;
  });
}

/** First gap on the rail for all moved devices together, else behind the last part. */
function freeRailOffset(
  state: DocumentState,
  railId: EntityId,
  moved: readonly EntityId[],
  sizes: ReturnType<typeof resolveCabinetDeviceSizes>,
): Coord {
  const rail = state.cabinetRails.get(railId);
  if (rail === undefined) return 0;
  const others = state
    .getRailPlacementIds(railId)
    .flatMap((id) => state.cabinetPlacements.get(id) ?? [])
    .filter((p) => !moved.includes(p.deviceId));
  const otherSizes = resolveCabinetDeviceSizes(
    state,
    others.map((p) => p.deviceId),
  );
  const occupied = others.map((p) => {
    const start = p.mount.type === 'rail' ? p.mount.offset : 0;
    return { start, end: start + (otherSizes.get(p.deviceId)?.width ?? 0) };
  });
  const length = moved.reduce((sum, id) => sum + (sizes.get(id)?.width ?? 0), 0);
  return (
    findRailGap(rail.length, occupied, length) ??
    occupied.reduce((end, i) => Math.max(end, i.end), 0)
  );
}

export const checkCabinetPlacement: CheckCabinetPlacement = (state, deviceIds, target) => {
  const planned = planCabinetPlacements(state, deviceIds, target);
  const surfaceId =
    target.type === 'rail' ? state.cabinetRails.get(target.railId)?.surfaceId : target.surfaceId;
  const cabinetId =
    surfaceId === undefined ? undefined : state.cabinetSurfaces.get(surfaceId)?.cabinetId;
  if (cabinetId === undefined || planned.length === 0) return { items: [], issues: [] };

  const moved = new Map(planned.map((p) => [p.deviceId, p]));
  const placements = [
    ...[...state.cabinetPlacements.values()].filter((p) => !moved.has(p.deviceId)),
    ...planned,
  ];
  // New placements are not in the state; their clearance is the project default anyway.
  const model = drain(
    layoutSteps(
      state,
      [cabinetId],
      placements,
      (id) => moved.has(id) || state.getPlacementByDevice(id) !== undefined,
      new Set(planned.map((p) => partKey({ type: 'placement', id: p.id }))),
    ),
  );
  return {
    items: model.items.filter((i) => moved.has(i.deviceId)),
    issues: model.issues.filter((issue) => issue.deviceIds.some((id) => moved.has(id))),
  };
};
