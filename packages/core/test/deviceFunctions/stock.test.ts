import { describe, expect, it } from 'vitest';
import {
  createDeviceFunctionLookup,
  effectiveAssignments,
  getDeviceStock,
  resolveDeviceStock,
  setArticleSettings,
  type ArticleAssignment,
} from '../../src/index';
import { effectiveDeviceAssignments } from '../../src/deviceFunctions/stock';
import { createRng } from '../../src/test-support/index';
import { def, must } from '../helpers';
import { bench } from '../wiring/placementHelpers';
import { CO, NC, NO, article, assign, coil, deviceOf, drop, main, stockNames } from './support';

const contactor = article('SCH-3', [coil(), main('1/2 3/4 5/6'), ...NO('13/14'), ...NC('21/22')]);
const block = article('HKB-2', NO('53/54 63/64'));

function world() {
  const b = bench('stock');
  return { b, k1: deviceOf(drop(b, 'coil.contactor')) };
}
const variantOf = (b: ReturnType<typeof bench>, activeVariant: string): void => {
  must(b.editor.execute(setArticleSettings({ activeVariant })));
};

describe('Vorrat', () => {
  it('ohne Artikel, ohne Angabe und mit leerer Liste gibt es keinen', () => {
    const { b, k1 } = world();
    expect(getDeviceStock(b.state(), k1)).toBeNull();
    assign(b, k1, article('OHNE'));
    expect(getDeviceStock(b.state(), k1)).toBeNull();
    assign(b, k1, article('SCHILD', []));
    expect(getDeviceStock(b.state(), k1)).toBeNull();
  });

  it('mehrere Artikel zählen in der Reihenfolge der Zuordnung zusammen', () => {
    const { b, k1 } = world();
    assign(b, k1, contactor);
    assign(b, k1, block);
    expect(stockNames(b, k1)).toEqual('A1/A2 1/2 3/4 5/6 13/14 21/22 53/54 63/64'.split(' '));
    const stock = def(getDeviceStock(b.state(), k1));
    expect(stock).toMatchObject({ complete: true, truncated: false, duplicateNames: [] });
    expect(new Set(stock.poles.map((p) => p.key)).size).toBe(8);
    expect(new Set(stock.poles.map((p) => p.functionKey)).size).toBe(6);
  });

  it('Menge 2 ergibt doppelte Namen, natürlich sortiert; Bruchteile und Meterware zählen nicht', () => {
    const { b, k1 } = world();
    assign(b, k1, article('B', NO('103/104 53/54')), { quantity: 2999 });
    expect(stockNames(b, k1)).toEqual(['103/104', '53/54', '103/104', '53/54']);
    const stock = def(getDeviceStock(b.state(), k1));
    expect(stock.duplicateNames).toEqual(['53', '54', '103', '104']);
    expect(stock.poles.map((p) => p.piece)).toEqual([1, 1, 2, 2]);

    const other = deviceOf(drop(b, 'coil.contactor'));
    assign(b, other, article('HALB', NO('13/14')), { quantity: 999 });
    assign(b, other, article('METER', NO('23/24'), { unit: 'meter' }), { quantity: 5000 });
    expect(getDeviceStock(b.state(), other)).toBeNull();
  });

  it('Zubehör zählt mit seiner Menge, eine Ebene, nach dem eigenen Artikel', () => {
    const { b, k1 } = world();
    const inner = article('INNEN', NO('93/94'));
    const clip = article('CLIP', NO('63/64'), {
      accessories: [{ manufacturer: '', orderNumber: 'INNEN', quantity: 1000 }],
    });
    const half = article('HALB', NO('73/74'));
    const host = article('HAUPT', NO('13/14'), {
      accessories: [
        { manufacturer: '', orderNumber: 'CLIP', quantity: 1000 },
        { manufacturer: '', orderNumber: 'HALB', quantity: 500 },
        { manufacturer: '', orderNumber: 'STUMM', quantity: 1000 },
      ],
    });
    assign(b, k1, host, { accessories: [clip, inner, half, article('STUMM')], quantity: 2000 });
    expect(stockNames(b, k1)).toEqual(['13/14', '13/14', '63/64', '63/64', '73/74']);
    const stock = def(getDeviceStock(b.state(), k1));
    expect(stock.poles.map((p) => p.origin)).toEqual([
      'own',
      'own',
      'accessory',
      'accessory',
      'accessory',
    ]);
    // Zubehör ohne Angabe stört die Vollständigkeit nicht.
    expect(stock.complete).toBe(true);
  });

  it('fehlt Zubehör im Projekt, trägt es nichts bei und der Vorrat ist unvollständig', () => {
    const { b, k1 } = world();
    const host = article('HAUPT', NO('13/14'), {
      accessories: [{ manufacturer: '', orderNumber: 'FEHLT', quantity: 1000 }],
    });
    assign(b, k1, host);
    expect(stockNames(b, k1)).toEqual(['13/14']);
    expect(getDeviceStock(b.state(), k1)?.complete).toBe(false);
  });

  it('fehlt einem direkt zugeordneten Artikel die Angabe, ist der Vorrat unvollständig', () => {
    const { b, k1 } = world();
    assign(b, k1, block);
    assign(b, k1, article('SCHILD', []));
    expect(getDeviceStock(b.state(), k1)?.complete).toBe(true);
    assign(b, k1, article('OHNE'));
    expect(getDeviceStock(b.state(), k1)?.complete).toBe(false);
  });

  it('es zählt die aktive Variante', () => {
    const { b, k1 } = world();
    assign(b, k1, contactor);
    assign(b, k1, block, { variant: 'V2' });
    expect(stockNames(b, k1)).toHaveLength(6);
    variantOf(b, 'V2');
    expect(stockNames(b, k1)).toEqual(['53/54', '63/64']);
    variantOf(b, 'V3');
    expect(stockNames(b, k1)).toHaveLength(6);
  });

  it('Obergrenzen: 50 Stück je Zuordnung, 1 000 Pole je Gerät', () => {
    const { b, k1 } = world();
    assign(b, k1, article('S', []), { quantity: 200_000 });
    assign(b, k1, block, { quantity: 50_000 });
    expect(getDeviceStock(b.state(), k1)).toMatchObject({ truncated: false });
    assign(b, k1, article('E', NO('13/14')), { quantity: 51_000 });
    const capped = def(getDeviceStock(b.state(), k1));
    expect([capped.truncated, capped.poles.length]).toEqual([true, 150]);
    const many = NO(Array.from({ length: 30 }, (_, i) => `${String(i)}a/${String(i)}b`).join(' '));
    const other = deviceOf(drop(b, 'coil.contactor'));
    assign(b, other, article('VIEL', many), { quantity: 50_000 });
    const full = def(getDeviceStock(b.state(), other));
    expect([full.truncated, full.poles.length]).toEqual([true, 1000]);
  });

  it('Betriebsmittel mit eigenem Modell haben keinen Vorrat', () => {
    const { b, k1 } = world();
    assign(b, k1, block);
    const lookup = createDeviceFunctionLookup(b.state());
    expect(resolveDeviceStock(lookup, k1)).not.toBeNull();
    expect(resolveDeviceStock({ ...lookup, hasOwnModel: () => true }, k1)).toBeNull();
  });

  it('Variantenregel wie `effectiveAssignments`, auf Zufallslisten', () => {
    const { b, k1 } = world();
    assign(b, k1, block);
    const base = def([...b.state().articleAssignments.values()][0]);
    const rng = createRng(5);
    for (let round = 0; round < 200; round++) {
      const list = Array.from({ length: rng.int(0, 6) }, (_, i): ArticleAssignment => ({
        ...base,
        id: `a${String(i)}`,
        sortIndex: rng.int(0, 2),
        variant: rng.pick(['', 'V1', 'V2']),
        purpose: rng.bool(0.8) ? 'part' : 'endPlate',
      }));
      const sorted = [...list].sort((x, y) => x.sortIndex - y.sortIndex || (x.id < y.id ? -1 : 1));
      const activeVariant = rng.pick(['', 'V1', 'V2']);
      const state = Object.assign(Object.create(b.state()) as ReturnType<typeof b.state>, {
        getAssignmentIds: () => sorted.map((a) => a.id),
        articleAssignments: new Map(list.map((a) => [a.id, a])),
      });
      const lookup = {
        ...createDeviceFunctionLookup(b.state()),
        assignmentsOfDevice: () => list,
        activeVariant,
      };
      expect(effectiveDeviceAssignments(lookup, k1)).toEqual(
        effectiveAssignments(state, { kind: 'device', id: k1 }, activeVariant),
      );
    }
  });
});

it('Wechsler stehen im Vorrat in der Schreibweise des Artikels', () => {
  const { b, k1 } = world();
  assign(b, k1, article('REL', CO('11/12/14')));
  expect(stockNames(b, k1)).toEqual(['11/12/14']);
});
