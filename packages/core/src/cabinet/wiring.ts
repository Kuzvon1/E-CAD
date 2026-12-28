import type { CabinetDuct, CabinetSurface } from '../contracts/cabinet';
import type {
  CabinetDuctFill,
  CabinetItem,
  CabinetWire,
  CabinetWireKind,
  CabinetWiringModel,
  ComputeCabinetWiring,
  DuctNetwork,
  DuctRoute,
  DuctRouteEnd,
} from '../contracts/cabinetLayout';
import type { DocumentState } from '../contracts/commands';
import type { ConnectionEndpoint, DerivedConnection } from '../contracts/connections';
import type { EntityId } from '../contracts/document';
import type { Coord, Point } from '../contracts/geometry';
import type { CrossSection, WireColor } from '../contracts/wiring';
import { compareStrings, createNaturalCompare } from '../connectivity/natural';
import { stripSideOf } from '../connectivity/strip';
import { createEndpointKeyer } from '../connections/endpointKey';
import { createDuctNetwork } from './ductNetwork';
import { computeDuctFill, type DuctOccupancy } from './fill';
import { linearPartBox, manhattanDistance } from './geometry';
import { buildPotentialChain, NodeGroups } from './potentialChain';
import { wireOuterDiameter } from './wireDiameter';

/**
 * Wiring list, estimated wire lengths and duct fill per cabinet (contract `ComputeCabinetWiring`, ADR 0049).
 * Pure and deterministic; nothing is stored. Takes the layout as input and never computes it.
 */

/** A connection end as the wiring list sees it. */
interface End {
  readonly endpoint: ConnectionEndpoint;
  /** Cabinet the device is mounted in or belongs to; `null` = field, potential or open end. */
  readonly cabinetId: EntityId | null;
  /** Physical connection point (terminals: entry, level and side). */
  readonly node: string;
  /** Connection text, only for the order. */
  readonly text: string;
  /** Placed: (surface rank, y, x). Not placed and outside ends come later. */
  readonly rank: number;
  readonly y: Coord;
  readonly x: Coord;
  readonly placed: {
    readonly surfaceId: EntityId;
    readonly route: DuctRouteEnd;
  } | null;
}

interface Attributes {
  readonly number: string;
  readonly color: WireColor | null;
  readonly crossSection: CrossSection | null;
}

interface Anchor {
  readonly end: End;
  readonly potential: End;
  readonly potentialId: EntityId;
  readonly connection: DerivedConnection;
}

interface Way {
  readonly length: Coord;
  readonly segments: DuctRoute['segments'];
  readonly crossesSurface: boolean;
}

/** One row "pin to potential" or one proposed link, before it becomes a wire. */
interface PotentialRow {
  readonly kind: 'potential' | 'potentialLink';
  readonly from: End;
  readonly to: End;
  readonly attributes: Attributes;
  readonly connectionIndices: number[];
  readonly otherNumbers: string[];
  readonly potentialId: EntityId;
}

interface CabinetWork {
  readonly wires: { readonly wire: CabinetWire; readonly from: End; readonly to: End }[];
  readonly occupancies: Map<EntityId, DuctOccupancy[]>;
  /** Potential anchors by potential. */
  readonly anchors: Map<EntityId, Anchor[]>;
}

/** The drawn connection of a pin to the potential, as it is. */
function drawnRow({ end, potential, potentialId, connection }: Anchor): PotentialRow {
  return {
    kind: 'potential',
    from: end,
    to: potential,
    attributes: connection,
    connectionIndices: [connection.index],
    otherNumbers: [],
    potentialId,
  };
}

/**
 * Proposed wires of one potential (`anchors` in mounting order). Every drawn connection is listed in the
 * connection indices of one of the rows, and no drawn wire number gets lost.
 */
