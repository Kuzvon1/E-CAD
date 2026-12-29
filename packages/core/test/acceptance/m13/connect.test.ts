import { describe, expect, it } from 'vitest';
import { computeConnectivity, wirePoints } from '../../../src/index';
import type { Bench } from '../../wiring/placementHelpers';
import {
  atPin,
  bench,
  click,
  connector,
  draw,
  geometry,
  netlist,
  onWire,
  put,
  wires,
} from '../../wiring/placementHelpers';

/** Abnahme A4 (M13): die Selbsthaltung aus dem Handbuch (Kapitel 01, Koordinaten in mm × 100). */
const parts = {
  '24V': { at: [10_000, 4_000] },
  '0V': { at: [10_000, 20_000] },
  F1: { key: 'fuse.1p', at: [10_000, 6_000] },
  S1: { key: 'push.nc', at: [10_000, 9_200] },
  S2: { key: 'push.no', at: [10_000, 12_000] },
  K1: { key: 'coil.contactor', at: [10_000, 16_000] },
} as const;
type Name = keyof typeof parts;

const handbook: readonly Name[] = ['24V', '0V', 'F1', 'S1', 'S2', 'K1'];
const orders: readonly (readonly Name[])[] = [
  handbook,
  ['K1', '24V', '0V', 'F1', 'S1', 'S2'],
  ['24V', '0V', 'K1', 'S2', 'S1', 'F1'],
  ['F1', 'S1', 'S2', 'K1', '24V', '0V'],
  ['S2', '0V', 'K1', 'S1', '24V', 'F1'],
  ['0V', 'K1', '24V', 'F1', 'S2', 'S1'],
];

/** Setzt die Teile; liefert die IDs je Name. */
function build(order: readonly Name[], auto: boolean): { b: Bench; ids: Map<Name, string> } {
  const b = bench();
  const ids = new Map<Name, string>();
  for (const name of order) {
    const part = parts[name];
    const [x, y] = part.at;
    if (!('key' in part)) {
      ids.set(name, connector(b, name, x, y, name === '0V' ? 'up' : 'down', { auto }));
    } else {
      const options = { productCode: name };
      const o = auto
        ? click(b, part.key, x, y, options)
        : put(b, part.key, x, y, options);
      ids.set(name, o.id);
    }
  }
  return { b, ids };
}

/** Der Selbsthaltekontakt, von Hand angeschlossen (Handbuch Schritte 6 und 7). */
function selfHolding(b: Bench, ids: Map<Name, string>): void {
  const coil = b.state().pageObjects.get(ids.get('K1') ?? '');
  if (coil?.kind !== 'symbol' || coil.deviceId === null) throw new Error('Spule fehlt');
  const contact = click(b, 'contact.no', 12_400, 12_000, { deviceId: coil.deviceId });
  /** Die senkrechte Leitung des Strangs, die den Punkt (10000, y) überdeckt. */
  const branch = (y: number): string => {
    const found = wires(b.state()).find((w) => {
      const [p, q] = [wirePoints(b.state(), w)[0], wirePoints(b.state(), w).at(-1)];
      return (
        p?.x === 10_000 && q?.x === 10_000 && Math.min(p.y, q.y) < y && y < Math.max(p.y, q.y)
      );
    });
    if (found === undefined) throw new Error(`keine Leitung bei y=${String(y)}`);
    return found.id;
  };
  draw(b, onWire(branch(11_200), 10_000, 11_200), atPin(contact, 'c1'));
  draw(b, atPin(contact, 'c2'), onWire(branch(14_800), 10_000, 14_800));
}

/** Die ganz von Hand gezeichnete Fassung. */
function byHand(): { b: Bench; ids: Map<Name, string> } {
  const { b, ids } = build(handbook, false);
  const id = (name: Name): string => ids.get(name) ?? '';
  const pin = (name: Name, connectionId: string) => atPin({ id: id(name) }, connectionId);
  const terminal = (name: Name) => ({ type: 'connector', objectId: id(name) }) as const;
  draw(b, terminal('24V'), pin('F1', 'c1'));
  draw(b, pin('F1', 'c2'), pin('S1', 'c1'));
  draw(b, pin('S1', 'c2'), pin('S2', 'c1'));
  draw(b, pin('S2', 'c2'), pin('K1', 'c1'));
  draw(b, pin('K1', 'c2'), terminal('0V'));
  return { b, ids };
}

describe('A4: Verbinden', () => {
  const reference = byHand();
  selfHolding(reference.b, reference.ids);

  it.each(orders.map((o) => [o.join(' → '), o] as const))(
    'Strang ohne Leitungswerkzeug: %s',
    (_name, order) => {
      const { b, ids } = build(order, true);
      expect(wires(b.state())).toHaveLength(5);
      selfHolding(b, ids);
      expect(netlist(b.state())).toBe(netlist(reference.b.state()));
      expect(geometry(b.state())).toEqual(geometry(reference.b.state()));
    },
  );

  it('24V und 0V in Flucht werden nicht verbunden', () => {
    const b = bench();
    connector(b, '24V', 10_000, 4_000, 'down', { auto: true });
    connector(b, '0V', 10_000, 20_000, 'up', { auto: true });
    expect(wires(b.state())).toHaveLength(0);
    for (const net of computeConnectivity(b.state()).nets) {
      expect(net.potentialIds.length).toBeLessThanOrEqual(1);
    }
  });
});
