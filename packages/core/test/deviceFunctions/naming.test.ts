import { describe, expect, it } from 'vitest';
import {
  assignDevice,
  copyToClipboard,
  createMacro,
  deleteObjects,
  duplicateObjects,
  duplicatePage,
  getDeviceStock,
  insertMacro,
  pasteObjects,
  placeSymbol,
  type EntityId,
  type SymbolInstanceObject,
} from '../../src/index';
import { builtinLibraries } from '../../../symbols/src/index';
import { def, must } from '../helpers';
import { place, symbolInstances } from '../m2helpers';
import { bench, created, lib, type Bench } from '../wiring/placementHelpers';
import {
  CO,
  NC,
  NO,
  article,
  assign,
  coil,
  deviceOf,
  drop,
  fn,
  joined,
  main,
  namesOf,
  rename,
} from './support';

/** Schütz -K1 mit Spule, drei Hauptkontakten, 13/14, 21/22 und Block 53/54, 61/62. */
function contactor() {
  const b = bench('name');
  const k1 = deviceOf(drop(b, 'coil.contactor'));
  assign(b, k1, article('S', [coil(), main('1/2 3/4 5/6'), ...NO('13/14'), ...NC('21/22')]));
  assign(b, k1, article('B', [...NO('53/54'), ...NC('61/62')]));
  return { b, k1 };
}
const placed = (b: Bench, key: string, device?: EntityId): string =>
  namesOf(b, drop(b, key, device).id);

/** Führt `run` aus und liefert die Namen der neuen Symbole. */
const added = (b: Bench, run: () => void): string[] =>
  created(b, run)
    .filter((id) => b.state().pageObjects.get(id)?.kind === 'symbol')
    .map((id) => namesOf(b, id));