function* chainRows(
  potentialId: EntityId,
  anchors: readonly Anchor[],
  groups: NodeGroups,
): Generator<undefined, PotentialRow[], undefined> {
  const { links, singles, merged } = buildPotentialChain(
    anchors,
    (a) => a.end.node,
    groups,
    (a) => a.connection.crossSection,
  );
  const rows: PotentialRow[] = singles.map(drawnRow);
  /** The row a group belongs to: the one that leads to it, else the one that starts there. */
  const rowOf = new Map<Anchor, PotentialRow>();
  singles.forEach((single, i) => {
    const row = rows[i];
    if (row !== undefined) rowOf.set(single, row);
  });
  for (const [from, to] of links) {
    // Attributes of the wire at the destination, else of the start; both have the same cross section.
    const row: PotentialRow = {
      kind: 'potentialLink',
      from: from.end,
      to: to.end,
      attributes: {
        number: to.connection.number || from.connection.number,
        color: to.connection.color ?? from.connection.color,
        crossSection: to.connection.crossSection,
      },
      connectionIndices: [from.connection.index, to.connection.index],
      otherNumbers: [],
      potentialId,
    };
    rows.push(row);
    rowOf.set(to, row);
    if (!rowOf.has(from)) rowOf.set(from, row);
  }

  const numbers = new Set(rows.map((row) => row.attributes.number));
  for (const anchor of anchors) {
    yield;
    let row = rowOf.get(anchor);
    // Not a representative: find the group it was merged into.
    for (const [representative, others] of merged) {
      if (row === undefined && others.includes(anchor)) row = rowOf.get(representative);
    }
    if (row === undefined) continue;
    if (!row.connectionIndices.includes(anchor.connection.index)) {
      row.connectionIndices.push(anchor.connection.index);
    }
  }
  // A number counts as lost if no row shows it; representatives may be among the losers, too.
  for (const anchor of anchors) {
    yield;
    const { number, index } = anchor.connection;
    if (number === '' || numbers.has(number)) continue;
    const row = rows.find((r) => r.connectionIndices.includes(index));
    if (row === undefined) continue;
    numbers.add(number);
    row.otherNumbers.push(number);
  }
  return rows;
}

const UnplacedRank = Number.MAX_SAFE_INTEGER - 1;
const OutsideRank = Number.MAX_SAFE_INTEGER;

/** Position of a terminal inside its (possibly rotated) strip. */
function entryPoint(item: CabinetItem, entryId: EntityId | null): Point {
  const { box } = item;
  const centre = {
    x: Math.floor((box.minX + box.maxX) / 2),
    y: Math.floor((box.minY + box.maxY) / 2),
  };
  const entry = entryId === null ? undefined : item.size.entries.find((e) => e.entryId === entryId);
  if (entry === undefined) return centre;
  const along = entry.start + Math.floor(entry.width / 2);
  switch (item.rotation) {
    case 0:
      return { x: box.minX + along, y: centre.y };
    case 90_000:
      return { x: centre.x, y: box.minY + along };
    case 180_000:
      return { x: box.maxX - along, y: centre.y };
    case 270_000:
      return { x: centre.x, y: box.maxY - along };
  }
}

/** Cabinet of every device that is mounted in or belongs to one. */
function cabinetsOfDevices(
  state: DocumentState,
  layout: Parameters<ComputeCabinetWiring>[2],
): Map<EntityId, EntityId> {
  const result = new Map<EntityId, EntityId>();
  for (const [cabinetId, deviceIds] of layout.unplaced) {
    for (const deviceId of deviceIds) result.set(deviceId, cabinetId);
  }
  for (const item of layout.items) {
    const surface = state.cabinetSurfaces.get(item.surfaceId);
    if (surface !== undefined) result.set(item.deviceId, surface.cabinetId);
  }
  return result;
}

