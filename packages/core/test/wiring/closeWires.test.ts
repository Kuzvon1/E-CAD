import { describe, expect, it } from 'vitest';
import {
  addCores,
  BuiltinIds,
  checkCloseWires,
  createCable,
  deleteAndCloseWires,
  findWiringNotices,
  setWireCore,
  updateLayer,
  updateObjects,
  updateWires,
  wirePoints,
} from '../../src/index';
import type { WireObject } from '../../src/index';
import { must } from '../helpers';
import {
  atConnector,
  atFree,
  atPin,
  bench,
  click,
  connector,
  draw,
  geometry,
  netlist,
  onWire,
  put,
  wired,
  placeCommand,
  wires,
} from './placementHelpers';
import type { Bench } from './placementHelpers';

/** Lampe oben, Leuchtmelder unten, dazwischen eine Leitung bei x = 4000. */
function strand(b: Bench): string {
  const top = put(b, 'lamp', 4_000, 400);
  const bottom = put(b, 'lamp', 4_000, 9_000);
  return draw(b, atPin(top, 'c2'), atPin(bottom, 'c1'));
}

const reason = (b: Bench, ids: readonly string[]): string => {
  const check = checkCloseWires(b.state(), ids);
  const run = b.editor.execute(deleteAndCloseWires(ids));
  expect(run.ok).toBe(check.ok);
  return check.ok ? '' : String(check.error.params?.['reason']);
};

