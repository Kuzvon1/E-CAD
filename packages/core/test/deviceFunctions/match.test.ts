import { describe, expect, it } from 'vitest';
import type { ArticleFunction, FunctionKind } from '../../src/index';
import { contactClassOf, matchLevel } from '../../src/deviceFunctions/match';
import { def } from '../helpers';
import { drawnOf, fn, main } from './support';

const level = (drawn: ArticleFunction, stock: ArticleFunction) =>
  matchLevel(def(drawnOf([drawn])[0]), def(drawnOf([stock])[0]));

const no = fn('contactNO', '13/14');
const nc = fn('contactNC', '21/22');
const co = fn('contactCO', '11/12/14');
const timed = fn('contactCO', '15/16/18');

describe('Vergleichstabelle', () => {
  it.each<[string, ArticleFunction, ArticleFunction, string | null]>([
    ['gleiche Funktionsart', no, fn('contactNO', '43/44'), 'exact'],
    ['Taster aus Hilfskontakt', fn('pushbuttonNO', '13/14'), no, 'equivalent'],
    ['Schließer aus Wechsler', no, co, 'changeoverHalf'],
    ['Öffner aus Wechsler', nc, co, 'changeoverHalf'],
    ['Wechsler nicht aus Schließer', co, no, null],
    ['Schließer nicht aus Öffner', no, nc, null],
    ['Hilfskontakt nicht aus Hauptkontakt', no, main('1/2'), null],
    ['Hauptkontakt nicht aus Hilfskontakt', main('1/2'), no, null],
    ['Hauptkontakt aus Schutzschalter', main('1/2'), main('1/2', 'circuitBreaker'), 'equivalent'],
    ['Zeitwechsler aus Zeitwechsler', timed, fn('contactCO', '25/26/28'), 'exact'],
    ['Zeitwechsler nicht aus Wechsler', timed, co, null],
    ['Wechsler nicht aus Zeitwechsler', co, timed, null],
    ['Schließer nicht aus Zeitwechsler', no, timed, null],
    ['anzugverzögert aus Zeitwechsler', fn('contactNOOnDelay', '57/58'), timed, 'changeoverHalf'],
    ['abfallverzögert aus Zeitwechsler', fn('contactNCOffDelay', '65/66'), timed, 'changeoverHalf'],
    ['anzugverzögert nicht aus Wechsler', fn('contactNOOnDelay', '57/58'), co, null],
    ['voreilend nicht aus Wechsler', fn('contactNOEarly', '13/14'), co, null],
    [
      'Spule allgemein aus Schützspule',
      fn('coil', 'A1/A2'),
      fn('contactorCoil', 'A1/A2'),
      'equivalent',
    ],
    [
      'Zeitspule nicht aus Schützspule',
      fn('timeRelayOnDelayCoil', 'A1/A2'),
      fn('contactorCoil', 'A1/A2'),
      null,
    ],
    ['Leuchte aus Leuchte', fn('lamp', 'X1/X2'), fn('lamp', 'X1/X2'), 'exact'],
    ['Kontakt nicht aus Spule', no, fn('coil', '13/14'), null],
  ])('%s', (_title, drawn, stock, expected) => {
    expect(level(drawn, stock)).toBe(expected);
  });

  it('jede Klasse vertritt nur sich selbst', () => {
    const kinds: FunctionKind[] = [
      'contactNO',
      'contactNOEarly',
      'contactNOOnDelay',
      'contactNOOffDelay',
      'thermalContactNO',
    ];
    for (const a of kinds) {
      for (const b of kinds) {
        expect(level(fn(a, '13/14'), fn(b, '13/14'))).toBe(a === b ? 'exact' : null);
      }
    }
    expect(level(fn('contactNCLate', '21/22'), nc)).toBeNull();
    expect(contactClassOf('contactNCLate', 'NC', 'auxiliary', ['21', '22'])).toBe('late');
  });

  it('Zeitwechsler nur bei den Funktionsziffern 5, 6, 8 in dieser Reihenfolge', () => {
    const of = (names: string) => contactClassOf('contactCO', 'CO', 'auxiliary', names.split('/'));
    expect(['15/16/18', '105/106/108'].map(of)).toEqual(['timed', 'timed']);
    expect(['11/12/14', '5/6/8', '15/18/16', 'COM/NC/NO'].map(of)).toEqual(
      Array.from({ length: 4 }, () => 'standard'),
    );
  });
});
