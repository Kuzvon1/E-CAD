import { describe, expect, it } from 'vitest';
import {
  addCores,
  createCable,
  findWiringNotices,
  numberWires,
  placeCableDefinition,
  setWireCore,
  updateSettings,
  updateWires,
  wirePoints,
} from '../../src/index';
import type { ChangeSet, WireObject } from '../../src/index';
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
  duplicateFindings,
  onWire,
  placeCommand,
  put,
  wired,
  wires,
} from './placementHelpers';
import type { Bench } from './placementHelpers';

/** Senkrechte Leitung bei x = 4000 zwischen zwei Spulen oben und unten. */
function strand(b: Bench): string {
  const top = put(b, 'coil.contactor', 4_000, 800);
  const bottom = put(b, 'coil.contactor', 4_000, 9_000);
  return draw(b, atPin(top, 'c2'), atPin(bottom, 'c1'));
}

const numbering = (b: Bench, patch: { mode?: 'perNet' | 'perWire'; numberOnDraw?: boolean }) => {
  const { wires: settings } = b.state().settings;
  must(
    b.editor.execute(
      updateSettings({ wires: { ...settings, numbering: { ...settings.numbering, ...patch } } }),
    ),
  );
};

const number = (b: Bench, id: string, value: string): void => {
  must(b.editor.execute(updateWires([id], { attributes: { number: value } })));
};

const numbers = (b: Bench): string[] =>
  wires(b.state())
    .map((w) => w.attributes.number)
    .sort();

/** Einsetzen als ein Schritt; liefert die Änderung. */
function insert(b: Bench, key = 'contact.no', x = 4_000, y = 4_000): ChangeSet {
  const command = wired(placeCommand(b, key, x, y), { autoConnect: false });
  return must(b.editor.execute(command));
}

describe('Einsetzen: Attribute und Nummern', () => {
  it('Querschnitt, Farbe und Layer gelten beiderseits, die Lage der Nummer nur am ersten Teil', () => {
    const b = bench();
    const id = strand(b);
    must(
      b.editor.execute(
        updateWires([id], {
          attributes: { crossSection: 150, color: 'BU' },
          label: { offset: { x: 500, y: 0 }, visible: true },
        }),
      ),
    );
    insert(b);
    const [first, second] = wires(b.state()).sort((a) => (a.id === id ? -1 : 1));
    for (const w of [first, second]) {
      expect(w?.attributes).toMatchObject({ crossSection: 150, color: 'BU' });
    }
    expect(first?.label?.offset).toEqual({ x: 500, y: 0 });
    expect(second?.label).toBeNull();
  });

  it('perNet: die Nummer behält nur ein Netz, Hinweis mit Anzahl', () => {
    const b = bench();
    number(b, strand(b), '7');
    const before = b.state();
    const changes = insert(b);
    expect(numbers(b)).toEqual(['', '7']);
    expect(findWiringNotices(before, changes)).toEqual([{ kind: 'numberCleared', count: 1 }]);
    expect(duplicateFindings(b.state())).toEqual([]);
  });

  it('perNet: eine Leitung auf der abgetrennten Seite verliert die Nummer mit, auch handvergebene', () => {
    const b = bench();
    const id = strand(b);
    const lamp = put(b, 'lamp', 6_000, 7_000);
    const branch = draw(b, onWire(id, 4_000, 6_000), atPin(lamp, 'c1'));
    for (const w of wires(b.state())) number(b, w.id, '7');
    insert(b, 'contact.no', 4_000, 3_000);
    const kept = wires(b.state()).filter((w) => w.attributes.number === '7');
    // Unterhalb liegen drei Leitungen: sie haben die Mehrheit.
    expect(kept).toHaveLength(3);
    expect(kept.map((w) => w.id)).toContain(branch);
    expect(duplicateFindings(b.state())).toEqual([]);
  });

  it('perNet: das gleichnamige Potenzial behält die Nummer', () => {
    const b = bench();
    const top = connector(b, '24V', 4_000, 800, 'down');
    const coil = put(b, 'coil.contactor', 4_000, 9_000);
    const id = draw(b, atConnector(top), atPin(coil, 'c1'));
    number(b, id, '24V');
    insert(b);
    const kept = wires(b.state()).find((w) => w.attributes.number === '24V');
    expect(kept?.from.type).toBe('connector');
    expect(numbers(b)).toEqual(['', '24V']);
  });

  it('perNet: noch ein Netz (Klemme, Ringverbindung) behält die Nummer überall', () => {
    const b = bench();
    number(b, strand(b), '7');
    insert(b, 'terminal');
    expect(numbers(b)).toEqual(['7', '7']);
    const c = bench();
    const source = connector(c, '24V', 4_000, 800, 'down');
    const sink = connector(c, '24V', 4_000, 9_000, 'up');
    number(c, draw(c, atConnector(source), atConnector(sink)), '24V');
    insert(c);
    expect(numbers(c)).toEqual(['24V', '24V']);
  });

  it('perNet: auch eine Leitung auf anderer Seite der abgetrennten Hälfte verliert die Nummer', () => {
    const b = bench();
    const id = strand(b);
    const up = continuation(b, 'Q', 6_000, 2_400, 'left');
    draw(b, onWire(id, 4_000, 2_400), atConnector(up));
    const far = continuation(b, 'Q', 12_000, 2_000, 'down');
    const lamp = put(b, 'lamp', 12_000, 4_000);
    const remote = draw(b, atConnector(far), atPin(lamp, 'c1'));
    // Unterhalb zwei Abzweige: dort liegt die Mehrheit.
    for (const y of [6_000, 7_400]) {
      const strandPart = wires(b.state()).find((w) => {
        const [p, q] = [wirePoints(b.state(), w)[0], wirePoints(b.state(), w).at(-1)];
        return p?.x === 4_000 && q?.x === 4_000 && Math.min(p.y, q.y) < y && Math.max(p.y, q.y) > y;
      });
      const side = put(b, 'lamp', 6_000 + y, y + 800);
      draw(b, onWire(strandPart?.id ?? '', 4_000, y), atPin(side, 'c1'));
    }
    for (const w of wires(b.state())) number(b, w.id, '7');
    insert(b, 'contact.no', 4_000, 3_000);
    expect(numbers(b)).toEqual(['', '', '', '', '7', '7', '7', '7', '7']);
    expect((b.state().pageObjects.get(remote) as WireObject).attributes.number).toBe('');
    expect(duplicateFindings(b.state())).toEqual([]);
  });

  it('perWire: nur der erste Teil behält die Nummer', () => {
    const b = bench();
    numbering(b, { mode: 'perWire' });
    const id = strand(b);
    number(b, id, '7');
    insert(b, 'terminal');
    expect((b.state().pageObjects.get(id) as WireObject).attributes.number).toBe('7');
    expect(numbers(b)).toEqual(['', '7']);
  });

  it('Nummerieren beim Zeichnen: die abgetrennte Seite bekommt im selben Schritt eine neue', () => {
    const b = bench();
    numbering(b, { numberOnDraw: true });
    strand(b);
    expect(numbers(b)).toEqual(['1']);
    insert(b);
    expect(numbers(b)).toEqual(['1', '2']);
    expect(duplicateFindings(b.state())).toEqual([]);
    must(b.editor.undo());
    expect(numbers(b)).toEqual(['1']);
  });

  it('bereits nummeriertes Projekt: nach dem Einsetzen nichts doppelt', () => {
    const b = bench();
    strand(b);
    must(b.editor.execute(numberWires({ scope: { type: 'project' }, overwrite: 'all' })));
    insert(b);
    expect(duplicateFindings(b.state())).toEqual([]);
  });
});

