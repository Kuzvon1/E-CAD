import { describe, expect, it } from 'vitest';
import { CabinetPerformanceBudget, computeCabinetWiring, connectionEndpointKey } from '../../src';
import type { CabinetWire, CabinetWiringModel } from '../../src/contracts/cabinetLayout';
import type { DocumentState } from '../../src/contracts/commands';
import type { ConnectionEndpoint, DerivedConnection } from '../../src/contracts/connections';
import type { DocumentSnapshot } from '../../src/contracts/document';
import { buildGoldenCabinet } from '../../src/test-support/goldenCabinet';
import { bestMedianMs } from '../helpers';
import ductList from '../fixtures/m8/beispielschrank.duct-list.expected.json';
import wiringList from '../fixtures/m8/beispielschrank.wiring-list.expected.json';
import { handBuiltLayout, wiringOf } from './wiringHelpers';

const golden = buildGoldenCabinet();
const cabinetId = golden.ids.cabinet;

/** Connection text relative to `=A1+S1`, as in the expected list. */
function text(state: DocumentState, endpoint: ConnectionEndpoint): string {
  return connectionEndpointKey(state, endpoint)
    .replace(/^~/, '')
    .replace('=A1', '')
    .replace(/^\+S1/, '');
}

function german(value: number): string {
  return String(value).replace('.', ',');
}

function ductName(state: DocumentState, id: string): string {
  return state.cabinetDucts.get(id)?.name ?? '?';
}

/** The row of the expected CSV (columns „Schrank“ … „Bemerkung“). */
function row(state: DocumentState, wire: CabinetWire, index: number): string[] {
  const remarks: string[] = [];
  if (wire.kind === 'potentialLink') {
    const name = state.potentials.get(wire.potentialId ?? '')?.name ?? '';
    remarks.push(`Potenzial ${name}, Reihenfolge vorgeschlagen`);
  }
  if (wire.kind === 'external') remarks.push('Ziel nicht im Schrank');
  if (wire.kind === 'potential') remarks.push('nach Potenzial');
  if (wire.crossesSurface) remarks.push('über Tür');
  return [
    'Schaltschrank S1',
    String(index + 1),
    text(state, wire.from),
    text(state, wire.to),
    wire.number,
    wire.crossSection === null ? '' : german(wire.crossSection / 1000),
    wire.color ?? '',
    wire.estimatedLength === null ? '' : String(wire.estimatedLength / 100),
    wire.ductIds.map((id) => ductName(state, id)).join(', '),
    remarks.join('; '),
  ];
}

function wiresOf(model: CabinetWiringModel): readonly CabinetWire[] {
  return model.cabinets.get(cabinetId)?.wires ?? [];
}

describe('example cabinet: wiring list', () => {
  const { state, wiring } = wiringOf(golden.snapshot);
  const wires = wiresOf(wiring);

  it('matches the hand-written 39 rows', () => {
    expect(wires.map((w, i) => row(state, w, i))).toEqual(wiringList.rows);
  });

  it('counts 25 drawn, 7 chain, 5 supply, 2 external wires and 20 580 mm', () => {
    const count = (kind: CabinetWire['kind']) => wires.filter((w) => w.kind === kind).length;
    expect(
      ['wire', 'potentialLink', 'potential', 'external'].map((k) => count(k as never)),
    ).toEqual([25, 7, 5, 2]);
    const lengths = wires.flatMap((w) => (w.estimatedLength === null ? [] : [w.estimatedLength]));
    expect(lengths).toHaveLength(32);
    expect(lengths.reduce((a, b) => a + b, 0)).toBe(2_058_000);
    expect(wires.every((w) => w.lengthStatus !== 'notPlaced')).toBe(true);
  });

  it('matches the expected duct fill', () => {
    const fills = wiring.cabinets.get(cabinetId)?.ducts ?? [];
    expect(fills.map((f) => ductName(state, f.ductId))).toEqual(ductList.rows.map((r) => r[2]));
    expect(fills.map((f) => String(f.wireCount))).toEqual(ductList.rows.map((r) => r[6]));
    expect(fills.map((f) => (f.fillPermille / 10).toFixed(1).replace('.', ','))).toEqual(
      ductList.rows.map((r) => r[7]),
    );
    expect(fills.map((f) => f.maxArea)).toEqual([196_348, 49_087, 487_494, 649_992, 0]);
    expect(fills.filter((f) => f.exceeded)).toEqual([]);
  });

  it('K11: a limit of 2 % is exceeded in KK3 and KK4 only', () => {
    const { settings } = golden.snapshot;
    const limited = wiringOf({
      ...golden.snapshot,
      settings: { ...settings, cabinet: { ...settings.cabinet, ductMaxFillPercent: 2 } },
    });
    const exceeded = (limited.wiring.cabinets.get(cabinetId)?.ducts ?? []).filter(
      (f) => f.exceeded,
    );
    expect(exceeded.map((f) => ductName(limited.state, f.ductId))).toEqual(['KK3', 'KK4']);
  });
});