describe('Platzieren', () => {
  it('nimmt freie Pole in der Reihenfolge des Vorrats, danach zählt M13 weiter', () => {
    const { b, k1 } = contactor();
    expect(placed(b, 'contactor.main.3p', k1)).toBe('1/2/3/4/5/6');
    expect(placed(b, 'contact.no', k1)).toBe('13/14');
    expect(placed(b, 'contact.no', k1)).toBe('53/54');
    // Vorrat leer: 1, 2, 5 und 6 sind gezeichnet oder am Artikel vergeben.
    expect(placed(b, 'contact.no', k1)).toBe('33/34');
    expect(placed(b, 'contact.nc', k1)).toBe('21/22');
    expect(placed(b, 'contact.nc', k1)).toBe('61/62');
    expect(placed(b, 'contact.nc', k1)).toBe('41/42');
  });

  it('die Reihenfolge des Artikels gilt, nicht die Vorgabe des Symbols', () => {
    const b = bench('order');
    const s1 = deviceOf(drop(b, 'lamp'));
    assign(b, s1, article('N', NC('11/12 21/22')));
    expect([placed(b, 'contact.nc', s1), placed(b, 'contact.nc', s1)]).toEqual(['11/12', '21/22']);
  });

  it('ein Pol, den ein Kontakt falscher Art belegt, wird nicht vergeben', () => {
    const { b, k1 } = contactor();
    const nc = drop(b, 'contact.nc', k1);
    rename(b, nc.id, '13/14');
    expect(placed(b, 'contact.no', k1)).toBe('53/54');
  });

  it('gewählte Pole gehen vor, wenn sie frei sind und passen', () => {
    const { b, k1 } = contactor();
    const key = (names: string) =>
      def(getDeviceStock(b.state(), k1)?.poles.find((p) => joined(p) === names)).key;
    const drag = (symbol: string, preferredFunctions: string[]): string =>
      def(
        added(b, () => {
          must(
            b.editor.execute(
              placeSymbol(
                place(
                  b.pageId,
                  lib(symbol),
                  { type: 'existing', deviceId: k1 },
                  { preferredFunctions },
                ),
              ),
            ),
          );
        })[0],
      );
    expect(drag('contact.no', [key('53/54')])).toBe('53/54');
    expect(drag('contact.no', [key('53/54')])).toBe('13/14');
    expect(drag('contact.nc', [key('A1/A2'), 'veraltet'])).toBe('21/22');
    expect(drag('contact.power.no', [key('5/6')])).toBe('5/6');
    // 5/6 ist weg, also hat keine Funktion mehr drei freie Hauptkontakte.
    expect(drag('contactor.main.3p', [key('1/2')])).toBe('1/2/3/4/5/6');
    expect(drag('contactor.main.2p', [key('3/4')])).toBe('1/2/3/4');
  });

  it('mehrpolig: alle Pole aus einer Funktion, sonst keiner', () => {
    const b = bench('multi');
    const k1 = deviceOf(drop(b, 'coil.contactor'));
    assign(b, k1, article('M', [main('L1/T1 L2/T2'), main('R1/U1 R2/U2 R3/U3')]));
    expect(placed(b, 'contactor.main.3p', k1)).toBe('R1/U1/R2/U2/R3/U3');
    expect(placed(b, 'contactor.main.3p', k1)).toBe('1/2/3/4/5/6');
    expect(placed(b, 'contact.power.no', k1)).toBe('L1/T1');
    expect(placed(b, 'contactor.main.2p', k1)).toBe('1/2/3/4');
  });

  it('Doppeltaster: Pole einzeln, der leere zählt weiter', () => {
    const b = bench('double');
    const s1 = deviceOf(drop(b, 'lamp'));
    assign(b, s1, article('T', NO('13/14')));
    // Symbol: 21/22 und 13/14. Der Schließer kommt vom Artikel, der Öffner behält seine freie Ziffer.
    expect(placed(b, 'push.double', s1)).toBe('21/22/13/14');
    expect(placed(b, 'push.double', s1)).toBe('31/32/43/44');
  });

  it('Stufen: eigene Funktionsart vor gleichwertiger, Wechsler zuletzt', () => {
    const b = bench('levels');
    const s1 = deviceOf(drop(b, 'lamp'));
    assign(b, s1, article('X', [...CO('11/12/14'), ...NO('23/24'), fn('pushbuttonNO', '33/34')]));
    expect(Array.from({ length: 3 }, () => placed(b, 'push.no', s1))).toEqual([
      '33/34',
      '23/24',
      '11/14',
    ]);
    // Die andere Hälfte des Wechslers bekommt niemand von selbst.
    expect(placed(b, 'contact.nc', s1)).toBe('41/42');
  });

  it('doppelte Namen kommen zuletzt', () => {
    const b = bench('dup');
    const k1 = deviceOf(drop(b, 'coil.contactor'));
    assign(b, k1, article('B', NO('53/54 63/64')), { quantity: 2000 });
    expect(Array.from({ length: 5 }, () => placed(b, 'contact.no', k1))).toEqual([
      '53/54',
      '63/64',
      '53/54',
      '63/64',
      '13/14',
    ]);
  });

  it('Symbole ohne Kontakte: Namen vom Artikel, wenn die Zahl der Anschlüsse stimmt', () => {
    const b = bench('aux');
    const k1 = deviceOf(drop(b, 'contact.no'));
    assign(
      b,
      k1,
      article('G', [
        coil('A1/A3', 'relayCoil'),
        fn('lamp', 'X3/X4'),
        fn('powerSupply', 'L/N/PE/+/-'),
      ]),
    );
    expect(placed(b, 'coil.contactor', k1)).toBe('A1/A3');
    expect(placed(b, 'coil.contactor', k1)).toBe('A1/A2');
    expect(placed(b, 'lamp', k1)).toBe('X3/X4');
    expect(placed(b, 'psu.1ph', k1)).toBe('L/N/+/-');
  });

  it('Zeitkontakte heißen, wie der Artikel sie nennt', () => {
    const b = bench('timer');
    const k1 = deviceOf(drop(b, 'coil.timer.ondelay'));
    assign(b, k1, article('Z', [fn('contactNOOnDelay', '17/18'), ...CO('25/26/28')]));
    expect(placed(b, 'contact.no', k1)).toBe('33/34');
    expect(placed(b, 'contact.no.ondelay', k1)).toBe('17/18');
    expect(placed(b, 'contact.nc.ondelay', k1)).toBe('25/26');
  });

  it('ohne Vorrat zählt M13, auch mit Artikel ohne Angabe', () => {
    const b = bench('none');
    const k1 = deviceOf(drop(b, 'coil.contactor'));
    assign(b, k1, article('OHNE'));
    expect([placed(b, 'contact.no', k1), placed(b, 'contact.no', k1)]).toEqual(['13/14', '23/24']);
  });
});

describe('Zuordnen', () => {
  const join = (b: Bench, ids: readonly EntityId[], deviceId: EntityId): string[] => {
    must(b.editor.execute(assignDevice(ids, { type: 'existing', deviceId })));
    return ids.map((id) => namesOf(b, id));
  };

  it('frei: Name bleibt; belegt: nächster freier; von Hand: bleibt', () => {
    const { b, k1 } = contactor();
    const free = drop(b, 'contact.no');
    rename(b, free.id, '53/54');
    expect(join(b, [free.id], k1)).toEqual(['53/54']);
    const taken = drop(b, 'contact.no');
    rename(b, taken.id, '53/54');
    expect(join(b, [taken.id], k1)).toEqual(['13/14']);
    const byHand = drop(b, 'contact.no');
    rename(b, byHand.id, 'NO1/COM1');
    expect(join(b, [byHand.id], k1)).toEqual(['NO1/COM1']);
  });

  it('die Vorgabe des Symbols zählt als mitgebracht', () => {
    const b = bench('brought');
    const k1 = deviceOf(drop(b, 'coil.contactor'));
    assign(b, k1, article('V', NO('33/34 13/14')));
    expect(join(b, [drop(b, 'contact.no').id], k1)).toEqual(['13/14']);
  });

  it('mehrere in einem Schritt: mitgebrachte Namen in Zeichenreihenfolge', () => {
    const { b, k1 } = contactor();
    const right = drop(b, 'contact.no', undefined, { x: 90_000 });
    const left = drop(b, 'contact.no', undefined, { x: 80_000 });
    expect(join(b, [right.id, left.id], k1)).toEqual(['53/54', '13/14']);
  });

  it('mitgebrachte Namen einer Wechslerhälfte passen neben die belegte andere', () => {
    const b = bench('half');
    const k1 = deviceOf(drop(b, 'coil.contactor'));
    assign(b, k1, article('R', CO('11/12/14')));
    const nc = drop(b, 'contact.nc');
    rename(b, nc.id, '11/12');
    const no = drop(b, 'contact.no');
    rename(b, no.id, '11/14');
    expect(join(b, [nc.id], k1)).toEqual(['11/12']);
    expect(join(b, [no.id], k1)).toEqual(['11/14']);
  });
});