describe('Einsetzen: Kabeladern', () => {
  function cable(b: Bench): { cableId: string; cores: string[] } {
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
    return { cableId, cores: [...b.state().cableCores.keys()] };
  }
  const coreOf = (b: Bench): (string | undefined)[] => wires(b.state()).map((w) => w.cableCoreId);

  it('nur ein Teil trägt die Ader, ohne Kabellinie der erste', () => {
    const b = bench();
    const id = strand(b);
    const { cores } = cable(b);
    must(b.editor.execute(setWireCore(id, cores[0] ?? '')));
    const before = b.state();
    const changes = insert(b, 'terminal');
    expect((b.state().pageObjects.get(id) as WireObject).cableCoreId).toBe(cores[0]);
    expect(coreOf(b).filter((c) => c !== undefined)).toHaveLength(1);
    expect(findWiringNotices(before, changes)).toEqual([{ kind: 'coreReleased', count: 1 }]);
    expect(duplicateFindings(b.state())).toEqual([]);
  });

  it('der von der Kabellinie gekreuzte Teil behält die Ader', () => {
    const b = bench();
    const id = strand(b);
    const { cableId, cores } = cable(b);
    must(
      b.editor.execute(
        placeCableDefinition({
          pageId: b.pageId,
          start: { x: 3_000, y: 7_000 },
          end: { x: 5_000, y: 7_000 },
          cable: { type: 'existing', cableId },
          assignCrossedWires: true,
          strategy: 'byOrder',
        }),
      ),
    );
    insert(b);
    expect((b.state().pageObjects.get(id) as WireObject).cableCoreId).toBeUndefined();
    expect(coreOf(b).filter((c) => c === cores[0])).toHaveLength(1);
    expect(duplicateFindings(b.state())).toEqual([]);
  });

  it('Abzweig mit derselben Ader: nach dem Einsetzen nicht doppelt belegt', () => {
    const b = bench();
    const id = strand(b);
    const lamp = put(b, 'lamp', 6_000, 7_000);
    draw(b, onWire(id, 4_000, 6_000), atPin(lamp, 'c1'));
    const { cores } = cable(b);
    for (const w of wires(b.state())) must(b.editor.execute(setWireCore(w.id, cores[0] ?? '')));
    insert(b, 'contact.no', 4_000, 3_000);
    expect(duplicateFindings(b.state())).toEqual([]);
    expect(coreOf(b).filter((c) => c !== undefined).length).toBeGreaterThan(0);
  });

  it('Knoten am Anschluss aufgelöst: die Ader bleibt in genau einer Verbindung', () => {
    const b = bench();
    const id = strand(b);
    draw(b, onWire(id, 4_000, 3_000), atFree(7_000, 3_000));
    const { cores } = cable(b);
    for (const w of wires(b.state())) must(b.editor.execute(setWireCore(w.id, cores[0] ?? '')));
    insert(b, 'contact.no', 4_000, 3_000);
    expect(duplicateFindings(b.state())).toEqual([]);
  });

  it('click setzt ein Symbol auch ohne Leitung', () => {
    const b = bench();
    expect(click(b, 'contact.no', 4_000, 4_000).kind).toBe('symbol');
  });
});
