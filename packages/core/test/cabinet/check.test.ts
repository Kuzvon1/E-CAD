import { describe, expect, it } from 'vitest';
import type {
  CabinetDuct,
  CabinetIssue,
  CabinetRail,
  CabinetSurface,
  DocumentSnapshot,
  DocumentState,
} from '../../src/index';
import {
  CabinetPerformanceBudget,
  checkCabinetPlacement,
  computeCabinetLayout,
} from '../../src/index';
import collisions from '../fixtures/m8/beispielschrank.collisions.expected.json';
import {
  byId,
  deviceId,
  ids,
  mm,
  onRail,
  onSurface,
  placementId,
  readable,
  remount,
  stateWith,
} from './fixture';
import { bestMedianMsSpaced } from '../helpers';

declare const console: { info(message: string): void };

interface ExpectedIssue {
  readonly code: string;
  readonly severity: string;
  readonly devices: readonly string[];
  readonly parts: readonly string[];
  readonly area?: object;
  readonly excess?: number;
  readonly required?: number;
  readonly actual?: number;
}

const newId = (n: number): string =>
  `00000000-0000-4000-8000-00000000f2${String(n).padStart(2, '0')}`;

const rail = (name: string): CabinetRail =>
  ({ ...stateWith().cabinetRails.get(ids.rails['TS1'] ?? ''), id: newId(1), name }) as CabinetRail;
const duct = (name: string): CabinetDuct =>
  ({ ...stateWith().cabinetDucts.get(ids.ducts['KK2'] ?? ''), id: newId(2), name }) as CabinetDuct;

const unplace = (s: DocumentSnapshot, code: string) =>
  s.cabinetPlacements.filter((p) => p.id !== placementId(code));

const article = (s: DocumentSnapshot, order: string, patch: object): Partial<DocumentSnapshot> => ({
  articles: s.articles.map((a) =>
    a.orderNumber === order ? { ...a, dimensions: { ...a.dimensions, ...patch } } : a,
  ),
});

/** The one change per case of docs/plans/M8.md. */
const changes: Readonly<Record<string, (s: DocumentSnapshot) => Partial<DocumentSnapshot>>> = {
  K1: (s) => ({ cabinetPlacements: remount(s, { K1: onRail('TS2', 110) }) }),
  K2: (s) => ({ cabinetPlacements: remount(s, { K2: onRail('TS2', 400) }) }),
  K3: (s) => article(s, 'BWN-ZB-1', { height: mm(150) }),
  K4: (s) => ({
    cabinetRails: byId([
      ...s.cabinetRails,
      { ...rail('TS4'), position: { x: mm(60), y: mm(310) } },
    ]),
  }),
  K5: (s) => article(s, 'BWN-HS-325', { width: null }),
  K6: (s) => ({ cabinetPlacements: remount(s, { P2: onSurface('door', 120, 100) }) }),
  K7: (s) => ({
    cabinetDucts: byId([
      ...s.cabinetDucts,
      { ...duct('KK6'), position: { x: mm(40), y: mm(380) }, length: mm(460) },
    ]),
  }),
  K8: (s) => ({
    cabinetPlacements: remount(s, { A3: onRail('TS1', 60), A2: onRail('TS1', 90) }),
  }),
  K9: (s) => ({ cabinetPlacements: unplace(s, 'K2') }),
  'K9-notMounted': (s) => ({ cabinetPlacements: remount(s, { K2: { type: 'notMounted' } }) }),
  K10: (s) => ({
    cabinetPlacements: byId([
      ...s.cabinetPlacements,
      { id: newId(3), deviceId: deviceId('M1'), mount: onRail('TS1', 200), clearance: null },
    ]),
  }),
  K12: () => ({}),
};

const sortKey = (i: { code: string; devices: readonly string[]; parts: readonly string[] }) =>
  `${i.code}|${i.devices.join()}|${i.parts.join()}`;

const sorted = <T extends Parameters<typeof sortKey>[0]>(list: readonly T[]): T[] =>
  [...list].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