function createEnds(
  state: DocumentState,
  layout: Parameters<ComputeCabinetWiring>[2],
  surfaceRank: ReadonlyMap<EntityId, number>,
): (endpoint: ConnectionEndpoint) => End {
  const text = createEndpointKeyer(state);
  const cabinetOf = cabinetsOfDevices(state, layout);
  const cache = new Map<string, End>();

  const resolve = (endpoint: ConnectionEndpoint, key: string): End => {
    const outside: End = {
      endpoint,
      cabinetId: null,
      node: key,
      text: text(endpoint),
      rank: OutsideRank,
      y: 0,
      x: 0,
      placed: null,
    };
    let deviceId: EntityId | null = null;
    let entryId: EntityId | null = null;
    let node = key;
    if (endpoint.type === 'pin') {
      const symbol = state.pageObjects.get(endpoint.pin.objectId);
      if (symbol?.kind !== 'symbol') return outside;
      const { connectionId } = endpoint.pin;
      const definition = state.projectSymbols.get(symbol.symbolId)?.definition;
      const ref = symbol.stripAssignments?.[connectionId];
      if (ref !== undefined && state.stripEntries.has(ref.entryId)) {
        entryId = ref.entryId;
        const side =
          definition === undefined
            ? ''
            : stripSideOf(definition, symbol.stripAssignments, connectionId);
        node = `T\n${ref.entryId}\n${String(ref.level)}\n${side}`;
      } else {
        deviceId = symbol.deviceId;
        const name =
          symbol.connectionNames[connectionId] ??
          definition?.connections.find((c) => c.id === connectionId)?.defaultName ??
          '';
        if (deviceId !== null && name !== '') node = `D\n${deviceId}\n${name}`;
      }
    } else if (endpoint.type === 'stripPin') {
      entryId = endpoint.entryId;
      node = `T\n${endpoint.entryId}\n${String(endpoint.level)}\n`;
    } else {
      return outside;
    }
    if (entryId !== null) {
      const stripId = state.stripEntries.get(entryId)?.stripId;
      deviceId =
        stripId === undefined ? null : (state.terminalStrips.get(stripId)?.deviceId ?? null);
    }
    const cabinetId = deviceId === null ? undefined : cabinetOf.get(deviceId);
    if (deviceId === null || cabinetId === undefined) return { ...outside, node };
    const item = layout.itemByDevice.get(deviceId);
    if (item === undefined) return { ...outside, node, cabinetId, rank: UnplacedRank };
    const point = entryPoint(item, entryId);
    const upright = item.rotation === 0 || item.rotation === 180_000;
    return {
      ...outside,
      node,
      cabinetId,
      rank: surfaceRank.get(item.surfaceId) ?? UnplacedRank,
      y: point.y,
      x: point.x,
      placed: {
        surfaceId: item.surfaceId,
        route: { point, access: upright ? 'vertical' : 'horizontal' },
      },
    };
  };

  return (endpoint) => {
    const key =
      endpoint.type === 'pin'
        ? `P\n${endpoint.pin.objectId}\n${endpoint.pin.connectionId}`
        : endpoint.type === 'stripPin'
          ? `S\n${endpoint.entryId}\n${String(endpoint.level)}`
          : endpoint.type === 'potential'
            ? `V\n${endpoint.connectorId}`
            : `O\n${endpoint.objectId}`;
    let end = cache.get(key);
    if (end === undefined) {
      end = resolve(endpoint, key);
      cache.set(key, end);
    }
    return end;
  };
}

/** Way between two placed ends: through the ducts, else the direct distance |Δx| + |Δy|. */
function createRouter(
  surfaces: ReadonlyMap<EntityId, CabinetSurface>,
  ductsOfSurface: (surfaceId: EntityId) => readonly CabinetDuct[],
): (from: NonNullable<End['placed']>, to: NonNullable<End['placed']>) => Way {
  const networks = new Map<EntityId, DuctNetwork>();
  const routes = new Map<string, Way>();

  const network = (surfaceId: EntityId): DuctNetwork => {
    let result = networks.get(surfaceId);
    if (result === undefined) {
      result = createDuctNetwork(
        ductsOfSurface(surfaceId).map((duct) => ({
          id: duct.id,
          orientation: duct.orientation,
          box: linearPartBox(duct.orientation, duct.position, duct.length, duct.faceWidth),
        })),
      );
      networks.set(surfaceId, result);
    }
    return result;
  };

  const onSurface = (surfaceId: EntityId, from: DuctRouteEnd, to: DuctRouteEnd): Way => {
    const key = [
      surfaceId,
      from.point.x,
      from.point.y,
      from.access,
      to.point.x,
      to.point.y,
      to.access,
    ].join(' ');
    let way = routes.get(key);
    if (way === undefined) {
      const route = network(surfaceId).route(from, to);
      way = {
        length: route?.length ?? manhattanDistance(from.point, to.point),
        segments: route?.segments ?? [],
        crossesSurface: false,
      };
      routes.set(key, way);
    }
    return way;
  };

  const transitionOf = (surfaceId: EntityId): DuctRouteEnd => ({
    point: surfaces.get(surfaceId)?.wireTransition ?? { x: 0, y: 0 },
    access: 'any',
  });

  return (from, to) => {
    if (from.surfaceId === to.surfaceId) return onSurface(from.surfaceId, from.route, to.route);
    const first = onSurface(from.surfaceId, from.route, transitionOf(from.surfaceId));
    const second = onSurface(to.surfaceId, transitionOf(to.surfaceId), to.route);
    return {
      length: first.length + second.length,
      segments: [...first.segments, ...second.segments],
      crossesSurface: true,
    };
  };
}