// ---------------------------------------------------------------------------
// Variants
// ---------------------------------------------------------------------------

/** All generated IDs renamed so that their order is reversed (built-in IDs `00000000-…` stay). */
function renamed(snapshot: DocumentSnapshot): DocumentSnapshot {
  const uuid = /(?!00000000)[0-9a-f]{8}-0000-4000-8000-[0-9a-f]{12}/g;
  const json = JSON.stringify(snapshot);
  const ids = [...new Set(json.match(uuid) ?? [])].sort();
  expect(ids.length).toBeGreaterThan(100);
  const map = new Map(
    ids.map((id, i) => [id, `ffffffff-0000-4000-8000-${String(100_000 - i).padStart(12, '0')}`]),
  );
  // Bridges store their entries sorted by ID.
  const out = JSON.parse(
    json.replace(uuid, (id) => map.get(id) ?? id),
    (key, value: unknown) => (key === 'entryIds' ? [...(value as string[])].sort() : value),
  ) as DocumentSnapshot;
  const sorted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(out)) {
    sorted[key] =
      Array.isArray(value) && value.every((v) => typeof (v as { id?: unknown }).id === 'string')
        ? [...(value as { id: string }[])].sort((a, b) => (a.id < b.id ? -1 : 1))
        : value;
  }
  return sorted as unknown as DocumentSnapshot;
}

/** All wires drawn the other way round. */
function reversed(snapshot: DocumentSnapshot): DocumentSnapshot {
  return {
    ...snapshot,
    pageObjects: snapshot.pageObjects.map((o) =>
      o.kind === 'wire' ? { ...o, from: o.to, to: o.from, vertices: [...o.vertices].reverse() } : o,
    ),
  };
}

const rowsOf = (snapshot: DocumentSnapshot): string[][] => {
  const { state, wiring } = wiringOf(snapshot);
  const id = [...state.cabinets.keys()][0] ?? '';
  return (wiring.cabinets.get(id)?.wires ?? []).map((w, i) => row(state, w, i));
};

describe('independence', () => {
  it('does not depend on the IDs', () => {
    expect(rowsOf(renamed(golden.snapshot))).toEqual(wiringList.rows);
  });

  it('does not depend on the drawing direction of the wires', () => {
    expect(rowsOf(reversed(golden.snapshot))).toEqual(wiringList.rows);
  });
});

