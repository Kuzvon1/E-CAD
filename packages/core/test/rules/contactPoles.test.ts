import { describe, expect, it } from 'vitest';
import type { ContactPole } from '../../src/contracts/crossReference';
import { ContactCircuits } from '../../src/contracts/crossReference';
import { FunctionKinds } from '../../src/contracts/device';
import type { ContactKind, FunctionKind } from '../../src/contracts/device';
import type {
  ConnectionDirection,
  SymbolConnectionPoint,
  SymbolDefinition,
} from '../../src/contracts/symbol';
import {
  ContactCircuitRules,
  FunctionDefinitions,
  contactCircuitFromMarking,
  resolveContactKind,
  resolveContactPoles,
} from '../../src/rules/index';

// ---------------------------------------------------------------------------
// Synthetische Symbole
// ---------------------------------------------------------------------------

type Conn = readonly [id: string, name: string, dir: ConnectionDirection, x: number, y: number];

function sym(
  functionKind: FunctionKind,
  conns: readonly Conn[],
  extra: Partial<SymbolDefinition> = {},
): SymbolDefinition {
  const connections: SymbolConnectionPoint[] = conns.map(([id, defaultName, direction, x, y]) => ({
    id,
    defaultName,
    direction,
    position: { x, y },
    nameLabel: null,
  }));
  return {
    key: `test.${functionKind}`,
    revision: 1,
    name: { de: 'Test', en: 'Test' },
    description: { de: '', en: '' },
    categoryId: '',
    functionKind,
    representation: 'multiLine',
    graphics: [],
    connections,
    textSlots: [],
    keywords: [],
    ...extra,
  };
}

/** Zweipoliges Schaltglied (oben/unten auf x). */
const twoPin = (a: string, b: string, x = 0): Conn[] => [
  [a, a, 'up', x, 0],
  [b, b, 'down', x, 1200],
];

const brief = (poles: readonly ContactPole[]) =>
  poles.map((p) => `${p.kind}/${p.circuit}:${p.connectionIds.join(',')}`);

// ---------------------------------------------------------------------------
// Tabelle
// ---------------------------------------------------------------------------

describe('ContactCircuitRules', () => {
  it('ist vollständig über alle FunctionKinds und gültig', () => {
    expect(Object.keys(ContactCircuitRules).sort()).toEqual([...FunctionKinds].sort());
    for (const k of FunctionKinds) {
      const r = ContactCircuitRules[k];
      if (r.circuit !== null) expect(ContactCircuits).toContain(r.circuit);
      if (r.circuit === null) expect(r.marking).toBe(false);
    }
  });

  it('jede Funktion mit Standard-Kontaktart hat einen Stromkreis (sonst gingen Pole verloren)', () => {
    for (const k of FunctionKinds) {
      if (FunctionDefinitions[k].contactKind !== null) {
        expect(ContactCircuitRules[k].circuit, k).not.toBeNull();
      }
    }
  });

  it.each<[FunctionKind, 'main' | 'auxiliary' | null]>([
    ['powerContactNO', 'main'],
    ['motorProtectiveSwitch', 'main'],
    ['overloadRelay', 'main'],
    ['mainSwitch', 'main'],
    ['circuitBreaker', 'main'],
    ['contactNO', 'auxiliary'],
    ['contactNC', 'auxiliary'],
    ['contactCO', 'auxiliary'],
    ['contactNOOnDelay', 'auxiliary'],
    ['thermalContactNC', 'auxiliary'],
    ['thermalContactNO', 'auxiliary'],
    ['pushbuttonNO', 'auxiliary'],
    ['emergencyStop', 'auxiliary'],
    ['proximitySensor', 'auxiliary'],
    ['plcRelayOutput', 'auxiliary'],
    ['contactorCoil', null],
    ['coil', null],
    ['thermalTrip', null],
    ['fuse', null],
    ['terminal', null],
    ['lamp', null],
    ['motor', null],
  ])('%s → %s', (kind, circuit) => {
    expect(ContactCircuitRules[kind].circuit).toBe(circuit);
  });
});

describe('contactCircuitFromMarking', () => {
  it.each<[readonly string[], 'main' | 'auxiliary' | null]>([
    [['1', '2'], 'main'],
    [['5', '6'], 'main'],
    [['L1', 'T1'], 'main'],
    [['1L1', '2T1'], 'main'],
    [['13', '14'], 'auxiliary'],
    [['21', '22'], 'auxiliary'],
    [['95', '96'], 'auxiliary'],
    [['11', '14', '12'], 'auxiliary'],
    [['1', '14'], null],
    [['A1', 'A2'], null],
    [['', ''], null],
    [[], null],
    [['10', '20'], null],
  ])('%j → %s', (names, expected) => {
    expect(contactCircuitFromMarking(names)).toBe(expected);
  });
});

// ---------------------------------------------------------------------------
// Polbildung
// ---------------------------------------------------------------------------

