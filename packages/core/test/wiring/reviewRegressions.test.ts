import { describe, expect, it } from 'vitest';
import {
  BuiltinIds,
  deleteAndCloseWires,
  findWiringNotices,
  transformObjects,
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
  duplicateFindings,
  mixedNets,
  onWire,
  placeCommand,
  placed,
  put,
  terminalCommand,
  wired,
  wires,
} from './placementHelpers';
import type { Bench } from './placementHelpers';

/** Regressionen aus `docs/reviews/M13-review.md`. */

/** Die senkrechte Leitung bei x = 4000, die die Höhe `y` überdeckt. */
function verticalAt(b: Bench, y: number): string {
  const found = wires(b.state()).find((w) => {
    const points = wirePoints(b.state(), w);
    const ys = points.map((p) => p.y);
    return points.every((p) => p.x === 4_000) && Math.min(...ys) < y && Math.max(...ys) > y;
  });
  if (found === undefined) throw new Error(`keine Leitung bei y=${String(y)}`);
  return found.id;
}

/** Zwei oben verbundene Klemmen, darunter in denselben Fluchten 24V und 0V. */
function linkedTerminals(): Bench {
  const b = bench();
  const left = put(b, 'terminal', 4_000, 2_000);
  const right = put(b, 'terminal', 4_800, 2_000);
  draw(b, atPin(left, 'c1'), atPin(right, 'c1'));
  connector(b, '24V', 4_000, 8_000, 'up');
  connector(b, '0V', 4_800, 8_000, 'up');
  return b;
}

describe('K1: Potenziale je Netz, nicht je Symbol', () => {
  it('Doppelstockklemme zwischen verbundenen Klemmen und 24V/0V', () => {
    const b = linkedTerminals();
    click(b, 'terminal.double', 4_000, 4_000);
    expect(mixedNets(b.state())).toEqual([]);
    // Die erste Seite wird weiterhin verbunden.
    expect(wires(b.state()).length).toBeGreaterThan(1);
  });

  it('zweipoliges Schütz: das gemeinsame Netz bekommt nicht 24V und 0V weitergegeben', () => {
    const b = bench();
    connector(b, '24V', 4_000, 1_000, 'down');
    connector(b, '0V', 4_800, 1_000, 'down');
    const left = put(b, 'terminal', 4_000, 7_000);
    const right = put(b, 'terminal', 4_800, 7_000);
    draw(b, atPin(left, 'c2'), atPin(right, 'c2'));
    click(b, 'contactor.main.2p', 4_000, 4_000);
    expect(mixedNets(b.state())).toEqual([]);
    expect(wires(b.state()).length).toBeGreaterThan(1);
  });
});

describe('K2: Klemme mit Leistenzuordnung', () => {
  /** Eine Klemme an 0V; daneben eine 24V-Leitung mit Knoten an `junctions` Enden. */
  function scene(junctions: 0 | 1 | 2) {
    const b = bench();
    const first = placed(b, terminalCommand(b, 10_000, 4_000));
    const zero = connector(b, '0V', 10_000, 8_000, 'up');
    draw(b, atPin(first, 'c2'), atConnector(zero));
    const source = connector(b, '24V', 4_000, 1_000, 'down');
    const sink = connector(b, '24V', 4_000, 9_000, 'up');
    const id = draw(b, atConnector(source), atConnector(sink));
    if (junctions >= 1) draw(b, onWire(id, 4_000, 2_000), atFree(6_000, 2_000));
    if (junctions === 2) {
      const rest = wires(b.state()).find((w) => {
        const [p, q] = [wirePoints(b.state(), w)[0], wirePoints(b.state(), w).at(-1)];
        return p?.x === 4_000 && q?.x === 4_000 && Math.max(p.y, q.y) === 9_000;
      });
      draw(b, onWire(rest?.id ?? '', 4_000, 7_000), atFree(6_000, 7_000));
    }
    const entryId = first.stripAssignments?.['c1']?.entryId ?? '';
    return { b, entryId };
  }

  it.each([0, 1, 2] as const)('%i Knoten: die Klemme verbindet 24V und 0V nicht', (junctions) => {
    for (const autoConnect of [false, true]) {
      const { b, entryId } = scene(junctions);
      expect(mixedNets(b.state())).toEqual([]);
      must(b.editor.execute(wired(terminalCommand(b, 4_000, 4_000, entryId), { autoConnect })));
      expect(mixedNets(b.state())).toEqual([]);
    }
  });
});

describe('W1: Nummer im zerfallenen Netz', () => {
  it('auch wenn die aufgetrennte Leitung selbst keine trägt', () => {
    const b = bench();
    const top = put(b, 'coil.contactor', 4_000, 800);
    const bottom = put(b, 'coil.contactor', 4_000, 9_000);
    const id = draw(b, atPin(top, 'c2'), atPin(bottom, 'c1'));
    draw(b, onWire(id, 4_000, 3_000), atFree(7_000, 3_000));
    draw(b, onWire(verticalAt(b, 7_000), 4_000, 7_000), atFree(7_000, 7_000));
    const middle = verticalAt(b, 5_000);
    for (const w of wires(b.state())) {
      if (w.id !== middle) {
        must(b.editor.execute(updateWires([w.id], { attributes: { number: '5' } })));
      }
    }
    const before = b.state();
    const changes = must(
      b.editor.execute(wired(placeCommand(b, 'contact.no', 4_000, 4_000), { autoConnect: false })),
    );
    expect(wires(b.state())).toHaveLength(wires(before).length + 1);
    expect(duplicateFindings(b.state())).toEqual([]);
    expect(findWiringNotices(before, changes).map((n) => n.kind)).toContain('numberCleared');
  });
});

