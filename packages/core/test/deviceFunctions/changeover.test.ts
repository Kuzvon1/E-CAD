import { describe, expect, it } from 'vitest';
import { swapChangeoverOrder } from '../../src/index';
import { atConnector, atPin, bench, connector, draw, netlist } from '../wiring/placementHelpers';
import { CO, article, assign, deviceOf, drop } from './support';

describe('Wechsler-Reihenfolge', () => {
  it('zweimal getauscht = gleich, andere Längen bleiben', () => {
    expect(swapChangeoverOrder(['11', '12', '14'])).toEqual(['11', '14', '12']);
    for (const names of [['11', '12', '14'], ['13', '14'], ['a'], [], ['1', '2', '3', '4']]) {
      expect(swapChangeoverOrder(swapChangeoverOrder(names))).toEqual(names);
    }
    expect(swapChangeoverOrder(['13', '14'])).toEqual(['13', '14']);
  });

  /** Potenzial je Anschluss von -K1 laut Netzliste, ohne die Spule. */
  function connections(symbol: string, names: string) {
    const b = bench('co');
    const k1 = deviceOf(drop(b, 'coil.contactor'));
    assign(b, k1, article('R', CO(names)));
    const contact = drop(b, symbol, k1, { x: 40_000, y: 20_000 });
    // Nach dem Bild des Symbols: c1 gemeinsam, c2 links Öffner, c3 rechts Schließer.
    const signals = [
      ['c1', 'Gemeinsam', 40_000, 16_000, 'down'],
      ['c2', 'Oeffner', 36_000, 26_000, 'up'],
      ['c3', 'Schliesser', 44_000, 26_000, 'up'],
    ] as const;
    for (const [pin, name, x, y, direction] of signals) {
      draw(b, atConnector(connector(b, name, x, y, direction)), atPin(contact, pin));
    }
    const file = JSON.parse(netlist(b.state())) as {
      nets: { potentials: string[]; nodes: { device: string; connection: string }[] }[];
    };
    // Kein Netz trägt zwei Potenziale, sonst wäre die Zuordnung unten nicht eindeutig.
    expect(file.nets.every((n) => n.potentials.length <= 1)).toBe(true);
    return Object.fromEntries(
      file.nets.flatMap((n) => n.nodes.map((node) => [node.connection, n.potentials[0]])),
    );
  }

  it.each([
    ['contact.co', '11/12/14', { 11: 'Gemeinsam', 12: 'Oeffner', 14: 'Schliesser' }],
    ['contact.co', '41/42/44', { 41: 'Gemeinsam', 42: 'Oeffner', 44: 'Schliesser' }],
    ['contact.co', 'COM/NC/NO', { COM: 'Gemeinsam', NC: 'Oeffner', NO: 'Schliesser' }],
    ['contact.co.ondelay', '25/26/28', { 25: 'Gemeinsam', 26: 'Oeffner', 28: 'Schliesser' }],
    ['push.co', '21/22/24', { 21: 'Gemeinsam', 22: 'Oeffner', 24: 'Schliesser' }],
  ])('%s aus %s: jeder Name am richtigen Anschluss der Netzliste', (symbol, names, expected) => {
    expect(connections(symbol, names)).toMatchObject(expected);
  });
});
