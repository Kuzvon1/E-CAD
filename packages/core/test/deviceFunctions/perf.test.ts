import { describe, expect, it } from 'vitest';
import {
  ArticleFunctionBudget,
  computeAllOccupancies,
  createDocumentState,
  drawnPolesOfDevice,
  getDeviceStock,
  nameFromStock,
  suggestArticles,
  toDocumentSnapshot,
  type ArticleAssignment,
  type Device,
  type SymbolInstanceObject,
} from '../../src/index';
import { bestMedianMsSpaced, def, must } from '../helpers';
import { bench, lib } from '../wiring/placementHelpers';
import { CO, NC, NO, article, assign, coil, deviceOf, drawnOf, drop, main } from './support';

declare const console: { info(message: string): void };

const functions = [coil(), main('1/2 3/4 5/6'), ...NO('13/14 43/44'), ...NC('21/22 31/32')];

/** Vorlage-Gerät mit 8 gezeichneten Polen, `count`-mal mit eigenen IDs. */
function manyDevices(count: number) {
  const b = bench('perf');
  const k1 = deviceOf(drop(b, 'coil.contactor'));
  assign(b, k1, article('S', functions));
  for (const key of ['contactor.main.3p', 'contact.no', 'contact.no', 'contact.nc', 'contact.nc']) {
    drop(b, key, k1);
  }
  const snapshot = toDocumentSnapshot(b.state(), 'perf', 0);
  const id = (n: number, k: number): string =>
    `10000000-0000-4000-8000-${String(n * 100 + k).padStart(12, '0')}`;
  const device = def(snapshot.devices[0]);
  const assignment = def(snapshot.articleAssignments[0]);
  const symbols = snapshot.pageObjects as readonly SymbolInstanceObject[];
  const devices: Device[] = [];
  const pageObjects: SymbolInstanceObject[] = [];
  const articleAssignments: ArticleAssignment[] = [];
  for (let n = 0; n < count; n++) {
    devices.push({ ...device, id: id(n, 0), productCode: `K${String(n + 1)}` });
    articleAssignments.push({
      ...assignment,
      id: id(n, 1),
      owner: { kind: 'device', id: id(n, 0) },
    });
    symbols.forEach((s, k) => {
      pageObjects.push({ ...s, id: id(n, 10 + k), deviceId: id(n, 0) });
    });
  }
  return must(createDocumentState({ ...snapshot, devices, pageObjects, articleAssignments }));
}

describe('Leistung', () => {
  it(
    `Belegung von 5 000 Geräten ≤ ${String(ArticleFunctionBudget.allOccupanciesMs)} ms`,
    { timeout: 120_000 },
    async () => {
      const state = manyDevices(5000);
      const all = computeAllOccupancies(state);
      expect(all.size).toBe(5000);
      expect([...all.values()].every((o) => o.drawn.length === 8 && o.free.length === 0)).toBe(
        true,
      );
      const ms = await bestMedianMsSpaced(5, () => computeAllOccupancies(state), {
        budget: ArticleFunctionBudget.allOccupanciesMs,
      });
      console.info(`Belegung aller Geräte: ${ms.toFixed(1)} ms`);
      expect(ms).toBeLessThanOrEqual(ArticleFunctionBudget.allOccupanciesMs);
    },
  );

  it(`Vergabe beim Klick, 50 Pole ≤ ${String(ArticleFunctionBudget.nameFromStockMs)} ms`, async () => {
    const b = bench('name');
    const k1 = deviceOf(drop(b, 'coil.contactor'));
    const names = Array.from({ length: 50 }, (_, i) => `${String(i)}a/${String(i)}b`).join(' ');
    assign(b, k1, article('S', NO(names)));
    for (let i = 0; i < 49; i++) drop(b, 'contact.no', k1);
    const definition = lib('contact.no');
    const run = () =>
      nameFromStock({
        definition,
        connectionNames: {},
        stock: def(getDeviceStock(b.state(), k1)),
        occupied: drawnPolesOfDevice(b.state(), k1),
      });
    expect(Object.values(run().connectionNames)).toEqual(['49a', '49b']);
    const ms = await bestMedianMsSpaced(50, run, { budget: ArticleFunctionBudget.nameFromStockMs });
    console.info(`Vergabe: ${ms.toFixed(3)} ms`);
    expect(ms).toBeLessThanOrEqual(ArticleFunctionBudget.nameFromStockMs);
  });

  it(
    'Vorschlag aus 20 000 Artikeln: höchstens die Hälfte des Budgets, den Rest braucht der Stamm',
    { timeout: 60_000 },
    async () => {
      const candidates = Array.from({ length: 20_000 }, (_, i) => ({
        article: article(`N-${String(i)}`, [
          coil(),
          main('1/2 3/4 5/6'),
          ...NO(i % 2 === 0 ? '13/14 23/24' : '53/54'),
          ...NC('31/32'),
          ...CO(i % 3 === 0 ? '41/42/44' : '11/12/14 21/22/24'),
        ]),
        accessories: [],
      }));
      const required = drawnOf([coil(), main('1/2 3/4 5/6'), ...NO('13/14 23/24'), ...NC('31/32')]);
      expect(suggestArticles(required, candidates)).toHaveLength(20_000);
      const budget = ArticleFunctionBudget.suggestMs / 2;
      const ms = await bestMedianMsSpaced(3, () => suggestArticles(required, candidates), {
        budget,
      });
      console.info(`Vorschlag: ${ms.toFixed(0)} ms`);
      expect(ms).toBeLessThanOrEqual(budget);
    },
  );
});