describe('Einfügen, Makro, Seite duplizieren', () => {
  const contact = (b: Bench, k1: EntityId): SymbolInstanceObject => drop(b, 'contact.no', k1);

  it('Einfügen mit beibehaltenem Kennzeichen und Duplizieren', () => {
    const { b, k1 } = contactor();
    const first = contact(b, k1);
    const payload = copyToClipboard(b.state(), [first.id], 'p1');
    const paste = (designation: 'keep' | 'renumber') =>
      added(b, () => {
        must(
          b.editor.execute(
            pasteObjects(payload, {
              targetPageId: b.pageId,
              position: { x: 4000, y: 9000 },
              designation,
              projectId: 'p1',
            }),
          ),
        );
      });
    expect(paste('keep')).toEqual(['53/54']);
    expect(
      added(b, () => {
        must(
          b.editor.execute(
            duplicateObjects([first.id], { x: 0, y: 2000 }, { designation: 'keep' }),
          ),
        );
      }),
    ).toEqual(['33/34']);
    // Neues Gerät: Namen und Artikel der Vorlage.
    expect(paste('renumber')).toEqual(['13/14']);
    // Ausgeschnitten ist der Name wieder frei.
    must(b.editor.execute(deleteObjects([first.id])));
    expect(paste('keep')).toEqual(['13/14']);
  });

  it('Einfügen behält einen Namen von Hand', () => {
    const { b, k1 } = contactor();
    const first = contact(b, k1);
    rename(b, first.id, '13/14a');
    expect(
      added(b, () => {
        must(
          b.editor.execute(
            duplicateObjects([first.id], { x: 0, y: 2000 }, { designation: 'keep' }),
          ),
        );
      }),
    ).toEqual(['13/14a']);
  });

  it('Makro an ein vorhandenes Gerät: frei, belegt, von Hand', () => {
    const { b, k1 } = contactor();
    const first = contact(b, k1);
    const insert = (): string[] => {
      const { macro } = must(
        createMacro(b.state(), [first.id], {
          id: '00000000-0000-4000-8000-0000000014c1',
          name: 'Kontakt',
          description: '',
          category: '',
          keywords: [],
          placeholders: [],
          valueSets: [],
        }),
      );
      return added(b, () => {
        must(
          b.editor.execute(
            insertMacro(macro, {
              targetPageId: b.pageId,
              position: { x: 4000, y: 12_000 },
              values: {},
              builtinLibraries,
              deviceTargets: { [def(macro.content.devices[0]).id]: k1 },
            }),
          ),
        );
      });
    };
    expect(insert()).toEqual(['53/54']);
    expect(insert()).toEqual(['33/34']);
    rename(b, first.id, 'R1/R2');
    expect(insert()).toEqual(['R1/R2']);
  });

  it('Seite duplizieren: Kopien bekommen freie Pole, die Spule behält ihren Namen', () => {
    const { b, k1 } = contactor();
    contact(b, k1);
    drop(b, 'contact.nc', k1);
    const custom = drop(b, 'contact.nc', k1);
    rename(b, custom.id, 'N1/N2');
    const before = symbolInstances(b.state()).map((i) => [i.id, namesOf(b, i.id)]);
    expect(
      added(b, () => {
        must(b.editor.execute(duplicatePage(b.pageId)));
      }).sort(),
    ).toEqual(['53/54', '61/62', 'A1/A2', 'N1/N2']);
    // Gezeichnetes behält seinen Namen.
    for (const [id, names] of before) expect(namesOf(b, def(id))).toBe(names);
  });
});

describe('Gezeichnetes', () => {
  it('ändert sich beim Zuordnen eines Artikels nicht', () => {
    const b = bench('still');
    const k1 = deviceOf(drop(b, 'coil.contactor'));
    const id = drop(b, 'contact.no', k1).id;
    const before = b.state().pageObjects;
    assign(b, k1, article('S', [coil(), ...NO('43/44')]));
    expect(b.state().pageObjects).toBe(before);
    expect(namesOf(b, id)).toBe('13/14');
  });
});
