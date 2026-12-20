import { describe, expect, it } from 'vitest';
import { computeConnectivity } from '../../src/index';
import { CIRCUITS, circuitState, netlistOf, netlistTextOf } from './circuitHelpers';

/**
 * Abnahme T3-1/T3-2 (ROADMAP M3): Netzliste der Testschaltungen bytegleich zur von Hand erstellten
 * Golden-Datei (T5) und – unabhängig von Netznamen – Knotengruppen = `nets` aus `*.devices.json`.
 */
describe.each(CIRCUITS.map((c) => [c.name, c] as const))('Testschaltung %s', (_n, c) => {
  it('Netzliste bytegleich zur Golden-Datei', () => {
    expect(netlistTextOf(circuitState(c))).toBe(c.netlistText);
  });

  it('Knotengruppen entsprechen nets aus devices.json (ref:Anschluss → Kennzeichen:Anschluss)', () => {
    const codeOfRef = new Map<string, string>();
    for (const d of c.devices.devices)
      for (const s of d.symbols) codeOfRef.set(s.ref, d.productCode);
    const map = (node: string): string => {
      const colon = node.lastIndexOf(':');
      return `-${codeOfRef.get(node.slice(0, colon)) ?? '?'}:${node.slice(colon + 1)}`;
    };
    const expected = c.devices.nets.map((n) => n.nodes.map(map).sort().join(' ')).sort();
    const actual = netlistOf(circuitState(c))
      .nets.filter((n) => n.nodes.length > 0)
      .map((n) =>
        n.nodes
          .map((x) => `${x.device ?? ''}:${x.connection}`)
          .sort()
          .join(' '),
      )
      .sort();
    expect(actual).toEqual(expected);
  });

  it('Modell: jede Leitung in genau einem Netz, keine offenen Anschlüsse', () => {
    const state = circuitState(c);
    const model = computeConnectivity(state);
    const wires = model.nets.flatMap((n) => n.wireIds);
    expect(new Set(wires).size).toBe(wires.length);
    expect(wires).toHaveLength(c.schematic.wires.length);
    expect(model.unconnectedPins).toEqual([]);
    for (const n of model.nets) {
      for (const p of n.pins) expect(model.netOfPin(p.objectId, p.connectionId)).toBe(n);
    }
  });
});