const withNumbers = (state: DocumentState, issue: CabinetIssue) => ({
  ...readable(state, issue),
  ...(issue.area === null ? {} : { area: issue.area }),
  ...issue.params,
});

describe('collision cases of the sample cabinet', () => {
  for (const testCase of collisions.cases) {
    const change = changes[testCase.id];
    if (change === undefined) continue; // K11: fill limit, task T5
    it(`${testCase.id}: ${testCase.change}`, () => {
      const state = stateWith(change);
      const layout = computeCabinetLayout(state);
      const expected = testCase.issues as readonly ExpectedIssue[];
      const actual = layout.issues.map((issue) => withNumbers(state, issue));
      expect(actual).toHaveLength(expected.length);
      sorted(expected).forEach((want, i) => {
        const got = sorted(actual)[i];
        // K8 names the minimum set of devices
        expect(got).toMatchObject({ ...want, devices: [...want.devices].sort() });
        if (want.area === undefined && got?.code !== 'clearance') expect(got?.area).toBeUndefined();
      });
      const sizes: Readonly<Record<string, object>> = 'sizes' in testCase ? testCase.sizes : {};
      for (const [code, size] of Object.entries(sizes)) {
        expect(layout.itemByDevice.get(deviceId(code.slice(1)))?.size).toMatchObject(size);
      }
    });
  }

  it('covers every case but K11', () => {
    expect(Object.keys(changes)).toHaveLength(collisions.cases.length - 1);
  });
});

describe('limits of the checks', () => {
  const codes = (change: (s: DocumentSnapshot) => Partial<DocumentSnapshot>): string[] => {
    const state = stateWith(change);
    return computeCabinetLayout(state).issues.map((i) => `${i.code}:${i.severity}`);
  };

  it('tolerates an overlap of 0.1 mm but not 0.11 mm', () => {
    expect(codes((s) => ({ cabinetPlacements: remount(s, { A2: onRail('TS1', 59.9) }) }))).toEqual(
      [],
    );
    expect(codes((s) => ({ cabinetPlacements: remount(s, { A2: onRail('TS1', 59.89) }) }))).toEqual(
      ['overlap:error'],
    );
  });

  it('an overlap with a fallback size is only a warning', () => {
    expect(
      codes((s) => ({
        ...article(s, 'BWN-HS-325', { width: null }),
        cabinetPlacements: remount(s, { F1: onRail('TS2', 40) }),
      })),
    ).toEqual(['overlap:warning', 'sizeMissing:warning']);
  });

  it('applies the larger clearance of two neighbours, not the sum', () => {
    const clearances = (s: DocumentSnapshot, a1: number, a2: number) => ({
      cabinetPlacements: remount(s, { A2: onRail('TS1', 65) }).map((p) => {
        const right = p.id === placementId('A1') ? a1 : null;
        const left = p.id === placementId('A2') ? a2 : null;
        const value = right ?? left;
        if (value === null) return p;
        return {
          ...p,
          clearance: {
            top: 0,
            bottom: 0,
            right: right === null ? 0 : mm(value),
            left: left === null ? 0 : mm(value),
          },
        };
      }),
    });
    const gap = (a1: number, a2: number) =>
      computeCabinetLayout(stateWith((s) => clearances(s, a1, a2))).issues.filter(
        (i) => i.code === 'clearance',
      );
    // 5 mm gap between -A1 and -A2 (-A2 and -A3 then overlap)
    expect(gap(3, 3)).toEqual([]);
    expect(gap(5, 0)).toEqual([]);
    expect(gap(0, 8)[0]?.params).toEqual({ required: mm(8), actual: mm(5) });
    expect(gap(8, 6)[0]?.params).toEqual({ required: mm(8), actual: mm(5) });
  });

  it('turns the size and the clearances of a device on a vertical rail', () => {
    const vertical = (s: DocumentSnapshot, offset: number) => ({
      cabinetRails: s.cabinetRails.map((r) =>
        r.id === ids.rails['TS1']
          ? {
              ...r,
              orientation: 'vertical' as const,
              position: { x: mm(350), y: mm(50) },
              length: mm(200),
            }
          : r,
      ),
      cabinetDucts: [],
      // turned by 90°: the top clearance of the device points to the right
      cabinetPlacements: remount(s, {
        A1: onRail('TS1', 0),
        A2: onRail('TS1', offset),
        A3: onRail('TS1', 100),
        A4: onRail('TS1', 140),
      }),
    });
    expect(codes((s) => vertical(s, 60))).toEqual([]);
    const state = stateWith((s) => ({
      ...vertical(s, 60),
      cabinetDucts: byId([
        {
          ...duct('V'),
          orientation: 'vertical' as const,
          position: { x: mm(422.5), y: mm(50) },
          length: mm(90),
          faceWidth: mm(20),
        },
      ]),
    }));
    const issues = computeCabinetLayout(state).issues;
    // -A1 and -A2 reach to x = 417.5 and keep 10 mm towards the duct at 422.5
    expect(issues.map((i) => [i.code, i.params])).toEqual([
      ['clearance', { required: mm(10), actual: mm(5) }],
      ['clearance', { required: mm(10), actual: mm(5) }],
    ]);
  });

  it('reports a depth above the available depth, without a limit nothing', () => {
    const shallow = (depth: number | null) => (s: DocumentSnapshot) => ({
      cabinetSurfaces: s.cabinetSurfaces.map((f): CabinetSurface =>
        f.id === ids.surfaces.door
          ? { ...f, availableDepth: depth === null ? null : mm(depth) }
          : f,
      ),
    });
    expect(codes(shallow(50))).toEqual([]);
    expect(codes(shallow(49))).toEqual(['depthExceeded:warning', 'depthExceeded:warning']);
    expect(codes(shallow(null))).toEqual([]);
  });

  it('drops a pair only when both parts have 20 partners: the list stays linear', () => {
    const state = stateWith((s) => ({
      cabinetDucts: byId([
        ...s.cabinetDucts,
        ...Array.from({ length: 40 }, (_, i) => ({
          ...duct(`S${String(i)}`),
          id: newId(40 + i),
          position: { x: mm(40), y: mm(650) },
          length: mm(100),
        })),
      ]),
    }));
    const overlaps = computeCabinetLayout(state).issues.filter((i) => i.code === 'ductOverlap');
    const stacked = new Set(overlaps.flatMap((i) => i.parts.map((p) => p.id)));
    expect(stacked.size).toBeGreaterThanOrEqual(40);
    expect(overlaps.length).toBeLessThanOrEqual(20 * stacked.size);
    expect(overlaps.length).toBeLessThan((40 * 39) / 2);
  });
});

