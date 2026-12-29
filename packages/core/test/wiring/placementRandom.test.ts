import { describe, expect, it } from 'vitest';
import {
  approximateTextMetrics,
  computeConnectivity,
  createConnectivityEngine,
  createPageQueries,
  createPlacementWiringLookup,
  createStatePlacementWiringLookup,
  planPlacementWiring,
  wirePlacedObjects,
  sequenceCommands,
  updateSettings,
} from '../../src/index';
import type { PlacementPart, PlacementWiringPlan, SymbolPlacement } from '../../src/index';
import { createRng, createSequentialIdGenerator } from '../../src/test-support/index';
import type { Rng } from '../../src/test-support/index';
import { must } from '../helpers';
import {
  atFree,
  bench,
  click,
  connector,
  continuation,
  draw,
  duplicateFindings,
  lib,
  placeCommand,
  put,
  wires,
} from './placementHelpers';
import type { Bench } from './placementHelpers';

const Keys = [
  'contact.no',
  'contact.nc',
  'fuse.1p',
  'coil.contactor',
  'contact.co',
  'terminal',
  'contactor.main.3p',
] as const;
const Potentials = ['24V', '0V'] as const;

const spot = (rng: Rng) => ({
  x: 4_000 + 800 * rng.int(0, 3),
  y: 2_000 + 1_600 * rng.int(0, 7),
});
const turn = (rng: Rng): SymbolPlacement['rotation'] =>
  rng.bool(0.75) ? 0 : rng.pick([90_000, 180_000, 270_000] as const);

/** Ein zufälliger Klick oder (mit `manual`) eine von Hand gezeichnete gerade Leitung. */
function step(b: Bench, rng: Rng, manual: boolean, auto: boolean): void {
  const { x, y } = spot(rng);
  const roll = rng.int(0, 9);
  if (roll === 0) {
    connector(b, rng.pick(Potentials), x, y, rng.pick(['up', 'down'] as const), { auto });
  } else if (roll === 1) {
    continuation(b, rng.pick(['Q', 'R']), x, y, rng.pick(['up', 'down'] as const), auto);
  } else if (roll === 2 && manual) {
    const other = spot(rng);
    const end = rng.bool() ? { x, y: other.y } : { x: other.x, y };
    if (end.x !== x || end.y !== y) draw(b, atFree(x, y), atFree(end.x, end.y));
  } else {
    const options = { rotation: turn(rng), mirrored: rng.bool(0.2) };
    if (auto) click(b, rng.pick(Keys), x, y, options);
    else put(b, rng.pick(Keys), x, y, options);
  }
}

/** Plan ohne die frei gewählten Schlüssel der Teile. */
const named = (plan: PlacementWiringPlan, ref: string): string =>
  JSON.stringify(plan).replaceAll(`"${ref}"`, '"teil"');

describe('Vorschau = Befehl', () => {
  it(
    '500 Zufallsseiten: gedachte und angelegte Teile ergeben denselben Plan',
    { timeout: 60_000 },
    () => {
      let nonEmpty = 0;
      for (let seed = 0; seed < 500; seed++) {
        const rng = createRng(seed);
        const b = bench(`r${String(seed)}`);
        for (let i = rng.int(2, 7); i > 0; i--) step(b, rng, true, rng.bool());
        const before = b.state();
        const { x, y } = spot(rng);
        const key = rng.pick(Keys);
        const placement = { position: { x, y }, rotation: turn(rng), mirrored: rng.bool(0.2) };
        const options = { insertIntoWires: true, autoConnect: true };

        const queries = createPageQueries(before, approximateTextMetrics);
        const engine = createConnectivityEngine(before);
        const preview = createPlacementWiringLookup(before, queries, () => engine.get());
        const imagined: PlacementPart = {
          kind: 'symbol',
          ref: 'preview',
          definition: lib(key),
          placement,
        };
        const planned = planPlacementWiring(preview, {
          pageId: b.pageId,
          parts: [imagined],
          options,
        });

        const ids = () => createSequentialIdGenerator(`x${String(seed)}`);
        const place = placeCommand(b, key, x, y, placement);
        let ref = '';
        const run = (lookup: typeof preview | undefined) =>
          must(
            sequenceCommands('t', place, (state) => {
              ref = [...state.pageObjects.keys()].find((id) => !before.pageObjects.has(id)) ?? '';
              return wirePlacedObjects({
                objectIds: [ref],
                ...options,
                ...(lookup === undefined ? {} : { lookup }),
              });
            }).prepare({ state: before, generateId: ids() }),
          );
        const withPreview = run(preview);
        expect(run(undefined), `seed ${String(seed)}`).toEqual(withPreview);

        must(b.editor.execute(sequenceCommands('t', place)));
        const placed = [...b.state().pageObjects.values()].find(
          (o) => !before.pageObjects.has(o.id),
        );
        const real = planPlacementWiring(createStatePlacementWiringLookup(b.state()), {
          pageId: b.pageId,
          parts: [{ ...imagined, ref: placed?.id ?? '' }],
          options,
        });
        expect(named(real, placed?.id ?? ''), `seed ${String(seed)}`).toBe(
          named(planned, 'preview'),
        );
        if (planned.insertions.length + planned.connections.length > 0) nonEmpty++;
      }
      expect(nonEmpty).toBeGreaterThan(50);
    },
  );
});

describe('Zufall: Potenziale und Nummern', () => {
  it('300 Seiten nur mit Klicks: nie zwei Potenziale in einem Netz', { timeout: 60_000 }, () => {
    let connected = 0;
    for (let seed = 0; seed < 300; seed++) {
      const rng = createRng(10_000 + seed);
      const b = bench(`p${String(seed)}`);
      for (let i = 0; i < 14; i++) {
        step(b, rng, false, true);
        for (const net of computeConnectivity(b.state()).nets) {
          const all = new Set([...net.potentialIds, ...net.propagatedPotentialIds]);
          expect(all.size, `seed ${String(seed)} Schritt ${String(i)}`).toBeLessThan(2);
        }
      }
      connected += wires(b.state()).length;
    }
    expect(connected).toBeGreaterThan(300);
  });

  it('200 Seiten mit „Nummerieren beim Zeichnen“: nichts doppelt', { timeout: 60_000 }, () => {
    for (let seed = 0; seed < 200; seed++) {
      const rng = createRng(20_000 + seed);
      const b = bench(`n${String(seed)}`);
      const { wires: settings } = b.state().settings;
      must(
        b.editor.execute(
          updateSettings({
            wires: { ...settings, numbering: { ...settings.numbering, numberOnDraw: true } },
          }),
        ),
      );
      for (let i = 0; i < 10; i++) {
        const before = duplicateFindings(b.state()).length;
        step(b, rng, false, true);
        expect(
          duplicateFindings(b.state()).length,
          `seed ${String(seed)} Schritt ${String(i)}`,
        ).toBeLessThanOrEqual(before);
      }
    }
  });
});