describe('resolveContactPoles', () => {
  it('Schließer 13/14: ein Pol NO, Hilfsstrom, [oben, unten]', () => {
    expect(brief(resolveContactPoles(sym('contactNO', twoPin('13', '14'))))).toEqual([
      'NO/auxiliary:13,14',
    ]);
  });

  it('Öffner 21/22: ein Pol NC, Hilfsstrom', () => {
    expect(brief(resolveContactPoles(sym('contactNC', twoPin('21', '22'))))).toEqual([
      'NC/auxiliary:21,22',
    ]);
  });

  it('Anschlüsse in der Definition vertauscht (unten zuerst): Pol bleibt [oben, unten]', () => {
    const def = sym('contactNO', [
      ['b', '14', 'down', 0, 1200],
      ['a', '13', 'up', 0, 0],
    ]);
    expect(resolveContactPoles(def)[0]?.connectionIds).toEqual(['a', 'b']);
  });

  it('Wechsler 11/12/14: ein Pol CO [gemeinsam, Schließerseite, Öffnerseite]', () => {
    const def = sym('contactCO', [
      ['c1', '11', 'up', 0, 0],
      ['c2', '12', 'down', -400, 1200],
      ['c3', '14', 'down', 400, 1200],
    ]);
    expect(brief(resolveContactPoles(def))).toEqual(['CO/auxiliary:c1,c3,c2']);
  });

  it('Wechsler: Bezeichnung schlägt Zeichnung (Schließerseite links gezeichnet)', () => {
    const def = sym('contactCO', [
      ['c1', '21', 'up', 0, 0],
      ['c2', '24', 'down', -400, 1200],
      ['c3', '22', 'down', 400, 1200],
    ]);
    expect(resolveContactPoles(def)[0]?.connectionIds).toEqual(['c1', 'c2', 'c3']);
  });

  it('Wechsler ohne verwertbare Bezeichnung: Zeichnung (Öffnerseite links)', () => {
    const def = sym('contactCO', [
      ['c', '', 'up', 0, 0],
      ['l', '', 'down', -400, 1200],
      ['r', '', 'down', 400, 1200],
    ]);
    expect(resolveContactPoles(def)[0]?.connectionIds).toEqual(['c', 'r', 'l']);
  });

  it('Wechsler umgekehrt gezeichnet (gemeinsamer Anschluss unten)', () => {
    const def = sym('contactCO', [
      ['n', '14', 'up', 400, 0],
      ['o', '12', 'up', -400, 0],
      ['c', '11', 'down', 0, 1200],
    ]);
    expect(brief(resolveContactPoles(def))).toEqual(['CO/auxiliary:c,n,o']);
  });

  it('Doppeltaster (Kontaktart CO, getrennter Öffner und Schließer): zwei Pole NC + NO', () => {
    const def = sym('pushbuttonCO', [...twoPin('21', '22', 0), ...twoPin('13', '14', 800)]);
    expect(brief(resolveContactPoles(def))).toEqual(['NC/auxiliary:21,22', 'NO/auxiliary:13,14']);
  });

  it('3-poliger Hauptkontakt, Anschlüsse in der Definition vertauscht: 3 Pole NO main nach x', () => {
    const def = sym('powerContactNO', [
      ['c5', '5', 'up', 1600, 0],
      ['c2', '2', 'down', 0, 1200],
      ['c4', '4', 'down', 800, 1200],
      ['c1', '1', 'up', 0, 0],
      ['c6', '6', 'down', 1600, 1200],
      ['c3', '3', 'up', 800, 0],
    ]);
    expect(brief(resolveContactPoles(def))).toEqual([
      'NO/main:c1,c2',
      'NO/main:c3,c4',
      'NO/main:c5,c6',
    ]);
  });

  it('Hauptkontakt mit integriertem Hilfsschließer 13/14', () => {
    const def = sym('powerContactNO', [
      ...twoPin('1', '2', 0),
      ...twoPin('3', '4', 800),
      ...twoPin('5', '6', 1600),
      ...twoPin('13', '14', 2800),
    ]);
    expect(brief(resolveContactPoles(def))).toEqual([
      'NO/main:1,2',
      'NO/main:3,4',
      'NO/main:5,6',
      'NO/auxiliary:13,14',
    ]);
  });

  it('Motorschutzschalter mit Hilfskontakten (contactKind gesetzt): Hauptbahnen main, 13/14 NO und 21/22 NC auxiliary', () => {
    const def = sym(
      'motorProtectiveSwitch',
      [
        ...twoPin('1', '2', 0),
        ...twoPin('3', '4', 800),
        ...twoPin('5', '6', 1600),
        ...twoPin('13', '14', 2800),
        ...twoPin('21', '22', 3600),
      ],
      { contactKind: 'NO' },
    );
    expect(brief(resolveContactPoles(def))).toEqual([
      'NO/main:1,2',
      'NO/main:3,4',
      'NO/main:5,6',
      'NO/auxiliary:13,14',
      'NC/auxiliary:21,22',
    ]);
  });

  it('Motorschutzschalter ohne contactKind (Bibliothek heute): keine Pole (Hauptdarstellung)', () => {
    const def = sym('motorProtectiveSwitch', [...twoPin('1', '2', 0), ...twoPin('13', '14', 800)]);
    expect(resolveContactKind(def)).toBeNull();
    expect(resolveContactPoles(def)).toEqual([]);
  });

  it('Hauptstrom-Öffner contact.power.nc (Funktion contactNC, 1/2): NC main (Fachprüfung A2)', () => {
    const def = sym('contactNC', twoPin('1', '2'), { key: 'contact.power.nc' });
    expect(brief(resolveContactPoles(def))).toEqual(['NC/main:1,2']);
  });

  it('Hauptstrom-Schließer über contactNO mit 1/2 ebenfalls main; ohne Bezeichnung auxiliary', () => {
    expect(brief(resolveContactPoles(sym('contactNO', twoPin('1', '2'))))).toEqual(['NO/main:1,2']);
    const unnamed = sym('contactNO', [
      ['a', '', 'up', 0, 0],
      ['b', '', 'down', 0, 1200],
    ]);
    expect(brief(resolveContactPoles(unnamed))).toEqual(['NO/auxiliary:a,b']);
  });

  it('Überlast-Hilfskontakt 95/96: NC auxiliary', () => {
    expect(brief(resolveContactPoles(sym('thermalContactNC', twoPin('95', '96'))))).toEqual([
      'NC/auxiliary:95,96',
    ]);
  });

  it('Überlast-Hilfskontakt 97/98: NO auxiliary (M14)', () => {
    expect(brief(resolveContactPoles(sym('thermalContactNO', twoPin('97', '98'))))).toEqual([
      'NO/auxiliary:97,98',
    ]);
  });

  it('Zeitkontakt ohne Markierungsregel: auxiliary auch mit 1/2', () => {
    expect(brief(resolveContactPoles(sym('contactNOOnDelay', twoPin('1', '2'))))).toEqual([
      'NO/auxiliary:1,2',
    ]);
  });

  it('Spule: keine Pole, auch nicht mit gesetzter Kontaktart', () => {
    const coil = sym('contactorCoil', twoPin('A1', 'A2'));
    expect(resolveContactPoles(coil)).toEqual([]);
    expect(resolveContactPoles({ ...coil, contactKind: 'NO' })).toEqual([]);
  });

  it('Sensor-Öffner über contactKind-Feld (2-Leiter mit Potenzialdurchgang)', () => {
    const def = sym('proximitySensor', twoPin('21', '22'), {
      contactKind: 'NC',
      potentialPaths: [['21', '22']],
    });
    expect(brief(resolveContactPoles(def))).toEqual(['NC/auxiliary:21,22']);
  });

  it('3-Leiter-Sensor ohne Potenzialdurchgang: keine Pole', () => {
    const def = sym(
      'proximitySensor',
      [
        ['c1', '1', 'up', 0, 0],
        ['c2', '4', 'down', 0, 1200],
        ['c3', '3', 'down', -1200, 1200],
      ],
      { contactKind: 'NC' },
    );
    expect(resolveContactPoles(def)).toEqual([]);
  });

  it('potentialPaths-Feld mit unbekannter Anschluss-ID wird übergangen', () => {
    const def = sym('contactNO', twoPin('13', '14'), {
      potentialPaths: [
        ['13', '14'],
        ['13', 'x'],
      ],
    });
    expect(brief(resolveContactPoles(def))).toEqual(['NO/auxiliary:13,14']);
  });

  it('leere potentialPaths: keine Pole', () => {
    expect(
      resolveContactPoles(sym('contactNO', twoPin('13', '14'), { potentialPaths: [] })),
    ).toEqual([]);
  });

  it('deterministisch und zwischengespeichert, Ergebnis unveränderlich', () => {
    const def = sym('contactNO', twoPin('13', '14'));
    const a = resolveContactPoles(def);
    expect(resolveContactPoles(def)).toBe(a);
    expect(Object.isFrozen(a)).toBe(true);
    expect(Object.isFrozen(a[0]?.connectionIds)).toBe(true);
    expect(resolveContactPoles({ ...def })).toEqual(a);
  });

  it('jede Funktion: Pole nur, wenn Kontaktart und Stromkreis vorhanden', () => {
    for (const k of FunctionKinds) {
      for (const contactKind of [undefined, 'NO', 'NC', 'CO'] as (ContactKind | undefined)[]) {
        const def = sym(k, [...twoPin('13', '14', 0), ['x', '12', 'down', 400, 1200]], {
          ...(contactKind !== undefined ? { contactKind } : {}),
          potentialPaths: [
            ['13', '14'],
            ['13', 'x'],
          ],
        });
        const poles = resolveContactPoles(def);
        const expectPoles =
          resolveContactKind(def) !== null && ContactCircuitRules[k].circuit !== null;
        expect(poles.length > 0, `${k}/${String(contactKind)}`).toBe(expectPoles);
      }
    }
  });
});