/**
 * `computeCabinetWiring` in steps (ADR 0076): yields between connections, wires and ducts so that the report
 * calculation does not block the window. Same result as in one go.
 */
export function* computeCabinetWiringSteps(
  state: Parameters<ComputeCabinetWiring>[0],
  connections: Parameters<ComputeCabinetWiring>[1],
  layout: Parameters<ComputeCabinetWiring>[2],
): Generator<undefined, CabinetWiringModel, undefined> {
  const settings = state.settings.cabinet;
  const natural = createNaturalCompare();

  const surfaces = new Map<EntityId, CabinetSurface>();
  const surfaceRank = new Map<EntityId, number>();
  const ductsBySurface = new Map<EntityId, readonly CabinetDuct[]>();
  const work = new Map<EntityId, CabinetWork>();
  for (const cabinetId of state.cabinets.keys()) {
    work.set(cabinetId, { wires: [], occupancies: new Map(), anchors: new Map() });
    state.getCabinetSurfaceIds(cabinetId).forEach((surfaceId, index) => {
      const surface = state.cabinetSurfaces.get(surfaceId);
      if (surface === undefined) return;
      surfaces.set(surfaceId, surface);
      surfaceRank.set(surfaceId, index);
      const ducts = state.getCabinetDuctIds(surfaceId).flatMap((id) => {
        const duct = state.cabinetDucts.get(id);
        return duct === undefined ? [] : [duct];
      });
      ducts.sort(
        (a, b) =>
          a.position.y - b.position.y || a.position.x - b.position.x || compareStrings(a.id, b.id),
      );
      ductsBySurface.set(surfaceId, ducts);
    });
  }

  yield;
  const endOf = createEnds(state, layout, surfaceRank);
  yield;
  const wayBetween = createRouter(surfaces, (id) => ductsBySurface.get(id) ?? []);
  const compareEnds = (a: End, b: End): number =>
    a.rank - b.rank || a.y - b.y || a.x - b.x || natural(a.text, b.text);

  const add = (
    cabinetId: EntityId,
    kind: CabinetWireKind,
    from: End,
    to: End,
    attributes: Attributes,
    connectionIndices: readonly number[],
    potentialId: EntityId | null,
    otherNumbers: readonly string[] = [],
  ): void => {
    const cabinet = work.get(cabinetId);
    if (cabinet === undefined) return;
    const internal = kind === 'wire' || kind === 'potentialLink';
    const missing = [from, to].some((end) => end.cabinetId === cabinetId && end.placed === null);
    let estimatedLength: Coord | null = null;
    let way: Way | null = null;
    if (internal && from.placed !== null && to.placed !== null) {
      way = wayBetween(from.placed, to.placed);
      const total =
        way.length +
        2 * settings.lengthEndAllowance +
        (way.crossesSurface ? settings.lengthTransitionAllowance : 0);
      // Round up to full 10 mm, in integers.
      estimatedLength =
        Math.ceil((total * (100 + settings.lengthReservePercent)) / 100_000) * 1_000;
    }
    const wireKey = cabinet.wires.length;
    const diameter = wireOuterDiameter(attributes.crossSection, settings.wireDiameters);
    for (const segment of way?.segments ?? []) {
      let list = cabinet.occupancies.get(segment.ductId);
      if (list === undefined) {
        list = [];
        cabinet.occupancies.set(segment.ductId, list);
      }
      list.push({ wireKey, from: segment.from, to: segment.to, diameter });
    }
    cabinet.wires.push({
      from,
      to,
      wire: {
        kind,
        from: from.endpoint,
        to: to.endpoint,
        connectionIndices,
        potentialId,
        number: attributes.number,
        otherNumbers,
        color: attributes.color,
        crossSection: attributes.crossSection,
        lengthStatus: missing ? 'notPlaced' : way === null ? 'notApplicable' : 'estimated',
        estimatedLength,
        ductIds: [...new Set((way?.segments ?? []).map((s) => s.ductId))],
        crossesSurface: way?.crossesSurface ?? false,
      },
    });
  };

  // Drawn connections; pins at potential connectors are collected for the chains.
  const groups = new NodeGroups();
  for (const connection of connections.connections) {
    yield;
    const a = endOf(connection.from);
    const b = endOf(connection.to);
    if (a.cabinetId === null && b.cabinetId === null) continue;
    // Pins that are already connected inside the cabinet (wire, bridge or cable) form one group.
    if (a.cabinetId !== null && a.cabinetId === b.cabinetId) groups.union(a.node, b.node);
    // Cable cores belong to the cable plan, bridges to the terminal plan.
    if (connection.kind === 'bridge' || connection.cableCoreId !== null) continue;

    if (a.cabinetId !== null && a.cabinetId === b.cabinetId) {
      const [from, to] = compareEnds(a, b) <= 0 ? [a, b] : [b, a];
      add(a.cabinetId, 'wire', from, to, connection, [connection.index], null);
      continue;
    }
    for (const [end, other] of [
      [a, b],
      [b, a],
    ] as const) {
      if (end.cabinetId === null) continue;
      if (other.endpoint.type !== 'potential') {
        add(end.cabinetId, 'external', end, other, connection, [connection.index], null);
        continue;
      }
      const cabinet = work.get(end.cabinetId);
      if (cabinet === undefined) continue;
      const { potentialId } = other.endpoint;
      let list = cabinet.anchors.get(potentialId);
      if (list === undefined) {
        list = [];
        cabinet.anchors.set(potentialId, list);
      }
      list.push({ end, potential: other, potentialId, connection });
    }
  }

  // Potential chains, after all groups are known.
  const chain = settings.potentialWiring === 'chain';
  for (const [cabinetId, cabinet] of work) {
    for (const [potentialId, anchors] of cabinet.anchors) {
      anchors.sort((a, b) => compareEnds(a.end, b.end) || a.connection.index - b.connection.index);
      // Protective conductors are never looped from device to device (ADR 0049).
      const type = state.potentials.get(potentialId)?.type;
      const rows =
        chain && type !== 'PE' && type !== 'PEN'
          ? yield* chainRows(potentialId, anchors, groups)
          : anchors.map(drawnRow);
      for (const row of rows) {
        yield;
        add(
          cabinetId,
          row.kind,
          row.from,
          row.to,
          row.attributes,
          row.connectionIndices,
          row.potentialId,
          row.otherNumbers,
        );
      }
    }
  }

  const cabinets = new Map<
    EntityId,
    NonNullable<ReturnType<CabinetWiringModel['cabinets']['get']>>
  >();
  for (const [cabinetId, cabinet] of work) {
    yield;
    cabinet.wires.sort(
      (a, b) =>
        compareEnds(a.from, b.from) ||
        compareEnds(a.to, b.to) ||
        (a.wire.connectionIndices[0] ?? 0) - (b.wire.connectionIndices[0] ?? 0),
    );
    const ducts: CabinetDuctFill[] = [];
    for (const surfaceId of state.getCabinetSurfaceIds(cabinetId)) {
      for (const duct of ductsBySurface.get(surfaceId) ?? []) {
        yield;
        ducts.push(
          computeDuctFill({
            ductId: duct.id,
            faceWidth: duct.faceWidth,
            depth: duct.depth,
            limitPercent: duct.maxFillPercent ?? settings.ductMaxFillPercent,
            occupancies: cabinet.occupancies.get(duct.id) ?? [],
          }),
        );
      }
    }
    const wires = cabinet.wires.map((w) => w.wire);
    const unroutedWireCount = wires.filter(
      (w) => w.lengthStatus === 'notPlaced' && (w.kind === 'wire' || w.kind === 'potentialLink'),
    ).length;
    cabinets.set(cabinetId, { wires, ducts, unroutedWireCount });
  }

  return { revision: layout.revision, cabinets };
}

export const computeCabinetWiring: ComputeCabinetWiring = (state, connections, layout) => {
  const steps = computeCabinetWiringSteps(state, connections, layout);
  for (;;) {
    const next = steps.next();
    if (next.done === true) return next.value;
  }
};
