import { describe, expect, it } from 'vitest';
import {
  computeConnectivity,
  createStatePlacementWiringLookup,
  planPlacementWiring,
  resolveOppositePins,
  updateObjects,
  wirePlacedObjects,
  updateLayer,
  createPage,
  setWireVertices,
  BuiltinIds,
} from '../../src/index';
import type { PlacementPart } from '../../src/index';
import { must } from '../helpers';
import {
  atConnector,
  atFree,
  atPin,
  bench,
  click,
  connector,
  continuation,
  draw,
  geometry,
  lib,
  onWire,
  put,
  wires,
} from './placementHelpers';
import type { Bench } from './placementHelpers';

const at = (x: number, y: number) =>
  ({ position: { x, y }, rotation: 0, mirrored: false }) as const;
const straight = (...points: (readonly [number, number])[]): string => {
  const f = points.map(([x, y]) => `${String(x)},${String(y)}`).join(' ');
  const r = [...points]
    .reverse()
    .map(([x, y]) => `${String(x)},${String(y)}`)
    .join(' ');
  return f < r ? f : r;
};

/** Senkrechte Leitung mit freien Enden bei x = 4000. */
function line(b: Bench, from = 2_000, to = 8_000): string {
  return draw(b, atFree(4_000, from), atFree(4_000, to));
}

describe('gegenüberliegende Anschlüsse', () => {
  it('Schließer hat ein Paar, Wechsler und 3-Stellungs-Schalter keins, Schütz drei', () => {
    expect(resolveOppositePins(lib('contact.no'), at(0, 0))).toHaveLength(1);
    expect(resolveOppositePins(lib('contact.co'), at(0, 0))).toEqual([]);
    expect(resolveOppositePins(lib('switch.selector.3pos'), at(0, 0))).toEqual([]);
    expect(resolveOppositePins(lib('push.double'), at(0, 0))).toHaveLength(2);
    expect(
      resolveOppositePins(lib('contactor.main.3p'), at(0, 0)).map((p) => p.first.position.x),
    ).toEqual([0, 800, 1600]);
  });

  it('nach Drehen liegt das Paar waagerecht, links vor rechts', () => {
    const [pair] = resolveOppositePins(lib('contact.no'), {
      position: { x: 0, y: 0 },
      rotation: 90_000,
      mirrored: false,
    });
    expect(pair?.first.position.x).toBeLessThan(pair?.second.position.x ?? 0);
    expect(pair?.first.connectionId).toBe('c2');
  });
});