describe('special cases', () => {
  const find = (state: DocumentState, wires: readonly CabinetWire[], from: string, to: string) =>
    wires.find((w) => text(state, w.from) === from && text(state, w.to) === to);

  it('reports a device that is not placed without length and fill', () => {
    const k2 = golden.ids.devices['K2'] ?? '';
    const { state, wiring } = wiringOf(golden.snapshot, (layout) => {
      const items = layout.items.filter((i) => i.deviceId !== k2);
      return {
        ...layout,
        items,
        itemByDevice: new Map(items.map((i) => [i.deviceId, i])),
        unplaced: new Map([[cabinetId, [k2]]]),
      };
    });
    const wires = wiresOf(wiring);
    expect(wires).toHaveLength(39);
    const coil = find(state, wires, '-K1:24', '-K2:A1');
    expect(coil).toMatchObject({
      lengthStatus: 'notPlaced',
      estimatedLength: null,
      ductIds: [],
    });
    const kk3 = wiring.cabinets
      .get(cabinetId)
      ?.ducts.find((f) => ductName(state, f.ductId) === 'KK3');
    expect(kk3?.wireCount).toBeLessThan(17);
    // Not placed pins come after the placed ones, so the 0V chain reaches -K2 last.
    expect(find(state, wires, '-P2:X2', '-K2:A2')?.kind).toBe('potentialLink');
  });

  it('ignores a device marked as not mounted: its wires lead out of the cabinet', () => {
    const k2 = golden.ids.devices['K2'] ?? '';
    const { state, wiring } = wiringOf(golden.snapshot, (layout) => {
      const items = layout.items.filter((i) => i.deviceId !== k2);
      return { ...layout, items, itemByDevice: new Map(items.map((i) => [i.deviceId, i])) };
    });
    expect(find(state, wiresOf(wiring), '-K1:24', '-K2:A1')?.kind).toBe('external');
  });

  it('keeps an open end as a row without length', () => {
    const { state, connections, layout } = wiringOf(golden.snapshot);
    const target = connections.connections.find(
      (c) => c.to.type === 'pin' && text(state, c.to) === '-K1:23',
    );
    const objectId = target?.wireIds[0] ?? '';
    const open: DerivedConnection[] = connections.connections.map((c) =>
      c === target ? { ...c, to: { type: 'open', objectId } } : c,
    );
    const wiring = computeCabinetWiring(state, { ...connections, connections: open }, layout);
    const wire = wiresOf(wiring).find((w) => w.to.type === 'open');
    expect(wire).toMatchObject({
      kind: 'external',
      lengthStatus: 'notApplicable',
      estimatedLength: null,
    });
    expect(wire && text(state, wire.from)).toBe('-A3:2');
  });

  it('counts a wire without cross section as unknown diameter', () => {
    const { state, connections, layout } = wiringOf(golden.snapshot);
    const without = connections.connections.map((c) =>
      text(state, c.to) === '-Q1:2' ? { ...c, crossSection: null } : c,
    );
    const wiring = computeCabinetWiring(state, { ...connections, connections: without }, layout);
    const wire = find(state, wiresOf(wiring), '-Q1:2', '-F1:1');
    expect(wire).toMatchObject({ crossSection: null, lengthStatus: 'estimated' });
    const kk3 = wiring.cabinets
      .get(cabinetId)
      ?.ducts.find((f) => ductName(state, f.ductId) === 'KK3');
    expect(kk3).toMatchObject({ wireCount: 17, unknownDiameterCount: 1 });
  });

  it('leaves cable cores out, but they still connect pins into one group', () => {
    const { state, connections, layout } = wiringOf(golden.snapshot);
    const cabled = connections.connections.map((c) =>
      text(state, c.to) === '-Q1:2' ? { ...c, cableCoreId: 'core' } : c,
    );
    const wiring = computeCabinetWiring(state, { ...connections, connections: cabled }, layout);
    expect(wiresOf(wiring)).toHaveLength(38);
    expect(find(state, wiresOf(wiring), '-Q1:2', '-F1:1')).toBeUndefined();
  });

  it('adds cabinets without any wiring with empty lists', () => {
    const { state, connections } = wiringOf(golden.snapshot);
    const empty = computeCabinetWiring(state, connections, {
      ...handBuiltLayout(state),
      items: [],
      itemByDevice: new Map(),
    });
    const cabinet = empty.cabinets.get(cabinetId);
    expect(cabinet?.wires).toEqual([]);
    expect(cabinet?.ducts.map((d) => d.wireCount)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe('potentials', () => {
  const links = (wires: readonly CabinetWire[]) =>
    wires.filter((w) => w.kind === 'potentialLink').length;

  it('asDrawn: every pin at a potential stays a row without length', () => {
    const { settings } = golden.snapshot;
    const wires = wiresOf(
      wiringOf({
        ...golden.snapshot,
        settings: { ...settings, cabinet: { ...settings.cabinet, potentialWiring: 'asDrawn' } },
      }).wiring,
    );
    const potential = wires.filter((w) => w.kind === 'potential');
    expect(links(wires)).toBe(0);
    expect(potential).toHaveLength(14);
    expect(potential.every((w) => w.estimatedLength === null && w.ductIds.length === 0)).toBe(true);
    expect(wires).toHaveLength(41);
  });

  it('two connectors at the same terminal do not add a wire', () => {
    const { state, connections, layout } = wiringOf(golden.snapshot);
    const supply = connections.connections.find(
      (c) => c.to.type === 'potential' && text(state, c.from) === '-X3:1',
    );
    if (!supply) throw new Error('supply');
    const doubled = [...connections.connections, { ...supply, index: 1_000 }];
    const wiring = computeCabinetWiring(state, { ...connections, connections: doubled }, layout);
    expect(wiresOf(wiring)).toHaveLength(39);
  });

  it('bridged pins count as one group', () => {
    const { state, connections, layout } = wiringOf(golden.snapshot);
    const pinOf = (name: string) => {
      const end = connections.connections
        .flatMap((c) => [c.from, c.to])
        .find((e) => text(state, e) === name);
      if (!end) throw new Error(name);
      return end;
    };
    const template = connections.connections[0];
    if (!template) throw new Error('connection');
    const bridge: DerivedConnection = {
      ...template,
      index: 1_000,
      kind: 'bridge',
      from: pinOf('-A4:1-'),
      to: pinOf('-K1:A2'),
      cableCoreId: null,
    };
    const wiring = computeCabinetWiring(
      state,
      { ...connections, connections: [...connections.connections, bridge] },
      layout,
    );
    const wires = wiresOf(wiring);
    // 0V: 5 instead of 6 chain wires, plus the one of 24V. The bridge itself is not a row.
    expect(links(wires)).toBe(6);
    expect(wires).toHaveLength(38);
  });

  it('two cabinets: each gets its own chain, wires between them are external in both', () => {
    const second = '99999999-0000-4000-8000-000000000001';
    const base = golden.snapshot.cabinets[0];
    if (!base) throw new Error('cabinet');
    const { state, wiring } = wiringOf({
      ...golden.snapshot,
      cabinets: [
        ...golden.snapshot.cabinets,
        { ...base, id: second, name: 'Pult', locationNodeId: null },
      ],
      cabinetSurfaces: golden.snapshot.cabinetSurfaces.map((surface) =>
        surface.id === golden.ids.surfaces.door ? { ...surface, cabinetId: second } : surface,
      ),
    });
    const first = wiresOf(wiring);
    const other = wiring.cabinets.get(second)?.wires ?? [];
    expect(other.map((w) => [w.kind, text(state, w.from), text(state, w.to)])).toEqual([
      ['external', '-P1:X1', '-X3:6'],
      ['potentialLink', '-P1:X2', '-P2:X2'],
      ['external', '-P2:X1', '-A3:1'],
    ]);
    expect(first.filter((w) => w.kind === 'external')).toHaveLength(4);
    expect(first.some((w) => w.crossesSurface)).toBe(false);
    // 0V in the first cabinet: 5 pins, plus 24V.
    expect(links(first)).toBe(5);
  });
});

/**
 * Review M8 W5–W7: seven drawn connections to one potential. The golden 0V pins, in mounting order: -A1:M,
 * -A4:1-, -K1:A2, -K2:A2, -X3:5.2, -P1:X2, -P2:X2.
 */
function zeroVolt(
  change: (connection: DerivedConnection, pin: string) => Partial<DerivedConnection> = () => ({}),
  adjust: (snapshot: DocumentSnapshot) => DocumentSnapshot = (s) => s,
) {
  const { state, connections, layout } = wiringOf(adjust(golden.snapshot));
  const potential = [...state.potentials.values()].find((p) => p.name === '0V')?.id;
  const atZeroVolt = (c: DerivedConnection) =>
    c.to.type === 'potential' && c.to.potentialId === potential;
  const changed = connections.connections.map((c) =>
    atZeroVolt(c) ? { ...c, ...change(c, text(state, c.from)) } : c,
  );
  const wiring = computeCabinetWiring(state, { ...connections, connections: changed }, layout);
  const rows = wiresOf(wiring).filter((w) => w.potentialId === potential);
  return {
    state,
    rows,
    brief: rows.map((w) => [w.kind, text(state, w.from), text(state, w.to)]),
    indices: new Set(rows.flatMap((w) => w.connectionIndices)),
    drawn: changed.filter(atZeroVolt).map((c) => c.index),
  };
}

const Pins = ['-A1:M', '-A4:1-', '-K1:A2', '-K2:A2', '-X3:5.2', '-P1:X2', '-P2:X2'];
const numbered = (_: DerivedConnection, pin: string) => ({
  number: `N${String(Pins.indexOf(pin) + 1)}`,
});

describe('review M8: potential chains', () => {
  it.each(['PE', 'PEN'] as const)('W5: %s is never chained', (type) => {
    const { brief } = zeroVolt(undefined, (s) => ({
      ...s,
      potentials: s.potentials.map((p) => (p.name === '0V' ? { ...p, type } : p)),
    }));
    expect(brief).toEqual(Pins.map((pin) => ['potential', pin, '0V']));
  });

  it('W6: only equal cross sections are chained, every sub chain is fed', () => {
    const { brief, rows } = zeroVolt((_, pin) => ({
      crossSection: ['-K1:A2', '-X3:5.2'].includes(pin) ? 6_000 : 750,
    }));
    expect(brief).toEqual([
      ['potentialLink', '-A1:M', '-A4:1-'],
      ['potential', '-A1:M', '0V'],
      ['potentialLink', '-A4:1-', '-K2:A2'],
      ['potentialLink', '-K1:A2', '-X3:5.2'],
      ['potential', '-K1:A2', '0V'],
      ['potentialLink', '-K2:A2', '-P1:X2'],
      ['potentialLink', '-P1:X2', '-P2:X2'],
    ]);
    const sizes = rows.map((w) => w.crossSection);
    expect(sizes).toEqual([750, 750, 750, 6_000, 6_000, 750, 750]);
  });

  it('W6: an unknown cross section is not chained with known ones', () => {
    const { brief } = zeroVolt((_, pin) => ({ crossSection: pin === '-K1:A2' ? null : 750 }));
    expect(brief.filter((r) => r.includes('-K1:A2'))).toEqual([['potential', '-K1:A2', '0V']]);
    expect(brief).toContainEqual(['potential', '-A1:M', '0V']);
  });

  it('W7: no drawn number gets lost in a chain', () => {
    const { rows, indices, drawn } = zeroVolt(numbered);
    const numbers = rows.flatMap((w) => [w.number, ...w.otherNumbers]);
    expect(numbers.sort()).toEqual(['N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'N7']);
    expect(rows[0]).toMatchObject({ number: 'N2', otherNumbers: ['N1'] });
    expect(drawn.filter((i) => !indices.has(i))).toEqual([]);
  });

  it('W7: the same number everywhere changes nothing', () => {
    const { rows } = zeroVolt(() => ({ number: '100' }));
    expect(rows.flatMap((w) => w.otherNumbers)).toEqual([]);
  });

  it('W7: two numbered wires from one pin both stay, chained and as drawn', () => {
    const run = (potentialWiring: 'chain' | 'asDrawn') => {
      const { state, connections, layout } = wiringOf({
        ...golden.snapshot,
        settings: {
          ...golden.snapshot.settings,
          cabinet: { ...golden.snapshot.settings.cabinet, potentialWiring },
        },
      });
      const supply = connections.connections.find(
        (c) => c.to.type === 'potential' && text(state, c.from) === '-X3:1',
      );
      if (!supply) throw new Error('supply');
      const two = [
        ...connections.connections.map((c) => (c === supply ? { ...c, number: '101' } : c)),
        { ...supply, index: 1_000, number: '102' },
      ];
      const wiring = computeCabinetWiring(state, { ...connections, connections: two }, layout);
      return wiresOf(wiring)
        .filter(
          (w) => w.connectionIndices.includes(supply.index) || w.connectionIndices.includes(1_000),
        )
        .map((w) => [w.kind, w.number, ...w.otherNumbers]);
    };
    expect(run('chain')).toEqual([['potentialLink', '101', '102']]);
    expect(run('asDrawn')).toEqual([
      ['potential', '101'],
      ['potential', '102'],
    ]);
  });
});

describe('performance', () => {
  it.each([
    ['ends spread over the whole cabinet', 500],
    ['ends at most 60 devices apart', 60],
  ])(
    `500 devices, 60 ducts, 5 000 connections, %s, within ${String(CabinetPerformanceBudget.wiringMs)} ms`,
    (_, reach) => {
      const base = wiringOf(golden.snapshot);
      const { state, layout, connections } = base;
      const plate = golden.ids.surfaces.plate;
      const pins = connections.connections.flatMap((c) =>
        c.kind === 'wire' && c.from.type === 'pin' ? [c.from.pin] : [],
      );
      const big = bigCase(state, plate, pins[0]?.objectId ?? '', reach);
      const run = () =>
        computeCabinetWiring(big.state, big.connections, { ...layout, ...big.layout });
      const model = run();
      const wires = wiresOf(model);
      expect(wires).toHaveLength(5_000);
      expect(wires.filter((w) => w.ductIds.length > 0).length).toBeGreaterThan(4_500);
      const ms = bestMedianMs(5, run, { budget: CabinetPerformanceBudget.wiringMs });
      expect(ms).toBeLessThanOrEqual(CabinetPerformanceBudget.wiringMs);
    },
  );
});

/**
 * One cabinet with 500 devices (10 rows × 50), 60 ducts (11 horizontal, 49 short vertical ones) and 5 000
 * connections between random pins, at most `reach` devices apart. The state is the golden one with replaced
 * maps.
 */
function bigCase(state: DocumentState, plate: string, symbolId: string, reach: number) {
  const symbol = state.pageObjects.get(symbolId);
  if (symbol?.kind !== 'symbol') throw new Error('symbol');
  const pageObjects = new Map(state.pageObjects);
  const items = Array.from({ length: 500 }, (_, i) => {
    const x = 5_000 + (i % 50) * 2_000;
    const y = 6_000 + Math.floor(i / 50) * 20_000;
    pageObjects.set(`obj${String(i)}`, {
      ...symbol,
      id: `obj${String(i)}`,
      deviceId: `dev${String(i)}`,
      stripAssignments: {},
      connectionNames: {},
    });
    return {
      placementId: `p${String(i)}`,
      deviceId: `dev${String(i)}`,
      surfaceId: plate,
      railId: null,
      box: { minX: x, minY: y, maxX: x + 1_800, maxY: y + 8_000 },
      rotation: 0 as const,
      size: { width: 1_800, height: 8_000, depth: null, missing: [], entries: [] },
    };
  });
  const template = state.cabinetDucts.values().next().value;
  if (template === undefined) throw new Error('duct');
  const ducts = Array.from({ length: 60 }, (_, i) => ({
    ...template,
    id: `duct${String(i)}`,
    surfaceId: plate,
    orientation: i < 11 ? ('horizontal' as const) : ('vertical' as const),
    position:
      i < 11
        ? { x: 0, y: i * 20_000 }
        : { x: 0 + Math.floor((i - 11) / 10) * 25_000, y: ((i - 11) % 10) * 20_000 },
    length: i < 11 ? 110_000 : 20_000,
    faceWidth: 4_000,
  }));
  let seed = 7;
  const random = (n: number): number => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % n;
  };
  const pin = (device: number, connectionId: string): ConnectionEndpoint => ({
    type: 'pin',
    pin: { objectId: `obj${String(device)}`, connectionId },
  });
  const connections: DerivedConnection[] = Array.from({ length: 5_000 }, (_, index) => {
    const a = random(500);
    const b =
      reach >= 500 ? random(500) : Math.min(499, Math.max(0, a - reach + random(2 * reach + 1)));
    return {
      index,
      kind: 'wire',
      from: pin(a, `c${String(random(4))}`),
      to: pin(b, `c${String(random(4))}`),
      wireIds: [],
      bridgeId: null,
      number: '',
      color: null,
      crossSection: 750,
      cableCoreId: null,
      netIndex: -1,
      pageIds: [],
    };
  });
  const ductById = new Map(ducts.map((d) => [d.id, d]));
  const big = Object.create(state) as DocumentState;
  Object.defineProperties(big, {
    pageObjects: { value: pageObjects },
    cabinetDucts: { value: ductById },
    getCabinetDuctIds: { value: (id: string) => (id === plate ? [...ductById.keys()] : []) },
  });
  return {
    state: big,
    connections: { ...wiringOf(golden.snapshot).connections, connections },
    layout: {
      items,
      itemByDevice: new Map(items.map((i) => [i.deviceId, i])),
      unplaced: new Map<string, string[]>(),
    },
  };
}
