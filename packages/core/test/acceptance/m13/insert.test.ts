import { describe, expect, it } from 'vitest';
import { must } from '../../helpers';
import expected from '../../fixtures/m13/insert-3p.netlist.json?raw';
import {
  atConnector,
  atPin,
  bench,
  click,
  connector,
  draw,
  netlist,
  put,
  wires,
} from '../../wiring/placementHelpers';

/** Abnahme A3 (M13): dreipoliges Symbol auf drei Leitungen. */
describe('A3: Einsetzen', () => {
  const scene = () => {
    const b = bench();
    const supply = ['L1', 'L2', 'L3'].map((name, i) =>
      connector(b, name, 10_000 + 800 * i, 4_000, 'down'),
    );
    const motor = put(b, 'motor.3ph', 10_000, 12_000);
    supply.forEach((id, i) => draw(b, atConnector(id), atPin(motor, `c${String(i + 1)}`)));
    return b;
  };

  it('Netzliste bytegleich zur von Hand geschriebenen Datei', () => {
    const b = scene();
    click(b, 'contactor.main.3p', 10_000, 8_000);
    expect(wires(b.state())).toHaveLength(6);
    expect(netlist(b.state())).toBe(expected.replace(/\r\n/g, '\n'));
  });

  it('ein Undo stellt den Ausgangszustand her', () => {
    const b = scene();
    const snapshot = () => ({
      objects: new Map(b.state().pageObjects),
      devices: new Map(b.state().devices),
      symbols: new Map(b.state().projectSymbols),
    });
    const before = snapshot();
    click(b, 'contactor.main.3p', 10_000, 8_000);
    expect(snapshot()).not.toEqual(before);
    must(b.editor.undo());
    expect(snapshot()).toEqual(before);
  });
});