/**
 * Review M8 W1: 30 narrow devices (no article: fallback 45 mm wide, 80 mm high) seamlessly on one rail, with
 * long ducts across the whole row.
 */
function crowdedRow(ductTops: readonly number[]) {
  const count = 30;
  const id = (kind: number, i: number): string =>
    `00000000-0000-4000-8000-0000000${String(kind)}${String(i).padStart(4, '0')}`;
  const state = stateWith((s) => {
    const template = s.devices.find((d) => d.id === deviceId('F1'));
    if (template === undefined) throw new Error('fixture');
    return {
      cabinetSurfaces: s.cabinetSurfaces.map((f) =>
        f.id === ids.surfaces.plate ? { ...f, width: mm(2000) } : f,
      ),
      // One rail with its axis at y = 120: the devices reach from 80 to 160.
      cabinetRails: [
        { ...rail('R'), id: id(1, 0), position: { x: 0, y: mm(102.5) }, length: mm(1500) },
      ],
      cabinetDucts: byId(
        ductTops.map((y, i) => ({
          ...duct(`D${String(i)}`),
          id: id(2, i),
          position: { x: 0, y: mm(y) },
          length: mm(1500),
        })),
      ),
      devices: byId([
        ...s.devices,
        ...Array.from({ length: count }, (_, i) => ({
          ...template,
          id: id(3, i),
          productCode: `T${String(i + 1)}`,
        })),
      ]),
      cabinetPlacements: Array.from({ length: count }, (_, i) => ({
        id: id(5, i),
        deviceId: id(3, i),
        mount: { type: 'rail' as const, railId: id(1, 0), offset: mm(i * 45), axisOffset: 0 },
        clearance: null,
      })),
    };
  });
  return { state, devices: Array.from({ length: count }, (_, i) => id(3, i)), railId: id(1, 0) };
}

