import type { EntityId } from '../contracts/document';
import type { BuildPlcTree, PlcModule, PlcStation, PlcTreeNode } from '../contracts/plc';
import { formatPlcAddress } from '../plc/address';
import { naturalCompareDesignation } from '../rules/deviceDesignation';
import { createStateDesignationFormatter } from '../symbols/textValues';

/**
 * Navigator-Gruppe SPS (M7), rein. Reihenfolge wie `PlcAssignmentModel.moduleIds`: Steuerungen natürlich
 * nach Name, jede gefolgt von ihren dezentralen Stationen (nach Name), zuletzt die Gruppe ohne Station
 * (`stationId = null`, Beschriftung liefert die Oberfläche; fehlt, wenn leer).
 */
export const buildPlcTree: BuildPlcTree = (state) => {
  const format = createStateDesignationFormatter(state);
  const byName = (a: PlcStation, b: PlcStation): number =>
    naturalCompareDesignation(a.name, b.name) || (a.id < b.id ? -1 : 1);
  const stations = [...state.plcStations.values()].sort(byName);
  const ordered = stations
    .filter((s) => s.controllerId === null)
    .flatMap((c) => [c, ...stations.filter((s) => s.controllerId === c.id)]);

  const channelNode = (channelId: EntityId): PlcTreeNode[] => {
    const c = state.plcChannels.get(channelId);
    if (c === undefined) return [];
    const address = formatPlcAddress(c.signalType, c.address, state.settings.plc.addressStyle);
    return [
      {
        type: 'channel',
        channelId,
        label: [c.name, address, c.tagName].filter((t) => t !== '').join('  '),
        objectIds: [...new Set(state.getPlcChannelUsage(channelId).map((u) => u.objectId))],
      },
    ];
  };

  const moduleNodes = (stationId: EntityId | null): PlcTreeNode[] =>
    state
      .getPlcModuleIds(stationId)
      .map((id) => state.plcModules.get(id))
      .filter((m): m is PlcModule => m !== undefined)
      .map((m) => {
        const device = state.devices.get(m.deviceId);
        const label = device === undefined ? '' : format(device, { mode: 'full' });
        return { module: m, label };
      })
      .sort(
        (a, b) =>
          a.module.rack - b.module.rack ||
          a.module.slot - b.module.slot ||
          naturalCompareDesignation(a.label, b.label),
      )
      .map(({ module, label }) => ({
        type: 'module' as const,
        moduleId: module.id,
        deviceId: module.deviceId,
        label,
        children: state.getPlcChannelIds(module.id).flatMap(channelNode),
      }));

  const nodes: PlcTreeNode[] = ordered.map((s) => ({
    type: 'station',
    stationId: s.id,
    label: s.name,
    children: moduleNodes(s.id),
  }));
  const loose = moduleNodes(null).sort((a, b) =>
    a.type === 'module' && b.type === 'module' ? naturalCompareDesignation(a.label, b.label) : 0,
  );
  if (loose.length > 0) {
    nodes.push({ type: 'station', stationId: null, label: '', children: loose });
  }
  return nodes;
};