describe('Lagefälle beim Einsetzen', () => {
  it('Leitung mit freien Enden wird in zwei Teile getrennt', () => {
    const b = bench();
    const id = line(b);
    click(b, 'contact.no', 4_000, 4_000);
    expect(geometry(b.state())).toEqual(
      [straight([4_000, 2_000], [4_000, 4_000]), straight([4_000, 5_200], [4_000, 8_000])].sort(),
    );
    expect(b.state().pageObjects.has(id)).toBe(true);
  });

  it('freies Ende am Anschluss: der Teil entfällt', () => {
    const b = bench();
    line(b, 4_000, 8_000);
    click(b, 'contact.no', 4_000, 4_000);
    expect(geometry(b.state())).toEqual([straight([4_000, 5_200], [4_000, 8_000])]);
  });

  it('Knick genau am Anschluss ist erlaubt', () => {
    const b = bench();
    const id = draw(b, atFree(2_000, 4_000), atFree(4_000, 8_000));
    must(b.editor.execute(setWireVertices(id, [{ x: 4_000, y: 4_000 }])));
    click(b, 'contact.no', 4_000, 4_000);
    expect(geometry(b.state())).toEqual(
      [straight([2_000, 4_000], [4_000, 4_000]), straight([4_000, 5_200], [4_000, 8_000])].sort(),
    );
  });

  it('Knoten am Anschluss: der Anschluss übernimmt die Leitungen, der Knoten entfällt', () => {
    const b = bench();
    const id = line(b);
    draw(b, onWire(id, 4_000, 4_000), atFree(6_000, 4_000));
    click(b, 'contact.no', 4_000, 4_000);
    expect([...b.state().pageObjects.values()].filter((o) => o.kind === 'junction')).toEqual([]);
    const pinned = wires(b.state()).filter((w) =>
      [w.from, w.to].some((e) => e.type === 'connection' && e.connectionId === 'c1'),
    );
    expect(pinned).toHaveLength(2);
  });

  it('Knoten zwischen den Anschlüssen: der Pol bleibt offen', () => {
    const b = bench();
    const id = line(b);
    draw(b, onWire(id, 4_000, 4_800), atFree(6_000, 4_800));
    const before = geometry(b.state());
    click(b, 'contact.no', 4_000, 4_000);
    expect(geometry(b.state())).toEqual(before);
  });

  it('fremder Anschluss und Verbinder am Anschluss: offen', () => {
    const b = bench();
    put(b, 'contact.no', 4_000, 2_800);
    const lower = put(b, 'contact.no', 4_000, 8_000);
    draw(b, atFree(4_000, 2_000), atPin(lower, 'c1'));
    const before = geometry(b.state());
    click(b, 'contact.no', 4_000, 4_000, { autoConnect: false });
    expect(geometry(b.state())).toEqual(before);
    const c = bench();
    line(c);
    connector(c, '24V', 4_000, 4_000, 'down');
    const unchanged = geometry(c.state());
    click(c, 'contact.no', 4_000, 4_000, { autoConnect: false });
    expect(geometry(c.state())).toEqual(unchanged);
  });

  it('waagerecht und gespiegelt', () => {
    const b = bench();
    draw(b, atFree(2_000, 4_000), atFree(8_000, 4_000));
    click(b, 'contact.no', 4_000, 4_000, { rotation: 270_000 });
    expect(geometry(b.state())).toEqual(
      [straight([2_000, 4_000], [4_000, 4_000]), straight([5_200, 4_000], [8_000, 4_000])].sort(),
    );
    const c = bench();
    line(c);
    click(c, 'contact.no', 4_000, 4_000, { mirrored: true });
    expect(wires(c.state())).toHaveLength(2);
  });

  it('mehrpolig: Pole ohne Leitung bleiben offen', () => {
    const b = bench();
    line(b);
    draw(b, atFree(5_600, 2_000), atFree(5_600, 8_000));
    click(b, 'contactor.main.3p', 4_000, 4_000);
    expect(wires(b.state())).toHaveLength(4);
  });

  it('zwei Symbole in einer Leitung in einem Schritt', () => {
    const b = bench();
    line(b);
    const first = put(b, 'contact.no', 4_000, 3_000);
    const second = put(b, 'contact.no', 4_000, 6_000);
    must(
      b.editor.execute(
        wirePlacedObjects({
          objectIds: [second.id, first.id],
          insertIntoWires: true,
          autoConnect: false,
        }),
      ),
    );
    expect(geometry(b.state())).toEqual(
      [
        straight([4_000, 2_000], [4_000, 3_000]),
        straight([4_000, 4_200], [4_000, 6_000]),
        straight([4_000, 7_200], [4_000, 8_000]),
      ].sort(),
    );
  });

  it('gesperrter oder unsichtbarer Layer: nichts wird getrennt', () => {
    for (const patch of [{ locked: true }, { visible: false }]) {
      const b = bench();
      const layerId = BuiltinIds.layers.graphics;
      const id = line(b);
      must(b.editor.execute(updateObjects([{ id, patch: { layerId } }])));
      must(b.editor.execute(updateLayer(layerId, patch)));
      const symbol = put(b, 'contact.no', 4_000, 4_000);
      const revision = b.state().revision;
      must(
        b.editor.execute(
          wirePlacedObjects({
            objectIds: [symbol.id],
            insertIntoWires: true,
            autoConnect: false,
          }),
        ),
      );
      expect(b.state().revision).toBe(revision);
    }
  });

  it('Symbol mit Leitung wird übergangen', () => {
    const b = bench();
    const symbol = put(b, 'contact.no', 4_000, 4_000);
    draw(b, atPin(symbol, 'c1'), atFree(4_000, 2_000));
    draw(b, atFree(2_000, 9_000), atFree(8_000, 9_000));
    const revision = b.state().revision;
    must(
      b.editor.execute(
        wirePlacedObjects({ objectIds: [symbol.id], insertIntoWires: true, autoConnect: true }),
      ),
    );
    expect(b.state().revision).toBe(revision);
  });
});

describe('Verbinden: nichts dazwischen', () => {
  const pair = (between: (b: Bench) => void): number => {
    const b = bench();
    put(b, 'contact.no', 4_000, 2_000);
    between(b);
    const before = wires(b.state()).length;
    click(b, 'contact.no', 4_000, 8_000);
    return wires(b.state()).length - before;
  };

  it('freie fluchtende Anschlüsse werden verbunden', () => {
    expect(pair(() => undefined)).toBe(1);
  });
  it('kreuzende Leitung, Symbol, Verbinder und Knoten verhindern es', () => {
    expect(pair((b) => draw(b, atFree(3_000, 6_000), atFree(5_000, 6_000)))).toBe(0);
    expect(pair((b) => put(b, 'push.no', 4_200, 5_000))).toBe(0);
    expect(pair((b) => connector(b, '24V', 4_000, 6_000, 'left'))).toBe(0);
  });
  it('belegter Anschluss bleibt wie er ist', () => {
    expect(
      pair((b) => {
        const first = { id: [...b.state().pageObjects.keys()][0] ?? '' };
        draw(b, atPin(first, 'c2'), atFree(6_000, 3_200));
      }),
    ).toBe(0);
  });
  it('Unterbrechungsstelle wird angeschlossen, gleich welches Teil zuerst kommt', () => {
    const b = bench();
    put(b, 'contact.no', 4_000, 2_000);
    continuation(b, 'A', 4_000, 6_000, 'up', true);
    expect(wires(b.state())).toHaveLength(1);
  });
  it('Potenzialverbinder an Potenzialverbinder desselben Potenzials', () => {
    const b = bench();
    const top = connector(b, '24V', 4_000, 2_000, 'down');
    const bottom = connector(b, '24V', 4_000, 6_000, 'up', { auto: true });
    expect(geometry(b.state())).toEqual([straight([4_000, 2_000], [4_000, 6_000])]);
    expect([top, bottom]).toHaveLength(2);
    expect(atConnector(top).type).toBe('connector');
  });
});

