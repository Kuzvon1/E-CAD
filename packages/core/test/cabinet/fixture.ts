import type {
  CabinetIssue,
  CabinetMount,
  CabinetPlacement,
  DocumentSnapshot,
  DocumentState,
  EntityId,
} from '../../src/index';
import { createDocumentState } from '../../src/index';
import { buildGoldenCabinet } from '../../src/test-support/index';
import { must } from '../helpers';

/** Golden „Schaltschrank S1“ with small changes per test. */
export const golden = buildGoldenCabinet();
export const ids = golden.ids;

export const mm = (value: number): number => Math.round(value * 100);

export const stateWith = (
  change: (snapshot: DocumentSnapshot) => Partial<DocumentSnapshot> = () => ({}),
): DocumentState => must(createDocumentState({ ...golden.snapshot, ...change(golden.snapshot) }));

export const byId = <T extends { readonly id: string }>(items: readonly T[]): T[] =>
  [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

export const deviceId = (code: string): EntityId => {
  const device = golden.snapshot.devices.find((d) => d.productCode === code);
  if (device === undefined) throw new Error(code);
  return device.id;
};

export const placementId = (code: string): EntityId => ids.placements[code] ?? '';

/** Placements with another mount for the given device codes. */
export const remount = (
  snapshot: DocumentSnapshot,
  mounts: Readonly<Record<string, CabinetMount>>,
): CabinetPlacement[] =>
  snapshot.cabinetPlacements.map((p) => {
    const code = Object.keys(mounts).find((c) => deviceId(c) === p.deviceId);
    const mount = code === undefined ? undefined : mounts[code];
    return mount === undefined ? p : { ...p, mount };
  });

export const onRail = (rail: string, offset: number, axisOffset = 0): CabinetMount => ({
  type: 'rail',
  railId: ids.rails[rail] ?? '',
  offset: mm(offset),
  axisOffset: mm(axisOffset),
});

export const onSurface = (surface: 'plate' | 'door', x: number, y: number): CabinetMount => ({
  type: 'surface',
  surfaceId: ids.surfaces[surface],
  position: { x: mm(x), y: mm(y) },
  rotation: 0,
});

/** Issue with names instead of IDs (devices `-K1`, rails and ducts by name). */
export function readable(state: DocumentState, issue: CabinetIssue) {
  return {
    code: issue.code,
    severity: issue.severity,
    devices: issue.deviceIds.map((id) => `-${state.devices.get(id)?.productCode ?? '?'}`).sort(),
    parts: issue.parts
      .flatMap((p) => {
        if (p.type === 'rail') return [state.cabinetRails.get(p.id)?.name ?? '?'];
        if (p.type === 'duct') return [state.cabinetDucts.get(p.id)?.name ?? '?'];
        return [];
      })
      .sort(),
  };
}
