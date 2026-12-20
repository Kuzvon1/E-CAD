import type { DocumentState } from '../contracts/commands';
import type { Device } from '../contracts/device';
import type { PagePathLayout, PathColumn } from '../contracts/crossReference';
import type { EntityId } from '../contracts/document';
import type {
  BuildDeviceTree,
  DeviceRepresentation,
  DeviceTreeNode,
  GetDeviceRepresentations,
} from '../contracts/inspector';
import { formatDesignation } from '../rules/designation';
import { naturalCompareDesignation } from '../rules/deviceDesignation';
import { computePagePaths, getPathAt } from '../rules/pagePaths';
import { structureChain } from '../titleblock/pageOrder';

/**
 * Pfadeinteilungen je Seite, zwischengespeichert je Zustand (Seiten und Vorlagen ändern sich selten).
 */
const pathCache = new WeakMap<DocumentState, Map<EntityId, PagePathLayout>>();

export function pathLayout(state: DocumentState, pageId: EntityId): PagePathLayout {
  let perState = pathCache.get(state);
  if (perState === undefined) {
    perState = new Map();
    pathCache.set(state, perState);
  }
  let layout = perState.get(pageId);
  if (layout === undefined) {
    layout = computePagePaths(state, pageId);
    perState.set(pageId, layout);
  }
  return layout;
}

/**
 * Darstellungen eines Betriebsmittels in Seitenreihenfolge (Reihenfolge von `getDeviceObjectIds`).
 * `pageLabel` = Seitenkennung mit Strompfad (`=A1+S1/5.3`, ADR 0025); ohne Pfadeinteilung nur die Seite.
 */
export const getDeviceRepresentations: GetDeviceRepresentations = (state, deviceId, options) => {
  const out: DeviceRepresentation[] = [];
  for (const id of state.getDeviceObjectIds(deviceId)) {
    const o = state.pageObjects.get(id);
    if (o?.kind !== 'symbol') continue;
    const def = state.projectSymbols.get(o.symbolId)?.definition;
    if (def === undefined) continue;
    out.push({
      objectId: o.id,
      pageId: o.pageId,
      pageLabel: withPath(
        options.formatPageLabel(o.pageId),
        getPathAt(pathLayout(state, o.pageId), o.position.x),
      ),
      role: o.role,
      functionKind: def.functionKind,
      symbolName: def.name[options.language],
    });
  }
  return out;
};

const withPath = (page: string, path: PathColumn | null): string =>
  path === null ? page : `${page}.${path.label}`;

interface Group {
  id: EntityId | null;
  label: string;
  devices: DeviceTreeNode[];
  children: Map<string, Group>;
}

function newGroup(id: EntityId | null, label: string): Group {
  return { id, label, devices: [], children: new Map() };
}

function chainLabel(state: DocumentState, nodeId: EntityId | null): string {
  const chain = structureChain(state, nodeId);
  return formatDesignation(
    chain.map((n) => ({ aspect: n.aspect, code: n.code })),
    state.settings.designationStyle,
  );
}

function sortGroups(groups: Iterable<Group>): Group[] {
  return [...groups].sort((a, b) => {
    if (a.id === null && b.id !== null) return 1;
    if (a.id !== null && b.id === null) return -1;
    return naturalCompareDesignation(a.label, b.label) || (a.id ?? '').localeCompare(b.id ?? '');
  });
}

function toNode(g: Group): DeviceTreeNode {
  const children: DeviceTreeNode[] = [...g.devices, ...sortGroups(g.children.values()).map(toNode)];
  return { type: 'structure', id: g.id, label: g.label, children };
}

/**
 * Navigator-Baum der Betriebsmittel. `structure`: Gruppen nach Funktion (=) und darunter Ort (+);
 * `flat`: alphabetische (natürliche) Liste. Betriebsmittel nach Kennzeichen natürlich sortiert.
 * Filter: Teilstring in Kennzeichen, Produktcode oder Funktionstext, ohne Beachtung der Schreibweise.
 */
export const buildDeviceTree: BuildDeviceTree = (state, options) => {
  const filter = options.filter.trim().toLowerCase();
  const items: { device: Device; label: string; node: DeviceTreeNode }[] = [];
  for (const d of state.devices.values()) {
    const label = options.formatDesignation(d, { mode: 'full' });
    if (
      filter !== '' &&
      !label.toLowerCase().includes(filter) &&
      !d.productCode.toLowerCase().includes(filter) &&
      !d.description.toLowerCase().includes(filter)
    ) {
      continue;
    }
    const representations = getDeviceRepresentations(state, d.id, options);
    items.push({
      device: d,
      label,
      node: {
        type: 'device',
        deviceId: d.id,
        label,
        description: d.description,
        placed: representations.length > 0,
        representations,
      },
    });
  }
  items.sort(
    (a, b) =>
      naturalCompareDesignation(
        options.grouping === 'flat' ? a.label : a.device.productCode,
        options.grouping === 'flat' ? b.label : b.device.productCode,
      ) || (a.device.id < b.device.id ? -1 : a.device.id > b.device.id ? 1 : 0),
  );
  if (options.grouping === 'flat') return items.map((i) => i.node);

  const unassigned = options.language === 'de' ? 'ohne Zuordnung' : 'unassigned';
  const roots = new Map<string, Group>();
  const root = (id: EntityId | null): Group => {
    const key = id ?? '';
    let g = roots.get(key);
    if (g === undefined) {
      g = newGroup(id, id === null ? unassigned : chainLabel(state, id));
      roots.set(key, g);
    }
    return g;
  };
  for (const { device, node } of items) {
    const top = root(device.functionNodeId);
    if (device.locationNodeId === null) {
      top.devices.push(node);
    } else {
      let sub = top.children.get(device.locationNodeId);
      if (sub === undefined) {
        sub = newGroup(device.locationNodeId, chainLabel(state, device.locationNodeId));
        top.children.set(device.locationNodeId, sub);
      }
      sub.devices.push(node);
    }
  }
  return sortGroups(roots.values()).map(toNode);
};