describe('Potenziale: nie zwei automatisch in einem Netz', () => {
  const single = (b: Bench): void => {
    for (const net of computeConnectivity(b.state()).nets) {
      expect(new Set([...net.potentialIds, ...net.propagatedPotentialIds]).size).toBeLessThan(2);
    }
  };

  it('hinter Sicherung und Kontakt', () => {
    const b = bench();
    connector(b, '24V', 4_000, 2_000, 'down');
    click(b, 'fuse.1p', 4_000, 3_000);
    click(b, 'contact.no', 4_000, 5_000);
    connector(b, '0V', 4_000, 8_000, 'up', { auto: true });
    expect(wires(b.state())).toHaveLength(2);
    single(b);
  });

  it('Kontakt, der in ein anderes Potenzial speist, in beliebiger Reihenfolge', () => {
    const b = bench();
    connector(b, '0V', 4_000, 8_000, 'up');
    click(b, 'contact.no', 4_000, 5_000);
    connector(b, '24V', 4_000, 2_000, 'down', { auto: true });
    expect(wires(b.state())).toHaveLength(1);
  });

  it('über eine Unterbrechungsstelle von anderer Seite und über eine Klemme', () => {
    const b = bench();
    const source = connector(b, '24V', 10_000, 2_000, 'down');
    const link = continuation(b, 'Q', 10_000, 4_000, 'up');
    draw(b, atConnector(source), atConnector(link));
    continuation(b, 'Q', 4_000, 2_000, 'down', true);
    connector(b, '0V', 4_000, 8_000, 'up', { auto: true });
    expect(wires(b.state())).toHaveLength(1);
    const c = bench();
    connector(c, '24V', 4_000, 2_000, 'down');
    click(c, 'terminal', 4_000, 4_000);
    connector(c, '0V', 4_000, 8_000, 'up', { auto: true });
    expect(wires(c.state())).toHaveLength(1);
    single(c);
  });

  it('über eine Unterbrechungsstelle auf einer anderen Seite, auch beim Einsetzen', () => {
    const b = bench();
    must(b.editor.execute(createPage({ title: 'Zwei' })));
    const second = [...b.state().pages.keys()].find((id) => id !== b.pageId) ?? '';
    const other: Bench = { ...b, pageId: second };
    const source = connector(other, '24V', 4_000, 2_000, 'down');
    const link = continuation(other, 'Q', 4_000, 4_000, 'up');
    draw(other, atConnector(source), atConnector(link));
    continuation(b, 'Q', 4_000, 2_000, 'down');
    connector(b, '0V', 4_000, 8_000, 'up', { auto: true });
    expect(wires(b.state())).toHaveLength(1);
    single(b);
  });

  it('noch nicht angelegtes Potenzial in der Vorschau', () => {
    const b = bench();
    connector(b, '24V', 4_000, 2_000, 'down');
    const lookup = createStatePlacementWiringLookup(b.state());
    const part = (potential: string): PlacementPart => ({
      kind: 'potentialConnector',
      ref: 'preview',
      position: { x: 4_000, y: 8_000 },
      direction: 'up',
      potential,
    });
    const plan = (potential: string) =>
      planPlacementWiring(lookup, {
        pageId: b.pageId,
        parts: [part(potential)],
        options: { insertIntoWires: true, autoConnect: true },
      });
    expect(plan('new:0V').connections).toEqual([]);
    const id = [...b.state().potentials.keys()][0] ?? '';
    expect(plan(id).connections).toHaveLength(1);
  });

  it('dreipolig: nur gleiche Leiter werden verbunden', () => {
    const b = bench();
    connector(b, 'L1', 4_000, 2_000, 'down');
    connector(b, 'L2', 4_800, 2_000, 'down');
    connector(b, 'L3', 5_600, 2_000, 'down');
    connector(b, 'L1', 4_000, 8_000, 'up');
    connector(b, 'L3', 4_800, 8_000, 'up');
    connector(b, 'L3', 5_600, 8_000, 'up');
    click(b, 'contactor.main.3p', 4_000, 4_000);
    // oben alle drei, unten L1 und L3; L2 gegen L3 bleibt offen
    expect(wires(b.state())).toHaveLength(5);
    single(b);
  });
});
