import { describe, expect, it } from 'vitest';
import { numberContacts, resolveContactPoles, type SymbolDefinition } from '../../src/index';
import { builtinLibraries } from '../../../symbols/src/index';
import { def } from '../helpers';

const symbol = (key: string): SymbolDefinition =>
  def(builtinLibraries.flatMap((l) => l.symbols).find((s) => s.key.endsWith(key)));

const no = symbol('contact.no');
const nc = symbol('contact.nc');
const co = symbol('contact.co');
const onDelay = symbol('contact.no.ondelay');
const coOnDelay = symbol('contact.co.ondelay');
const power1 = symbol('contact.power.no');
const power3 = symbol('contactor.main.3p');
const thermal = symbol('contact.thermal.nc');
const double = symbol('push.double');

/** Wirksame Namen aller Anschlüsse, in Anschlussreihenfolge des Symbols. */
function namesOf(
  definition: SymbolDefinition,
  connectionNames: Readonly<Record<string, string>>,
): string[] {
  return definition.connections.map((c) => connectionNames[c.id] ?? c.defaultName);
}

/** Zählt ein neu gesetztes Symbol gegen die belegten Namen (`"13/14, 21/22"`). */
function place(
  definition: SymbolDefinition,
  occupied: string,
  connectionNames: Readonly<Record<string, string>> = {},
) {
  const result = numberContacts({
    definition,
    connectionNames,
    occupiedNames: occupied === '' ? [] : occupied.split(/[ ,/]+/),
  });
  return {
    names: namesOf(definition, result.connectionNames).join('/'),
    connectionNames: result.connectionNames,
    kept: result.kept.map((k) => k.reason),
  };
}

const range = (from: number, to: number, a: number, b: number): string =>
  Array.from({ length: to - from + 1 }, (_, i) => `${from + i}${a}/${from + i}${b}`).join(' ');

describe('Zähltabelle (Plan M13)', () => {
  it.each([
    ['nichts + Schließer', no, '', '13/14', []],
    ['13/14 + Schließer', no, '13/14', '23/24', []],
    ['13/14, 23/24 + Öffner', nc, '13/14 23/24', '31/32', []],
    ['13/14, 21/22 + Schließer', no, '13/14 21/22', '33/34', []],
    ['11/12/14 + Wechsler', co, '11/12/14', '21/22/24', []],
    ['57/58 + Schließer anzugverzögert', onDelay, '57/58', '67/68', []],
    ['1/2 + Hauptkontakt einpolig', power1, '1/2', '3/4', []],
    ['13/14 + Schließer anzugverzögert', onDelay, '13/14', '57/58', []],
    ['13 bis 43, 57 + Schließer', no, `${range(1, 4, 3, 4)} 57/58`, '63/64', []],
    ['21/22 + Öffner', nc, '21/22', '31/32', []],
    ['15/16/18 + Wechsler', coOnDelay, '15/16/18', '25/26/28', []],
    ['95/96 + Überlastkontakt', thermal, '95/96', '95/96', ['overload']],
    [
      '1 bis 6 + Hauptkontakt dreipolig',
      power3,
      '1 2 3 4 5 6',
      '1/2/3/4/5/6',
      ['multiPoleMain', 'multiPoleMain', 'multiPoleMain'],
    ],
    ['13 bis 83 + Schließer', no, range(1, 8, 3, 4), '13/14', ['exhausted']],
    ['23/24 allein + Schließer', no, '23/24', '13/14', []],
    ['Doppeltaster an 13/14', double, '13/14', '21/22/33/34', []],
  ] as const)('%s → %s', (_title, definition, occupied, expected, kept) => {
    const r = place(definition, occupied);
    expect(r.names).toBe(expected);
    expect(r.kept).toEqual(kept);
  });

  it('nach 8 wird von 1 an weitergezählt', () => {
    expect(
      place(no, '23/24 83/84', {
        [def(no.connections[0]).id]: '83',
        [def(no.connections[1]).id]: '84',
      }).names,
    ).toBe('13/14');
  });

  it('einpolige Hauptkontakte laufen 1/2 → 3/4 → 5/6 → 7/8 und dann nicht weiter', () => {
    expect(place(power1, '1 2 3 4').names).toBe('5/6');
    expect(place(power1, '1 2 3 4 5 6').names).toBe('7/8');
    const full = place(power1, '1 2 3 4 5 6 7 8');
    expect(full.names).toBe('1/2');
    expect(full.kept).toEqual(['exhausted']);
  });

  it('zweistellige Namen belegen keine Hauptkontaktpaare und umgekehrt', () => {
    expect(place(power1, '13 14').names).toBe('1/2');
    expect(place(no, '1 2 3 4').names).toBe('13/14');
  });
});

describe('Von Hand gesetzte Namen', () => {
  const [a, b] = [def(no.connections[0]).id, def(no.connections[1]).id];

  it('14a bleibt, auch bei belegter Ziffer', () => {
    const r = place(no, '13/14', { [b]: '14a' });
    expect(r.names).toBe('13/14a');
    expect(r.connectionNames).toEqual({ [b]: '14a' });
    expect(r.kept).toEqual(['custom']);
  });

  it('17/18 an einem Schließer mit Vorgabe 13/14 bleibt', () => {
    const r = place(no, '13/14', { [a]: '17', [b]: '18' });
    expect(r.names).toBe('17/18');
    expect(r.kept).toEqual(['custom']);
  });

  it('43/44 bleibt bei freier Ziffer und zählt bei belegter weiter', () => {
    const own = { [a]: '43', [b]: '44' };
    expect(place(no, '13/14 21/22', own)).toMatchObject({ names: '43/44', kept: [] });
    expect(place(no, '41/42', own).names).toBe('53/54');
  });

  it('kehrt die Zählung zur Vorgabe zurück, entfällt die Überschreibung; fremde Einträge bleiben', () => {
    const r = place(no, '43/44', { [a]: '43', [b]: '44', unused: 'x' });
    expect(r.names).toBe('53/54');
    const back = place(no, '83/84', { [a]: '83', [b]: '84', unused: 'x' });
    expect(back.connectionNames).toEqual({ unused: 'x' });
  });
});

describe('Symbole ohne Zählung', () => {
  it('Spule, Klemmen und SPS bleiben unverändert', () => {
    for (const s of builtinLibraries.flatMap((l) => l.symbols)) {
      if (
        !/^(plc|terminal|plugPin|socketPin|contactorCoil)/.test(s.functionKind) &&
        resolveContactPoles(s).length > 0
      ) {
        continue;
      }
      const occupied = namesOf(s, {});
      expect(
        numberContacts({ definition: s, connectionNames: {}, occupiedNames: occupied }),
      ).toEqual({
        connectionNames: {},
        kept: [],
      });
    }
  });

  it('jedes Kontaktsymbol der Bibliothek bekommt am leeren Gerät seine Vorgabe', () => {
    for (const s of builtinLibraries.flatMap((l) => l.symbols)) {
      expect(numberContacts({ definition: s, connectionNames: {}, occupiedNames: [] })).toEqual({
        connectionNames: {},
        kept: [],
      });
    }
  });
});
