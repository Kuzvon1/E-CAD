import { describe, expect, it } from 'vitest';
import {
  FunctionDefinitions,
  FunctionKinds,
  PotentialPathBehaviors,
  PotentialPathRules,
  resolveBridgedConnections,
  resolvePotentialPaths,
} from '../../src/index';
import type { FunctionKind } from '../../src/contracts/device';
import type {
  ConnectionDirection,
  SymbolConnectionPoint,
  SymbolDefinition,
} from '../../src/contracts/symbol';

type Pin = readonly [id: string, dir: ConnectionDirection, x: number, y: number];

function sym(
  functionKind: FunctionKind,
  pins: readonly Pin[],
  extra: Partial<SymbolDefinition> = {},
): SymbolDefinition {
  const connections: SymbolConnectionPoint[] = pins.map(([id, direction, x, y]) => ({
    id,
    defaultName: id,
    position: { x, y },
    direction,
    nameLabel: null,
  }));
  return {
    key: `test.${functionKind}`,
    revision: 1,
    name: { de: 'T', en: 'T' },
    description: { de: '', en: '' },
    categoryId: 'test',
    functionKind,
    representation: 'multiLine',
    graphics: [],
    connections,
    textSlots: [],
    keywords: [],
    ...extra,
  };
}

const twoPin = (kind: FunctionKind, extra: Partial<SymbolDefinition> = {}): SymbolDefinition =>
  sym(
    kind,
    [
      ['c1', 'up', 0, 0],
      ['c2', 'down', 0, 1200],
    ],
    extra,
  );

describe('PotentialPathRules', () => {
  it('ist vollständig über alle FunctionKinds und ohne Fremdschlüssel', () => {
    expect(Object.keys(PotentialPathRules).sort()).toEqual([...FunctionKinds].sort());
    for (const k of FunctionKinds) {
      expect(PotentialPathBehaviors).toContain(PotentialPathRules[k].behavior);
      expect(typeof PotentialPathRules[k].uncertain).toBe('boolean');
    }
  });

  it('folgt den Kategorien aus Plan/Contract', () => {
    for (const k of FunctionKinds) {
      const cat = FunctionDefinitions[k].category;
      const b = PotentialPathRules[k].behavior;
      if (cat === 'contact' || cat === 'manualSwitch') expect(b, k).toBe('passThrough');
      if (cat === 'protection' && k !== 'surgeProtector') expect(b, k).toBe('passThrough');
      if (cat === 'terminal') {
        const expected =
          k === 'terminalFuse'
            ? 'passThrough'
            : k === 'plugPin' || k === 'socketPin'
              ? 'none'
              : 'bridged';
        expect(b, k).toBe(expected);
      }
      if (['machine', 'transformer', 'signaling', 'passive', 'potential'].includes(cat)) {
        expect(b, k).toBe('none');
      }
    }
    expect(PotentialPathRules.surgeProtector.behavior).toBe('none');
    expect(PotentialPathRules.overloadRelay.behavior).toBe('passThrough');
    expect(PotentialPathRules.thermalContactNC.behavior).toBe('passThrough');
    expect(PotentialPathRules.thermalContactNO.behavior).toBe('passThrough');
  });

  it('Spulen geben kein Potenzial weiter', () => {
    for (const k of FunctionKinds) {
      if (FunctionDefinitions[k].category === 'actuator') {
        expect(PotentialPathRules[k].behavior, k).toBe('none');
      }
    }
  });

  it('unsichere Einstufungen sind als Hinweis markiert', () => {
    const hints = FunctionKinds.filter((k) => PotentialPathRules[k].uncertain);
    expect(hints).toMatchInlineSnapshot(`
      [
        "thermalTrip",
        "selectorSwitch",
        "keySwitch",
        "rotarySwitch",
        "currentTransformer",
        "terminalDisconnect",
        "meter",
        "proximitySensor",
        "pressureSwitch",
        "temperatureSwitch",
        "levelSwitch",
        "flowSwitch",
        "plcRelayOutput",
      ]
    `);
  });
});