describe('partner limit (review M8 W1)', () => {
  const withFinding = (state: DocumentState, code: string): Set<string> =>
    new Set(
      computeCabinetLayout(state)
        .issues.filter((i) => i.code === code)
        .flatMap((i) => i.deviceIds),
    );

  it.each([
    // Ducts 5 mm above and below the devices (clearance 10 mm).
    ['clearance', [35, 165]],
    // One duct across all devices.
    ['overlap', [100]],
  ] as const)('every one of 30 parts keeps a finding (%s), also in the preview', (code, tops) => {
    const { state, devices, railId } = crowdedRow(tops);
    expect(devices.filter((d) => !withFinding(state, code).has(d))).toEqual([]);
    const last = devices[29] ?? '';
    const preview = checkCabinetPlacement(state, [last], {
      type: 'rail',
      railId,
      offset: mm(29 * 45),
    });
    expect(preview.issues.filter((i) => i.code === code)).toHaveLength(tops.length);
  });
});

/** 500 devices, 30 rails and 60 ducts on one surface. */
function largeCabinet(): DocumentState {
  return stateWith((s) => {
    const template = s.devices.find((d) => d.id === deviceId('F1'));
    const assignment = s.articleAssignments.find((a) => a.owner.id === deviceId('F1'));
    const plate = s.cabinetSurfaces.find((f) => f.id === ids.surfaces.plate);
    if (template === undefined || assignment === undefined || plate === undefined) {
      throw new Error('fixture');
    }
    const id = (kind: number, i: number): string =>
      `00000000-0000-4000-8000-${String(kind)}${String(i).padStart(11, '0')}`;
    const rails = Array.from({ length: 30 }, (_, r): CabinetRail => ({
      ...rail(`R${String(r)}`),
      id: id(1, r),
      position: { x: mm(60), y: mm(50 + r * 130) },
      length: mm(1000),
    }));
    return {
      cabinetSurfaces: s.cabinetSurfaces.map((f) =>
        f.id === plate.id ? { ...f, width: mm(2000), height: mm(4000) } : f,
      ),
      cabinetRails: rails,
      cabinetDucts: Array.from({ length: 60 }, (_, i): CabinetDuct => ({
        ...duct(`D${String(i)}`),
        id: id(2, i),
        position: { x: mm(40), y: mm(i < 30 ? i * 130 : 3900) },
        length: mm(1000),
      })),
      devices: byId([
        ...s.devices,
        ...Array.from({ length: 500 }, (_, i) => ({
          ...template,
          id: id(3, i),
          productCode: `F${String(1000 + i)}`,
        })),
      ]),
      articleAssignments: byId([
        ...s.articleAssignments,
        ...Array.from({ length: 500 }, (_, i) => ({
          ...assignment,
          id: id(4, i),
          owner: { kind: 'device' as const, id: id(3, i) },
        })),
      ]),
      cabinetPlacements: Array.from({ length: 500 }, (_, i) => ({
        id: id(5, i),
        deviceId: id(3, i),
        mount: {
          type: 'rail' as const,
          railId: id(1, i % 30),
          offset: mm(Math.floor(i / 30) * 54),
          axisOffset: 0,
        },
        clearance: null,
      })),
    };
  });
}

describe('performance', () => {
  it(`lays out 500 devices in less than ${String(CabinetPerformanceBudget.layoutMs)} ms`, async () => {
    const state = largeCabinet();
    const budget = CabinetPerformanceBudget.layoutMs;
    const median = await bestMedianMsSpaced(5, () => computeCabinetLayout(state), { budget });
    console.info(`computeCabinetLayout: ${median.toFixed(1)} ms (median)`);
    expect(median).toBeLessThan(CabinetPerformanceBudget.layoutMs);
  });
});
