import { describe, expect, it } from 'vitest';
import {
  computeDuctFill,
  createDuctNetwork,
  linearPartBox,
  manhattanDistance,
  wireOuterDiameter,
  type DuctOccupancy,
} from '../../src/cabinet';
import { DefaultCabinetSettings } from '../../src/contracts/cabinet';
import type { DuctGeometry, DuctRouteEnd } from '../../src/contracts/cabinetLayout';
import type { Point } from '../../src/contracts/geometry';
import ductList from '../fixtures/m8/beispielschrank.duct-list.expected.json';
import wiringList from '../fixtures/m8/beispielschrank.wiring-list.expected.json';

/**
 * Cross check of routing and fill against the hand-written tables of the example cabinet. The geometry below
 * is typed from the description in docs/plans/M8.md (1/100 mm).
 */
const duct = (
  id: string,
  orientation: 'horizontal' | 'vertical',
  x: number,
  y: number,
  length: number,
): DuctGeometry => ({ id, orientation, box: linearPartBox(orientation, { x, y }, length, 4000) });

const plateDucts = [
  duct('KK1', 'vertical', 0, 0, 70000),
  ...[0, 20000, 40000, 60000].map((y, i) => duct(`KK${i + 2}`, 'horizontal', 4000, y, 46000)),
];
const net = createDuctNetwork(plateDucts);

const rail = (y: number, centres: Record<string, number>): [string, Point][] =>
  Object.entries(centres).map(([name, x]) => [name, { x, y }]);

const plate = new Map<string, Point>([
  ...rail(12000, { '-A1': 9000, '-A2': 13500, '-A3': 16500, '-A4': 19500 }),
  ...rail(32000, { '-Q1': 8700, '-F1': 15100, '-K1': 21050, '-F2': 26550, '-K2': 32050 }),
  ...rail(52000, { '-X1:1': 7110, '-X1:2': 7730, '-X1:3': 8350, '-X1:PE': 9590 }),
  ...rail(52000, { '-X2:1': 13060, '-X2:2': 13580, '-X2:3': 14100, '-X2:PE': 15140 }),
  ...rail(52000, { '-X3:1': 19060, '-X3:2': 19580, '-X3:3': 20100 }),
  ...rail(52000, { '-X3:5.2': 21290, '-X3:6': 21810 }),
]);
const door = new Map<string, Point>([
  ['-P1', { x: 11500, y: 11500 }],
  ['-P2', { x: 17500, y: 11500 }],
]);
const plateTransition: Point = { x: 0, y: 35000 };
const doorTransition: Point = { x: 0, y: 38000 };

/** `-K1:13` → `-K1`, terminals keep their number. */
const positionKey = (text: string): string =>
  text.startsWith('-X') ? text : (text.split(':')[0] ?? text);

const end = (point: Point): DuctRouteEnd => ({ point, access: 'vertical' });

function path(from: string, to: string) {
  const a = plate.get(positionKey(from));
  const b = plate.get(positionKey(to));
  const doorB = door.get(positionKey(to));
  const doorA = door.get(positionKey(from));
  if (a && b) return { route: net.route(end(a), end(b)), extra: 0, crossing: 0 };
  if (a && doorB) {
    return {
      route: net.route(end(a), { point: plateTransition, access: 'any' }),
      extra: manhattanDistance(doorTransition, doorB),
      crossing: 1,
    };
  }
  if (doorA && doorB) return { route: null, extra: manhattanDistance(doorA, doorB), crossing: 0 };
  throw new Error(`no position for ${from} → ${to}`);
}

const measured = wiringList.rows.filter((row) => row[7] !== '');

describe('example cabinet: routes and fill', () => {
  it.each(measured.map((row) => [row[1], row[2], row[3], row[7], row[8]]))(
    'row %s: %s → %s is %s mm through %s',
    (_position, from = '', to = '', length, ducts) => {
      const { route, extra, crossing } = path(from, to);
      const way = (route?.length ?? 0) + extra;
      const total =
        way +
        2 * DefaultCabinetSettings.lengthEndAllowance +
        crossing * DefaultCabinetSettings.lengthTransitionAllowance;
      const reserve = 100 + DefaultCabinetSettings.lengthReservePercent;
      const rounded = Math.ceil((total * reserve) / 100 / 1000) * 10;
      expect(String(rounded)).toBe(length);
      expect((route?.segments ?? []).map((s) => s.ductId).join(', ')).toBe(ducts);
    },
  );

  it('duct list: wire count and fill; K11 limit of 2 %', () => {
    const occupancies = new Map<string, DuctOccupancy[]>();
    for (const [index, row] of measured.entries()) {
      const [, , from = '', to = '', , crossSection = ''] = row;
      const diameter = wireOuterDiameter(
        Math.round(Number(crossSection.replace(',', '.')) * 1000),
        DefaultCabinetSettings.wireDiameters,
      );
      for (const segment of path(from, to).route?.segments ?? []) {
        const list = occupancies.get(segment.ductId) ?? [];
        list.push({ wireKey: index, from: segment.from, to: segment.to, diameter });
        occupancies.set(segment.ductId, list);
      }
    }
    const fills = (limitPercent: number) =>
      plateDucts.map((d) =>
        computeDuctFill({
          ductId: d.id,
          faceWidth: 4000,
          depth: 6000,
          limitPercent,
          occupancies: occupancies.get(d.id) ?? [],
        }),
      );
    const normal = fills(40);
    expect(normal.map((f) => String(f.wireCount))).toEqual(ductList.rows.map((r) => r[6]));
    expect(normal.map((f) => (f.fillPermille / 10).toFixed(1).replace('.', ','))).toEqual(
      ductList.rows.map((r) => r[7]),
    );
    expect(normal.map((f) => f.maxArea)).toEqual([196_348, 49_087, 487_494, 649_992, 0]);
    expect(
      fills(2)
        .filter((f) => f.exceeded)
        .map((f) => f.ductId),
    ).toEqual(['KK3', 'KK4']);
  });
});
