import { describe, expect, it } from 'vitest';
import {
  checkCloseWires,
  computeConnectivity,
  copyToClipboard,
  createPage,
  deleteAndCloseWires,
  deleteObjects,
  findWiringNotices,
  pasteObjects,
  sequenceCommands,
  updateSettings,
  updateWires,
  wirePlacedObjects,
  wirePoints,
  createStatePlacementWiringLookup,
} from '../../src/index';
import { must } from '../helpers';
import {
  bridgedTerminals,
  newFeeder,
  reversingStarter,
  shortedConductors,
  starDelta,
} from './circuits';
import {
  atConnector,
  atPin,
  bench,
  click,
  connector,
  continuation,
  draw,
  duplicateFindings,
  mixedNets,
  netlist,
  put,
  wires,
} from './placementHelpers';
import type { Bench } from './placementHelpers';

/** Regressionen aus dem zweiten Gang von `docs/reviews/M13-review.md`. */

describe('K3: Leistenbrücke ohne Leitung', () => {
  it.each(['terminal.double', 'contactor.main.2p'])(
    '%s zwischen 24V/0V und zwei gebrückten Klemmen',
    (key) => {
      const b = bench();
      connector(b, '24V', 4_000, 1_000, 'down');
      connector(b, '0V', 4_800, 1_000, 'down');
      bridgedTerminals(b, 4_000, 7_000);
      click(b, key, 4_000, 4_000);
      expect(mixedNets(b.state())).toEqual([]);
      expect(shortedConductors(b.state())).toBe(0);
      expect(wires(b.state()).length).toBeGreaterThan(0);
    },
  );
});

describe('W4: Wende- und Stern-Dreieck-Schaltung sperren nicht das Projekt', () => {
  it('neuer Motorabgang ohne Schaltung daneben: 9 Leitungen', () => {
    expect(newFeeder(bench(), 20_000)).toBe(9);
  });

  it.each([
    ['Wendeschaltung', reversingStarter],
    ['Stern-Dreieck', starDelta],
  ])('neben %s ebenfalls 9 Leitungen', (_name, build) => {
    const b = bench();
    build(b);
    const before = mixedNets(b.state());
    expect(newFeeder(b, 20_000)).toBe(9);
    // Der neue Abgang bringt nichts zusammen, was vorher getrennt war.
    expect(mixedNets(b.state())).toEqual(before);
  });

  it('dreipolige Sicherung vor der Wendeschaltung: einsetzen, löschen und schließen', () => {
    const b = bench();
    reversingStarter(b);
    const before = netlist(b.state());
    const fuse = click(b, 'fuse.3p', 4_000, 1_400);
    expect(wires(b.state()).length).toBe(15);
    expect(checkCloseWires(b.state(), [fuse.id]).ok).toBe(true);
    must(b.editor.execute(deleteAndCloseWires([fuse.id])));
    expect(netlist(b.state())).toContain('"name": "L1"');
    expect(wires(b.state())).toHaveLength(12);
    expect(netlist(b.state()).length).toBeLessThanOrEqual(before.length + 2_000);
  });

  /** Ein Anschluss am Netz L1 und darunter einer am Motornetz W, in derselben Flucht. */
  function bypassScene(): Bench {
    const b = bench();
    const { motor } = reversingStarter(b);
    const above = put(b, 'terminal', 14_000, 2_000);
    const below = put(b, 'terminal', 14_000, 8_000);
    const lines = [...b.state().pageObjects.values()].filter(
      (o) => o.kind === 'potentialConnector',
    );
    draw(b, atConnector(lines[0]?.id ?? ''), atPin(above, 'c1'));
    draw(b, atPin(motor, 'c3'), atPin(below, 'c2'));
    return b;
  }

  it.each(['terminal', 'contact.no', 'fuse.1p'])(
    'kein Weg am Schaltglied vorbei: %s zwischen Netz L1 und Motornetz W',
    (key) => {
      const b = bypassScene();
      const count = wires(b.state()).length;
      click(b, key, 14_000, 5_000);
      // Höchstens eine Seite wird angeschlossen.
      expect(wires(b.state()).length).toBe(count + 1);
    },
  );

  it('L1 und L3 in Flucht werden auch neben der Wendeschaltung nicht verbunden', () => {
    const b = bench();
    reversingStarter(b);
    const count = wires(b.state()).length;
    connector(b, 'L1', 20_000, 1_000, 'down', { auto: true });
    connector(b, 'L3', 20_000, 9_000, 'up', { auto: true });
    expect(wires(b.state())).toHaveLength(count);
  });
});

describe('W5: Einfügen bringt Verbindungen mit', () => {
  it('die Teilrechnung behält die Nummer wie die volle', () => {
    for (const full of [false, true]) {
      const b = bench();
      const { wires: settings } = b.state().settings;
      must(
        b.editor.execute(
          updateSettings({
            wires: { ...settings, numbering: { ...settings.numbering, numberOnDraw: true } },
          }),
        ),
      );
      // Vorhanden: eine Leitung von Q nach R.
      const top = continuation(b, 'Q', 4_000, 1_000, 'down');
      const bottom = continuation(b, 'R', 4_000, 9_000, 'up');
      const old = draw(b, atConnector(top), atConnector(bottom));
      must(b.editor.execute(updateWires([old], { attributes: { number: '5' } })));
      // Vorlage auf Seite 2: Verbindung Q–R und ein freier Kontakt daneben.
      must(b.editor.execute(createPage({ title: 'Vorlage' })));
      const second = [...b.state().pages.keys()].find((id) => id !== b.pageId) ?? '';
      const other: Bench = { ...b, pageId: second };
      const q = continuation(other, 'Q', 8_000, 1_000, 'down');
      const r = continuation(other, 'R', 8_000, 9_000, 'up');
      const link = draw(other, atConnector(q), atConnector(r));
      const contact = put(other, 'contact.no', 4_000, 4_000);
      const payload = copyToClipboard(b.state(), [q, r, link, contact.id], 'p', {});
      must(b.editor.execute(deleteObjects([q, r, link, contact.id])));
      const before = b.state();
      const lookup = createStatePlacementWiringLookup(before);
      const paste = pasteObjects(payload, {
        targetPageId: b.pageId,
        position: payload.anchor,
        designation: 'renumber',
        projectId: 'p',
      });
      const command = sequenceCommands('t', paste, (state) =>
        wirePlacedObjects(
          {
            objectIds: [...state.pageObjects.values()]
              .filter((o) => !before.pageObjects.has(o.id) && o.kind !== 'wire')
              .map((o) => o.id),
            insertIntoWires: true,
            autoConnect: false,
            lookup,
          },
          { full },
        ),
      );
      const changes = must(b.editor.execute(command));
      expect(computeConnectivity(b.state()).nets.length, String(full)).toBeLessThanOrEqual(3);
      expect(findWiringNotices(before, changes)).toEqual([]);
      // Beide Teile der alten Leitung bleiben im selben Netz und behalten die Nummer.
      const parts = wires(b.state()).filter((w) =>
        wirePoints(b.state(), w).every((p) => p.x === 4_000),
      );
      expect(
        parts.map((w) => w.attributes.number),
        String(full),
      ).toEqual(['5', '5']);
      expect(duplicateFindings(b.state())).toEqual([]);
    }
  });
});
