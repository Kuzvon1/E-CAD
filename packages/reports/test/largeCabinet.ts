import type {
  Cabinet,
  CabinetDuct,
  CabinetPlacement,
  CabinetRail,
  CabinetSurface,
  DocumentSnapshot,
} from '@ecad/core';
import { buildGoldenArticleDocument, buildGoldenCabinet } from '@ecad/core/test-support';
import { replicate } from './replicate';

/**
 * Großes Projekt mit Schrank (M12 T5): Beispielprojekt 250-mal (500 Seiten), ein Schrank an +S1 mit 20
 * Schienen und 42 Kanälen; die ersten `placed` Betriebsmittel des Ortes sitzen auf den Schienen.
 */
const id = (n: number): string => `f0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export function largeCabinetProject(placed = 500, copies = 250): DocumentSnapshot {
  const base = replicate(buildGoldenArticleDocument(), copies);
  const { snapshot: model } = buildGoldenCabinet();
  const cabinet = model.cabinets[0];
  const surface = model.cabinetSurfaces[0];
  const rail = model.cabinetRails[0];
  const duct = model.cabinetDucts[0];
  const location = base.structureNodes.find((n) => n.aspect === 'location' && n.code === 'S1');
  if (!cabinet || !surface || !rail || !duct || !location) throw new Error('Beispielschrank');
  const rows = 20;
  const perRow = Math.ceil(placed / rows);
  const pitch = 20_000;
  const width = 8_000 + perRow * 10_000;
  const plate: CabinetSurface = {
    ...surface,
    id: id(2),
    cabinetId: id(1),
    width,
    height: rows * pitch + 8_000,
    wireTransition: { x: 0, y: 0 },
  };
  const box: Cabinet = { ...cabinet, id: id(1), locationNodeId: location.id };
  const rails: CabinetRail[] = Array.from({ length: rows }, (_, r) => ({
    ...rail,
    id: id(100 + r),
    surfaceId: plate.id,
    name: `TS${String(r + 1)}`,
    position: { x: 6_000, y: 10_000 + r * pitch },
    length: width - 12_000,
  }));
  const horizontal: CabinetDuct[] = Array.from({ length: rows + 1 }, (_, r) => ({
    ...duct,
    id: id(200 + r),
    surfaceId: plate.id,
    name: `KH${String(r + 1)}`,
    orientation: 'horizontal',
    position: { x: 4_000, y: r * pitch },
    length: width - 8_000,
  }));
  const vertical: CabinetDuct[] = [0, width - 4_000].map((x, i) => ({
    ...duct,
    id: id(300 + i),
    surfaceId: plate.id,
    name: `KV${String(i + 1)}`,
    orientation: 'vertical',
    position: { x, y: 0 },
    length: rows * pitch + 4_000,
  }));
  const strips = new Set(base.terminalStrips.map((s) => s.deviceId));
  const cables = new Set(base.cables.map((c) => c.deviceId));
  const members = base.devices.filter(
    (d) => d.locationNodeId === location.id && !cables.has(d.id) && !strips.has(d.id),
  );
  const placements: CabinetPlacement[] = members.slice(0, placed).map((device, i) => ({
    id: id(1_000 + i),
    deviceId: device.id,
    mount: {
      type: 'rail',
      railId: rails[Math.floor(i / perRow)]?.id ?? '',
      offset: (i % perRow) * 10_000,
      axisOffset: 0,
    },
    clearance: null,
  }));
  return {
    ...base,
    cabinets: [box],
    cabinetSurfaces: [plate],
    cabinetRails: rails,
    cabinetDucts: [...horizontal, ...vertical],
    cabinetPlacements: placements,
  };
}