describe('resolvePotentialPaths (Standard)', () => {
  it('1-poliger Schließer: oben–unten', () => {
    expect(resolvePotentialPaths(twoPin('contactNO'))).toEqual([['c1', 'c2']]);
  });

  it('3-polig mit vertauschter Reihenfolge in der Definition: Paare nach Lage', () => {
    const d = sym('powerContactNO', [
      ['c6', 'down', 1600, 1200],
      ['c3', 'up', 800, 0],
      ['c2', 'down', 0, 1200],
      ['c5', 'up', 1600, 0],
      ['c1', 'up', 0, 0],
      ['c4', 'down', 800, 1200],
    ]);
    expect(resolvePotentialPaths(d)).toEqual([
      ['c1', 'c2'],
      ['c3', 'c4'],
      ['c5', 'c6'],
    ]);
  });

  it('3-polig mit überkreuzten IDs: Lage zählt, nicht Name', () => {
    const d = sym('circuitBreaker', [
      ['a', 'up', 0, 0],
      ['b', 'up', 800, 0],
      ['x', 'down', 800, 1200],
      ['y', 'down', 0, 1200],
    ]);
    expect(resolvePotentialPaths(d)).toEqual([
      ['a', 'y'],
      ['b', 'x'],
    ]);
  });

  it('Wechsler: Wurzel mit beiden anderen', () => {
    const d = sym('contactCO', [
      ['c1', 'up', 0, 0],
      ['c2', 'down', -400, 1200],
      ['c3', 'down', 400, 1200],
    ]);
    expect(resolvePotentialPaths(d)).toEqual([
      ['c1', 'c2'],
      ['c1', 'c3'],
    ]);
  });

  it('Wechsler mit Wurzel unten: Paare gerichtet [oben, unten]', () => {
    const d = sym('pushbuttonCO', [
      ['a', 'up', -400, 0],
      ['b', 'up', 400, 0],
      ['r', 'down', 0, 1200],
    ]);
    expect(resolvePotentialPaths(d)).toEqual([
      ['a', 'r'],
      ['b', 'r'],
    ]);
  });

  it('2-poliger Wechsler: jede Wurzel mit ihren nächstgelegenen Ausgängen', () => {
    const d = sym('contactCO', [
      ['r1', 'up', 0, 0],
      ['r2', 'up', 1600, 0],
      ['a1', 'down', -400, 1200],
      ['b1', 'down', 400, 1200],
      ['a2', 'down', 1200, 1200],
      ['b2', 'down', 2000, 1200],
    ]);
    expect(resolvePotentialPaths(d)).toEqual([
      ['r1', 'a1'],
      ['r1', 'b1'],
      ['r2', 'a2'],
      ['r2', 'b2'],
    ]);
  });

  it('Wahlschalter mit drei Stellungen: Wurzel mit allen Ausgängen', () => {
    const d = sym('selectorSwitch', [
      ['c1', 'up', 0, 0],
      ['c2', 'down', -400, 1200],
      ['c3', 'down', 0, 1200],
      ['c4', 'down', 400, 1200],
    ]);
    expect(resolvePotentialPaths(d)).toHaveLength(3);
  });

  it('Spule, Motor, Leuchte, Transformator: kein Durchgang', () => {
    for (const k of ['coil', 'contactorCoil', 'lamp', 'resistor'] as const) {
      expect(resolvePotentialPaths(twoPin(k)), k).toEqual([]);
    }
    const transformer = sym('transformer', [
      ['c1', 'up', 0, 0],
      ['c2', 'down', 0, 2400],
      ['c3', 'up', 800, 0],
      ['c4', 'down', 800, 2400],
    ]);
    expect(resolvePotentialPaths(transformer)).toEqual([]);
  });

  it('Sicherungsklemme: Durchgang statt Brücke', () => {
    const d = sym('terminalFuse', [
      ['c1', 'up', 0, 0],
      ['c2', 'down', 0, 2000],
    ]);
    expect(resolvePotentialPaths(d)).toEqual([['c1', 'c2']]);
    expect(resolveBridgedConnections(d)).toEqual([]);
  });

  it('Klemme: Brücke statt Durchgang', () => {
    expect(resolvePotentialPaths(twoPin('terminal'))).toEqual([]);
  });

  it('Überlastrelais: drei Hauptbahnen', () => {
    const d = sym('overloadRelay', [
      ['c1', 'up', 0, 0],
      ['c2', 'down', 0, 1200],
      ['c3', 'up', 800, 0],
      ['c4', 'down', 800, 1200],
      ['c5', 'up', 1600, 0],
      ['c6', 'down', 1600, 1200],
    ]);
    expect(resolvePotentialPaths(d)).toHaveLength(3);
  });

  it('seitliche Anschlüsse und versetzte x-Positionen bleiben ohne Durchgang', () => {
    const side = sym('contactNO', [
      ['c1', 'left', 0, 0],
      ['c2', 'right', 1200, 0],
    ]);
    expect(resolvePotentialPaths(side)).toEqual([]);
    const offset = sym('contactNO', [
      ['c1', 'up', 0, 0],
      ['c2', 'down', 400, 1200],
    ]);
    expect(resolvePotentialPaths(offset)).toEqual([]);
  });

  it('Feld der Definition überschreibt den Standard (auch leer)', () => {
    expect(resolvePotentialPaths(twoPin('coil', { potentialPaths: [['c2', 'c1']] }))).toEqual([
      ['c2', 'c1'],
    ]);
    expect(resolvePotentialPaths(twoPin('contactNO', { potentialPaths: [] }))).toEqual([]);
  });

  it('ist deterministisch und gibt bei gleicher Definition dasselbe Ergebnis', () => {
    const d = twoPin('fuse');
    expect(resolvePotentialPaths(d)).toBe(resolvePotentialPaths(d));
    expect(resolvePotentialPaths(twoPin('fuse'))).toEqual(resolvePotentialPaths(d));
  });
});

