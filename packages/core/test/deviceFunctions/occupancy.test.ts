import { describe, expect, it } from 'vitest';
import {
  computeAllOccupancies,
  computeDeviceOccupancy,
  createPage,
  freeNamesForUnknown,
} from '../../src/index';
import { def, must } from '../helpers';
import { bench } from '../wiring/placementHelpers';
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
  occupancy,
  rename,
} from './support';

/** Schaltzeichen zuerst zeichnen (Namen wie angegeben), dann erst den Artikel zuordnen. */
function scene(symbols: readonly (readonly [key: string, names: string])[]) {
  const b = bench('occ');
  const k1 = deviceOf(drop(b, 'coil.contactor'));
  const ids = symbols.map(([key, names]) => {
    const o = drop(b, key, k1);
    rename(b, o.id, names);
    return o.id;
  });
  return { b, k1, ids };
}

describe('Belegung über Namen', () => {
  it('Schütz: Namen und Art stimmen, der Rest ist frei', () => {
    const { b, k1 } = scene([
      ['contactor.main.3p', '1/2/3/4/5/6'],
      ['contact.no', '13/14'],
    ]);
    assign(b, k1, article('S', [coil(), main('1/2 3/4 5/6'), ...NO('13/14'), ...NC('21/22')]));
    expect(occupancy(b, k1)).toEqual({
      drawn: ['A1/A2 matched', '1/2 matched', '3/4 matched', '5/6 matched', '13/14 matched'],
      free: ['21/22'],
    });
  });

  it('die Reihenfolge der Namen im Pol ist gleichgültig', () => {
    const { b, k1 } = scene([
      ['contact.no', '14/13'],
      ['contact.co', '21/24/22'],
    ]);
    assign(b, k1, article('S', [coil('A2/A1'), ...NO('13/14'), ...CO('21/22/24')]));
    expect(occupancy(b, k1).free).toEqual([]);
  });

  it('falsche Kontaktart belegt trotzdem; ein passender Kontakt gleichen Namens geht vor', () => {
    const { b, k1 } = scene([
      ['contact.nc', '13/14'],
      ['contact.no', '13/14'],
    ]);
    assign(b, k1, article('S', [coil(), ...NO('13/14 23/24')]));
    expect(occupancy(b, k1)).toEqual({
      drawn: ['A1/A2 matched', '13/14 repeated', '13/14 matched'],
      free: ['23/24'],
    });
    const alone = scene([['contact.nc', '13/14']]);
    assign(alone.b, alone.k1, article('S', [coil(), ...NO('13/14')]));
    expect(occupancy(alone.b, alone.k1)).toEqual({
      drawn: ['A1/A2 matched', '13/14 kindMismatch'],
      free: [],
    });
  });

  it('Wechslerhälften: Schließer und Öffner mit gemeinsamem Anschluss teilen sich einen Wechsler', () => {
    const both = scene([
      ['contact.no', '11/14'],
      ['contact.nc', '11/12'],
    ]);
    assign(both.b, both.k1, article('R', [coil(), ...CO('11/12/14 21/22/24')]));
    expect(occupancy(both.b, both.k1)).toEqual({
      drawn: ['A1/A2 matched', '11/14 matched', '11/12 matched'],
      free: ['21/22/24'],
    });
    // Eine Hälfte genügt, damit der Wechsler nicht mehr frei ist; ein zweites Mal geht sie nicht.
    const twice = scene([
      ['contact.no', '11/14'],
      ['contact.no', '11/14'],
      ['contact.nc', '21/24'],
    ]);
    assign(twice.b, twice.k1, article('R', [coil(), ...CO('11/12/14 21/22/24')]));
    expect(occupancy(twice.b, twice.k1)).toEqual({
      drawn: ['A1/A2 matched', '11/14 matched', '11/14 repeated', '21/24 kindMismatch'],
      free: [],
    });
  });

  it('unbekannter Name mit und ohne freien passenden Pol', () => {
    const { b, k1 } = scene([
      ['contact.no', '33/34'],
      ['contact.no', '43/44'],
      ['contact.nc', '51/52'],
    ]);
    assign(b, k1, article('S', [coil(), ...NO('13/14')]));
    expect(occupancy(b, k1)).toEqual({
      drawn: ['A1/A2 matched', '33/34 nameUnknown', '43/44 exceeded', '51/52 exceeded'],
      free: ['13/14'],
    });
    const names = freeNamesForUnknown(def(computeDeviceOccupancy(b.state(), k1)));
    expect([...names].map(([r, n]) => `${joined(r.drawn)} → ${n.join('/')}`)).toEqual([
      '33/34 → 13/14',
    ]);
  });

  it('ein Wechsler deckt je Schaltzeichen nur einmal', () => {
    const { b, k1 } = scene([
      ['contact.no', '33/34'],
      ['contact.nc', '41/42'],
    ]);
    assign(b, k1, article('R', [coil(), ...CO('11/12/14')]));
    expect(occupancy(b, k1).drawn.slice(1)).toEqual(['33/34 nameUnknown', '41/42 exceeded']);
    const names = freeNamesForUnknown(def(computeDeviceOccupancy(b.state(), k1)));
    expect([...names.values()]).toEqual([['11', '14']]);
  });

  it('unvollständiger Vorrat schweigt bei „zu viele“ und „unbekannt“', () => {
    const { b, k1 } = scene([
      ['contact.no', '33/34'],
      ['contact.nc', '53/54'],
    ]);
    assign(b, k1, article('B', NO('53/54')));
    assign(b, k1, article('OHNE'));
    expect(occupancy(b, k1)).toEqual({
      drawn: ['A1/A2 unchecked', '33/34 unchecked', '53/54 kindMismatch'],
      free: [],
    });
  });

  it('Schaltzeichen ohne Kontakte: Zeitspule an der Schützspule passt nicht, fremder Name bleibt ungeprüft', () => {
    const b = bench('coils');
    const k1 = deviceOf(drop(b, 'coil.timer.ondelay'));
    const lamp = drop(b, 'lamp', k1);
    rename(b, lamp.id, 'Y1/Y2');
    assign(b, k1, article('S', [coil(), fn('lamp', 'X1/X2')]));
    expect(occupancy(b, k1)).toEqual({
      drawn: ['A1/A2 kindMismatch', 'Y1/Y2 unchecked'],
      free: ['X1/X2'],
    });
  });

  it('dreipolige Sicherung ohne Kontaktart belegt die ganze Funktion, einpolige je einen Pol', () => {
    const b = bench('fuse');
    const f1 = deviceOf(drop(b, 'fuse.3p'));
    assign(b, f1, article('F3', [fn('fuse', '1/2 3/4 5/6')]));
    expect(occupancy(b, f1)).toEqual({ drawn: ['1/2/3/4/5/6 matched'], free: [] });
    const f2 = deviceOf(drop(b, 'fuse.1p'));
    assign(b, f2, article('F3', [fn('fuse', '1/2 3/4 5/6')]));
    expect(occupancy(b, f2)).toEqual({ drawn: ['1/2 matched'], free: ['3/4', '5/6'] });
  });

  it('nicht elektrische Seiten zählen nicht', () => {
    const b = bench('fluid');
    const k1 = deviceOf(drop(b, 'coil.contactor'));
    must(b.editor.execute(createPage({ kind: 'singleLine' })));
    const page = def([...b.state().pages.values()].find((p) => p.kind === 'singleLine')).id;
    drop({ ...b, pageId: page }, 'contact.no', k1);
    assign(b, k1, article('S', [coil(), ...NO('13/14')]));
    expect(occupancy(b, k1)).toEqual({ drawn: ['A1/A2 matched'], free: ['13/14'] });
  });

  it('alle Geräte auf einmal = jedes einzeln, nach ID; Geräte ohne Vorrat fehlen', () => {
    const { b, k1 } = scene([['contact.no', '13/14']]);
    const k2 = deviceOf(drop(b, 'coil.contactor'));
    const k3 = deviceOf(drop(b, 'coil.contactor'));
    for (const id of [k2, k1]) assign(b, id, article('S', [coil(), ...NO('13/14')]));
    assign(b, k3, article('OHNE'));
    const all = computeAllOccupancies(b.state());
    expect([...all.keys()]).toEqual([k1, k2].sort());
    for (const [id, o] of all) expect(o).toEqual(computeDeviceOccupancy(b.state(), id));
  });
});
