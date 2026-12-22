import type { DocumentState } from '../contracts/commands';
import type { EntityId } from '../contracts/document';
import type { FindCabinetOfDevice } from '../contracts/cabinetLayout';

/**
 * Which cabinet a device belongs to according to its location (ADR 0045): the cabinet at its own location,
 * otherwise at the nearest parent location. Devices without a location belong to the cabinet without a
 * location. Cables are always field equipment.
 */

/** Cabinet of a location node or of its nearest ancestor; `null` = none. */
export function findCabinetOfLocation(
  state: DocumentState,
  locationNodeId: EntityId | null,
): EntityId | null {
  if (locationNodeId === null) return state.getCabinetByLocation(null)?.id ?? null;
  const visited = new Set<EntityId>();
  let nodeId: EntityId | null = locationNodeId;
  while (nodeId !== null && !visited.has(nodeId)) {
    visited.add(nodeId);
    const cabinet = state.getCabinetByLocation(nodeId);
    if (cabinet !== undefined) return cabinet.id;
    nodeId = state.structureNodes.get(nodeId)?.parentId ?? null;
  }
  return null;
}

export const findCabinetOfDevice: FindCabinetOfDevice = (state, deviceId) => {
  const device = state.devices.get(deviceId);
  if (device === undefined || state.getCableByDevice(deviceId) !== undefined) return null;
  return findCabinetOfLocation(state, device.locationNodeId);
};
