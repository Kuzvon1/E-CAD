/**
 * Hand-built `CabinetLayoutModel` after the contract, from the numbers of docs/plans/M8.md („Beispielschrank“).
 * Independent of the layout calculation; used by the wiring tests.
 */
import {
  computeCabinetWiring,
  computeConnections,
  computeConnectivity,
  createDocumentState,
} from '../../src';
import type { CabinetItem, CabinetLayoutModel } from '../../src/contracts/cabinetLayout';
import type { DocumentState } from '../../src/contracts/commands';
import type { DocumentSnapshot, EntityId } from '../../src/contracts/document';

/** Width × height in 1/100 mm per product code. */
const DeviceSizes: Readonly<Record<string, readonly [number, number]>> = {
  A1: [6000, 10000],
  A2: [3000, 10000],
  A3: [3000, 10000],
  A4: [3000, 10000],
  Q1: [5400, 8000],
  F1: [5400, 9000],
  K1: [4500, 7800],
  K2: [4500, 7800],
  F2: [4500, 8500],
  P1: [3000, 3000],
  P2: [3000, 3000],
};

/** Width per terminal type, per accessory kind. */
const TypeWidths: Readonly<Record<string, number>> = {
  'Durchgangsklemme 4 mm²': 620,
  'N-Trennklemme 4 mm²': 620,
  'Schutzleiterklemme 4 mm²': 620,
  'Durchgangsklemme 2,5 mm²': 520,
  'Schutzleiterklemme 2,5 mm²': 520,
  'Doppelstockklemme 2,5 mm²': 520,
};
const AccessoryWidths: Readonly<Record<string, number>> = { endBracket: 800 };

export function must<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

function stripEntries(
  state: DocumentState,
  deviceId: EntityId,
): CabinetItem['size']['entries'] | null {
  const strip = [...state.terminalStrips.values()].find((s) => s.deviceId === deviceId);
  if (strip === undefined) return null;
  let start = 0;
  return state.getStripEntryIds(strip.id).map((entryId) => {
    const entry = state.stripEntries.get(entryId);
    let width = 150;
    if (entry?.kind === 'terminal') {
      const type = state.terminalTypes.get(entry.terminalTypeId ?? '');
      width = TypeWidths[type?.name ?? ''] ?? 600;
    } else if (entry?.kind === 'accessory') {
      width = AccessoryWidths[entry.accessory] ?? 150;
    }
    const result = { entryId, start, width, widthMissing: false };
    start += width;
    return result;
  });
}

export function handBuiltLayout(state: DocumentState): CabinetLayoutModel {
  const items: CabinetItem[] = [];
  for (const placement of state.cabinetPlacements.values()) {
    const { mount } = placement;
    if (mount.type === 'notMounted') continue;
    const entries = stripEntries(state, placement.deviceId);
    const code = state.devices.get(placement.deviceId)?.productCode ?? '';
    const [width, height] =
      entries === null
        ? (DeviceSizes[code] ?? [4500, 8000])
        : [entries.reduce((sum, e) => sum + e.width, 0), code === 'X3' ? 6800 : 5000];
    let x: number;
    let y: number;
    let surfaceId: EntityId;
    if (mount.type === 'rail') {
      const rail = state.cabinetRails.get(mount.railId);
      if (rail === undefined) throw new Error('rail');
      surfaceId = rail.surfaceId;
      x = rail.position.x + mount.offset;
      y = rail.position.y + rail.profileWidth / 2 - height / 2 + mount.axisOffset;
    } else {
      surfaceId = mount.surfaceId;
      ({ x, y } = mount.position);
    }
    items.push({
      placementId: placement.id,
      deviceId: placement.deviceId,
      surfaceId,
      railId: mount.type === 'rail' ? mount.railId : null,
      box: { minX: x, minY: y, maxX: x + width, maxY: y + height },
      rotation: mount.type === 'surface' ? mount.rotation : 0,
      size: { width, height, depth: null, missing: [], entries: entries ?? [] },
    });
  }
  return {
    revision: 0,
    items,
    itemByDevice: new Map(items.map((i) => [i.deviceId, i])),
    unplaced: new Map(),
    rails: new Map(),
    issues: [],
  };
}

export function wiringOf(
  snapshot: DocumentSnapshot,
  adjust: (layout: CabinetLayoutModel) => CabinetLayoutModel = (layout) => layout,
) {
  const state = must(createDocumentState(snapshot));
  const connections = computeConnections(state, computeConnectivity(state));
  const layout = adjust(handBuiltLayout(state));
  return { state, connections, layout, wiring: computeCabinetWiring(state, connections, layout) };
}