describe('Löschen und Leitung schließen', () => {
  it('Einsetzen und Schließen ergibt dieselbe Leitung', () => {
    const b = bench();
    const id = strand(b);
    must(
      b.editor.execute(
        updateWires([id], {
          attributes: { crossSection: 150, color: 'BU', number: '7' },
          label: { offset: { x: 500, y: 0 }, visible: true },
        }),
      ),
    );
    const before = b.state().pageObjects.get(id);
    const list = netlist(b.state());
    const symbol = click(b, 'terminal', 4_000, 4_000);
    must(b.editor.execute(deleteAndCloseWires([symbol.id])));
    expect(wires(b.state())).toHaveLength(1);
    expect(b.state().pageObjects.get(id)).toEqual(before);
    expect(netlist(b.state())).toBe(list);
  });

  it('dreipolig und zwei Symbole in einer Kette', () => {
    const b = bench();
    for (const x of [4_000, 4_800, 5_600]) draw(b, atFree(x, 1_000), atFree(x, 9_000));
    const before = geometry(b.state());
    const contactor = click(b, 'contactor.main.3p', 4_000, 3_000);
    const fuses = click(b, 'fuse.3p', 4_000, 6_000);
    must(b.editor.execute(deleteAndCloseWires([fuses.id, contactor.id])));
    expect(geometry(b.state())).toEqual(before);
  });

  it('mehrere Leitungen auf einer Seite: am Anschluss entsteht ein Knoten', () => {
    const b = bench();
    const id = strand(b);
    draw(b, onWire(id, 4_000, 4_000), atFree(7_000, 4_000));
    const list = netlist(b.state());
    const symbol = click(b, 'contact.no', 4_000, 4_000, { autoConnect: false });
    must(b.editor.execute(deleteAndCloseWires([symbol.id])));
    expect([...b.state().pageObjects.values()].filter((o) => o.kind === 'junction')).toHaveLength(
      1,
    );
    expect(wires(b.state())).toHaveLength(3);
    expect(netlist(b.state())).toBe(list);
  });

  it('abweichende Querschnitte: der der oberen Leitung, mit Hinweis', () => {
    const b = bench();
    strand(b);
    const symbol = click(b, 'contact.no', 4_000, 4_000);
    const sorted = wires(b.state()).sort(
      (a, c) => (wirePoints(b.state(), a)[0]?.y ?? 0) - (wirePoints(b.state(), c)[0]?.y ?? 0),
    );
    must(
      b.editor.execute(updateWires([sorted[0]!.id], { attributes: { crossSection: 150 } })),
    );
    must(
      b.editor.execute(updateWires([sorted[1]!.id], { attributes: { crossSection: 250 } })),
    );
    const before = b.state();
    const changes = must(b.editor.execute(deleteAndCloseWires([symbol.id])));
    expect(wires(b.state())[0]?.attributes.crossSection).toBe(150);
    expect(findWiringNotices(before, changes)).toEqual([
      { kind: 'attributesDiffered', count: 1 },
    ]);
  });

  describe('Ablehnungen', () => {
    it('notASymbol', () => {
      const b = bench();
      expect(reason(b, [strand(b)])).toBe('closeWires.notASymbol');
    });
    it('nothingToClose', () => {
      const b = bench();
      const symbol = put(b, 'contact.no', 4_000, 4_000);
      draw(b, atPin(symbol, 'c1'), atFree(4_000, 1_000));
      expect(reason(b, [symbol.id])).toBe('closeWires.nothingToClose');
    });
    it('otherPinsWired', () => {
      const b = bench();
      const symbol = put(b, 'contact.co', 4_000, 4_000);
      draw(b, atPin(symbol, 'c1'), atFree(4_000, 1_000));
      expect(reason(b, [symbol.id])).toBe('closeWires.otherPinsWired');
    });
    it('tooManyWires', () => {
      const b = bench();
      const symbol = put(b, 'contact.no', 4_000, 4_000);
      for (const x of [2_000, 6_000]) {
        draw(b, atPin(symbol, 'c1'), atFree(x, 1_000));
        draw(b, atPin(symbol, 'c2'), atFree(x, 9_000));
      }
      expect(reason(b, [symbol.id])).toBe('closeWires.tooManyWires');
    });
    it('loop', () => {
      const b = bench();
      const symbol = put(b, 'contact.no', 4_000, 4_000);
      draw(b, atPin(symbol, 'c1'), atPin(symbol, 'c2'));
      expect(reason(b, [symbol.id])).toBe('closeWires.loop');
      const c = bench();
      const other = put(c, 'contact.no', 4_000, 4_000);
      const lamp = put(c, 'lamp', 8_000, 8_000);
      draw(c, atPin(other, 'c1'), atPin(lamp, 'c1'));
      draw(c, atPin(other, 'c2'), atPin(lamp, 'c1'));
      expect(reason(c, [other.id])).toBe('closeWires.loop');
    });
    it('differentPotentials: Spule zwischen 24V und 0V', () => {
      const b = bench();
      const top = connector(b, '24V', 4_000, 1_000, 'down');
      const bottom = connector(b, '0V', 4_000, 9_000, 'up');
      const coil = put(b, 'coil.contactor', 4_000, 4_000);
      draw(b, atConnector(top), atPin(coil, 'c1'));
      draw(b, atPin(coil, 'c2'), atConnector(bottom));
      expect(reason(b, [coil.id])).toBe('closeWires.differentPotentials');
    });
    it('differentPotentials: die andere Seite liegt hinter einem Kontakt', () => {
      const b = bench();
      const top = connector(b, '24V', 4_000, 1_000, 'down');
      const bottom = connector(b, '0V', 4_000, 12_000, 'up');
      const coil = put(b, 'coil.contactor', 4_000, 4_000);
      const contact = put(b, 'contact.no', 4_000, 8_000);
      draw(b, atConnector(top), atPin(coil, 'c1'));
      draw(b, atPin(coil, 'c2'), atPin(contact, 'c1'));
      draw(b, atPin(contact, 'c2'), atConnector(bottom));
      expect(reason(b, [coil.id])).toBe('closeWires.differentPotentials');
    });
    it('differentCores', () => {
      const b = bench();
      strand(b);
      const symbol = click(b, 'contact.no', 4_000, 4_000);
      must(
        b.editor.execute(
          createCable({
            device: { functionNodeId: null, locationNodeId: null },
            cableTypeId: null,
          }),
        ),
      );
      const cableId = [...b.state().cables.keys()][0] ?? '';
      const core = (designation: string) => ({
        designation,
        color: null,
        crossSection: null,
        role: 'conductor' as const,
      });
      must(b.editor.execute(addCores(cableId, [core('1'), core('2')], null)));
      const cores = [...b.state().cableCores.keys()];
      wires(b.state()).forEach((w: WireObject, i) =>
        must(b.editor.execute(setWireCore(w.id, cores[i] ?? ''))),
      );
      expect(reason(b, [symbol.id])).toBe('closeWires.differentCores');
    });
    it('locked', () => {
      const b = bench();
      const symbol = put(b, 'contact.no', 4_000, 4_000);
      const layerId = BuiltinIds.layers.graphics;
      must(b.editor.execute(updateObjects([{ id: symbol.id, patch: { layerId } }])));
      must(b.editor.execute(updateLayer(layerId, { locked: true })));
      expect(reason(b, [symbol.id])).toBe('closeWires.locked');
    });
  });

  it('ein Undo stellt Symbol und Leitungen wieder her', () => {
    const b = bench();
    strand(b);
    must(b.editor.execute(wired(placeCommand(b, 'contact.no', 4_000, 4_000))));
    const before = new Map(b.state().pageObjects);
    const symbol = [...before.values()].find(
      (o) => o.kind === 'symbol' && o.position.y === 4_000,
    )!;
    must(b.editor.execute(deleteAndCloseWires([symbol.id])));
    must(b.editor.undo());
    expect(new Map(b.state().pageObjects)).toEqual(before);
  });
});
