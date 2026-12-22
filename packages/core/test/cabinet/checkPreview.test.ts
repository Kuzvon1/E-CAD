import { describe, expect, it } from 'vitest';
import type {
  CabinetIssue,
  CabinetPlacement,
  CabinetPlacementTarget,
  DocumentState,
  EntityChange,
} from '../../src/index';
import {
  applyChangeSet,
  checkCabinetPlacement,
  computeCabinetLayout,
  planCabinetPlacements,
} from '../../src/index';
import { createRng } from '../../src/test-support/index';
import { must } from '../helpers';
import { deviceId, ids, mm, stateWith } from './fixture';

type MountTarget = Exclude<CabinetPlacementTarget, { type: 'notMounted' }>;

/** Applies the planned placements as the command will, with real IDs for new ones. */
function apply(state: DocumentState, planned: readonly CabinetPlacement[]): DocumentState {
  const changes = planned.map((after): EntityChange => {
    const before = state.cabinetPlacements.get(after.id) ?? null;
    return { kind: 'cabinetPlacement', id: after.id, before, after };
  });
  return must(applyChangeSet(state, { changes }));
}

/** Issues without IDs of new placements, in a stable order. */
function normalize(issues: readonly CabinetIssue[], realIds: ReadonlyMap<string, string>) {
  return issues
    .map((issue) => ({
      ...issue,
      parts: issue.parts
        .map((p) => ({ type: p.type, id: realIds.get(p.id) ?? p.id }))
        .sort((a, b) => `${a.type}${a.id}`.localeCompare(`${b.type}${b.id}`)),
    }))
    .map((issue) => JSON.stringify(issue))
    .sort();
}

describe('checkCabinetPlacement', () => {
  it('matches computeCabinetLayout after placing (random cases)', () => {
    const rng = createRng(8_003);
    const codes = ['A1', 'A3', 'Q1', 'K1', 'K2', 'X1', 'X3', 'P1', 'P2', 'M1', 'B1'];
    const pick = <T>(list: readonly T[]): T => list[rng.int(0, list.length - 1)] as T;
    let state = stateWith();
    let withIssues = 0;
    for (let step = 0; step < 150; step++) {
      const devices = [...new Set([pick(codes), pick(codes)].slice(0, rng.int(1, 2)))].map(
        deviceId,
      );
      const target: MountTarget =
        rng.int(0, 2) === 0
          ? {
              type: 'surface',
              surfaceId: pick([ids.surfaces.plate, ids.surfaces.door]),
              position: { x: mm(rng.int(-20, 520)), y: mm(rng.int(-20, 720)) },
              rotation: pick([0, 90_000, 180_000, 270_000] as const),
            }
          : {
              type: 'rail',
              railId: ids.rails[pick(['TS1', 'TS2', 'TS3'])] ?? '',
              ...(rng.int(0, 3) === 0 ? {} : { offset: mm(rng.int(-30, 420)) }),
              axisOffset: mm(rng.int(-20, 20)),
            };
      const newId = (id: string): string => `00000000-0000-4000-9000-${id.slice(-12)}`;
      const planned = planCabinetPlacements(state, devices, target, newId);
      const next = apply(state, planned);
      const preview = checkCabinetPlacement(state, devices, target);
      const after = computeCabinetLayout(next);

      const realIds = new Map(devices.map((d) => [`preview:${d}`, newId(d)]));
      const moved = new Set(devices);
      expect(
        preview.items.map((i) => ({
          ...i,
          placementId: realIds.get(i.placementId) ?? i.placementId,
        })),
      ).toEqual(after.items.filter((i) => moved.has(i.deviceId)));
      const expected = after.issues.filter((i) => i.deviceIds.some((d) => moved.has(d)));
      expect(normalize(preview.issues, realIds)).toEqual(normalize(expected, new Map()));
      if (expected.length > 0) withIssues++;
      state = next;
    }
    expect(withIssues).toBeGreaterThan(20);
  });

  it('leaves the document unchanged and ignores cables and unknown targets', () => {
    const state = stateWith();
    const cable = [...state.cables.values()][0]?.deviceId ?? '';
    const rail = { type: 'rail', railId: ids.rails['TS1'] ?? '' } as const;
    expect(checkCabinetPlacement(state, [cable], rail)).toEqual({ items: [], issues: [] });
    expect(checkCabinetPlacement(state, [deviceId('A1')], { type: 'rail', railId: 'x' })).toEqual({
      items: [],
      issues: [],
    });
    expect(computeCabinetLayout(state).issues).toEqual([]);
  });
});