describe('resolveBridgedConnections (Standard)', () => {
  it('Klemme: alle Anschlüsse eine Gruppe', () => {
    expect(resolveBridgedConnections(twoPin('terminal'))).toEqual([['c1', 'c2']]);
    expect(resolveBridgedConnections(twoPin('terminalPE'))).toEqual([['c1', 'c2']]);
    expect(resolveBridgedConnections(twoPin('terminalN'))).toEqual([['c1', 'c2']]);
    expect(resolveBridgedConnections(twoPin('terminalDisconnect'))).toEqual([['c1', 'c2']]);
  });

  it('Klemme mit drei Anschlüssen auf einer Ebene: eine Gruppe', () => {
    const d = sym('terminal', [
      ['c1', 'up', 0, 0],
      ['c2', 'down', 0, 800],
      ['c3', 'up', 800, 0],
    ]);
    expect(resolveBridgedConnections(d)).toEqual([['c1', 'c2', 'c3']]);
  });

  it('Doppelstockklemme: je Ebene (Spalte) eine Gruppe', () => {
    const d = sym('terminal', [
      ['c3', 'up', 800, 0],
      ['c1', 'up', 0, 0],
      ['c4', 'down', 800, 800],
      ['c2', 'down', 0, 800],
    ]);
    expect(resolveBridgedConnections(d)).toEqual([
      ['c1', 'c2'],
      ['c3', 'c4'],
    ]);
  });

  it('Stift/Buchse, Kontakt, Spule: keine Brücke', () => {
    const plug = sym('plugPin', [
      ['c1', 'up', 0, 0],
      ['c2', 'up', 800, 0],
    ]);
    expect(resolveBridgedConnections(plug)).toEqual([]);
    expect(resolveBridgedConnections(twoPin('socketPin'))).toEqual([]);
    expect(resolveBridgedConnections(twoPin('contactNO'))).toEqual([]);
    expect(resolveBridgedConnections(twoPin('coil'))).toEqual([]);
  });

  it('Klemme mit nur einem Anschluss: keine Gruppe', () => {
    expect(resolveBridgedConnections(sym('terminal', [['c1', 'up', 0, 0]]))).toEqual([]);
  });

  it('Feld der Definition überschreibt den Standard (auch leer)', () => {
    expect(resolveBridgedConnections(twoPin('terminal', { bridgedConnections: [] }))).toEqual([]);
    expect(
      resolveBridgedConnections(
        twoPin('currentTransformer', { bridgedConnections: [['c1', 'c2']] }),
      ),
    ).toEqual([['c1', 'c2']]);
  });
});
