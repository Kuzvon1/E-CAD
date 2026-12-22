import type { BuildCabinetTree, CabinetRail, CabinetTreeNode } from '../contracts/cabinet';
import type { DocumentState } from '../contracts/commands';
import type { Device } from '../contracts/device';
import type { EntityId } from '../contracts/document';
import { naturalCompareDesignation } from '../rules/deviceDesignation';
import { createStateDesignationFormatter } from '../symbols/textValues';

/**
 * Navigator-Gruppe Schaltschrank (M8), rein. Schränke natürlich nach Name; darunter die Flächen in ihrer
 * Reihenfolge, danach die noch nicht platzierten Betriebsmittel. Unter der Fläche zuerst die Schienen (von oben
 * nach unten, links nach rechts) mit ihren Bauteilen, dann die direkt montierten (zeilenweise).
 */

/** Schrank, in den das Betriebsmittel nach seinem Ort gehört (der nächste übergeordnete gewinnt). */
function cabinetIdOfDevice(state: DocumentState, device: Device): EntityId | undefined {
  let nodeId = device.locationNodeId;
  if (nodeId === null) return state.getCabinetByLocation(null)?.id;
  const seen = new Set<EntityId>();
  while (nodeId !== null && !seen.has(nodeId)) {
    seen.add(nodeId);
    const cabinet = state.getCabinetByLocation(nodeId);
    if (cabinet !== undefined) return cabinet.id;
    nodeId = state.structureNodes.get(nodeId)?.parentId ?? null;
  }
  return undefined;
}

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export const buildCabinetTree: BuildCabinetTree = (state) => {
  const format = createStateDesignationFormatter(state);
  const label = (deviceId: EntityId): string => {
    const device = state.devices.get(deviceId);
    return device === undefined ? '' : format(device, { mode: 'full' });
  };
  const deviceNode = (placementId: EntityId): CabinetTreeNode[] => {
    const p = state.cabinetPlacements.get(placementId);
    return p === undefined
      ? []
      : [{ type: 'device', deviceId: p.deviceId, placementId, label: label(p.deviceId) }];
  };

  const surfaceChildren = (surfaceId: EntityId): CabinetTreeNode[] => {
    const rails = state
      .getCabinetRailIds(surfaceId)
      .map((id) => state.cabinetRails.get(id))
      .filter((r): r is CabinetRail => r !== undefined)
      .sort(
        (a, b) => a.position.y - b.position.y || a.position.x - b.position.x || byId(a.id, b.id),
      );
    const position = (id: EntityId): { x: number; y: number } => {
      const mount = state.cabinetPlacements.get(id)?.mount;
      return mount?.type === 'surface' ? mount.position : { x: 0, y: 0 };
    };
    const direct = [...state.getSurfacePlacementIds(surfaceId)].sort(
      (a, b) => position(a).y - position(b).y || position(a).x - position(b).x || byId(a, b),
    );
    return [...rails.flatMap((r) => state.getRailPlacementIds(r.id)), ...direct].flatMap(
      deviceNode,
    );
  };

  const unplaced = new Map<EntityId, CabinetTreeNode[]>();
  const open = [...state.devices.values()]
    .filter(
      (d) =>
        state.getPlacementByDevice(d.id) === undefined &&
        state.getCableByDevice(d.id) === undefined,
    )
    .map((d) => ({ device: d, text: label(d.id) }))
    .sort((a, b) => naturalCompareDesignation(a.text, b.text) || byId(a.device.id, b.device.id));
  for (const { device, text } of open) {
    const cabinetId = cabinetIdOfDevice(state, device);
    if (cabinetId === undefined) continue;
    const list = unplaced.get(cabinetId) ?? [];
    list.push({ type: 'device', deviceId: device.id, placementId: null, label: text });
    unplaced.set(cabinetId, list);
  }

  return [...state.cabinets.values()]
    .sort((a, b) => naturalCompareDesignation(a.name, b.name) || byId(a.id, b.id))
    .map((cabinet) => ({
      type: 'cabinet',
      cabinetId: cabinet.id,
      label: cabinet.name,
      children: [
        ...state.getCabinetSurfaceIds(cabinet.id).flatMap((surfaceId): CabinetTreeNode[] => {
          const surface = state.cabinetSurfaces.get(surfaceId);
          return surface === undefined
            ? []
            : [
                {
                  type: 'surface',
                  surfaceId,
                  label: surface.name,
                  children: surfaceChildren(surfaceId),
                },
              ];
        }),
        ...(unplaced.get(cabinet.id) ?? []),
      ],
    }));
};