describe('W2: verlorene Nummer beim Schließen', () => {
  it('wird gemeldet', () => {
    const b = bench();
    const top = put(b, 'lamp', 4_000, 400);
    const bottom = put(b, 'lamp', 4_000, 9_000);
    draw(b, atPin(top, 'c2'), atPin(bottom, 'c1'));
    const symbol = click(b, 'contact.no', 4_000, 4_000);
    wires(b.state()).forEach((w, i) => {
      must(b.editor.execute(updateWires([w.id], { attributes: { number: String(5 + i) } })));
    });
    const before = b.state();
    const changes = must(b.editor.execute(deleteAndCloseWires([symbol.id])));
    expect(findWiringNotices(before, changes)).toEqual([{ kind: 'numberCleared', count: 1 }]);
  });
});

describe('W3: weitergegebene Potenziale der gespeisten Netze', () => {
  /** 24V – Sicherung – unten an zwei Kontakte in Reihe (nach oben). */
  function chain(): Bench {
    const b = bench();
    const source = connector(b, '24V', 6_000, 1_000, 'down');
    const fuse = put(b, 'fuse.1p', 6_000, 2_000);
    const upper = put(b, 'contact.no', 4_000, 5_000);
    const lower = put(b, 'contact.no', 4_000, 8_000);
    draw(b, atConnector(source), atPin(fuse, 'c1'));
    draw(b, atPin(upper, 'c2'), atPin(lower, 'c1'));
    draw(b, atPin(fuse, 'c2'), atPin(lower, 'c2'));
    return b;
  }

  it('0V in der Flucht darüber wird nicht angeschlossen', () => {
    const b = chain();
    const count = wires(b.state()).length;
    connector(b, '0V', 4_000, 2_000, 'down', { auto: true });
    expect(wires(b.state())).toHaveLength(count);
  });

  it('Schließen verbindet nicht in einen Strang, der gespeist wird', () => {
    const b = chain();
    const zero = connector(b, '0V', 4_000, 1_000, 'down');
    const coil = put(b, 'coil.contactor', 4_000, 2_600);
    const upper = [...b.state().pageObjects.values()].find(
      (o) => o.kind === 'symbol' && o.position.x === 4_000 && o.position.y === 5_000,
    );
    draw(b, atConnector(zero), atPin(coil, 'c1'));
    draw(b, atPin(coil, 'c2'), atPin({ id: upper?.id ?? '' }, 'c1'));
    expect(b.editor.execute(deleteAndCloseWires([coil.id])).ok).toBe(false);
  });
});

describe('N1: gesperrte Leitungen behalten ihre Nummer', () => {
  it('auch in der abgetrennten Hälfte mit weniger Leitungen', () => {
    const b = bench();
    const top = put(b, 'coil.contactor', 4_000, 800);
    const bottom = put(b, 'coil.contactor', 4_000, 9_000);
    const id = draw(b, atPin(top, 'c2'), atPin(bottom, 'c1'));
    draw(b, onWire(id, 4_000, 2_500), atFree(7_000, 2_500));
    const middle = verticalAt(b, 3_500);
    draw(b, onWire(middle, 4_000, 3_000), atFree(7_000, 3_000));
    const branch = draw(b, onWire(verticalAt(b, 7_000), 4_000, 7_000), atFree(7_000, 7_000));
    for (const w of wires(b.state())) {
      must(b.editor.execute(updateWires([w.id], { attributes: { number: '7' } })));
    }
    const layerId = BuiltinIds.layers.graphics;
    must(b.editor.execute(updateObjects([{ id: branch, patch: { layerId } }])));
    must(b.editor.execute(updateLayer(layerId, { locked: true })));
    click(b, 'contact.no', 4_000, 4_000);
    expect((b.state().pageObjects.get(branch) as WireObject).attributes.number).toBe('7');
    expect(duplicateFindings(b.state())).toEqual([]);
  });
});

describe('N2: Drehen einer liegenbleibenden Leitung', () => {
  it('der Textversatz bleibt', () => {
    const b = bench();
    const top = put(b, 'lamp', 4_000, 400);
    const bottom = put(b, 'lamp', 4_000, 9_000);
    const id = draw(b, atPin(top, 'c2'), atPin(bottom, 'c1'));
    const label = { offset: { x: 500, y: 200 }, visible: true };
    must(b.editor.execute(updateWires([id], { label })));
    must(
      b.editor.execute(
        transformObjects({
          objectIds: [id],
          pivot: { x: 4_000, y: 5_000 },
          operation: { type: 'rotate', quarterTurns: 1 },
        }),
      ),
    );
    expect((b.state().pageObjects.get(id) as WireObject).label).toEqual(label);
  });
});
