import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  FunctionDefinitions,
  resolveBridgedConnections,
  resolveContactPoles,
  resolvePotentialPaths,
  resolveStripSlots,
  type FunctionKind,
  type RepresentationKind,
  type SymbolDefinition,
} from '@ecad/core';
import { buildingLibrary, symbolBounds } from '../src/index';

interface Expected {
  readonly kind: FunctionKind;
  readonly representation: RepresentationKind;
  /** Durchgänge als Anschlussbezeichnungen `Eingang>Ausgang`. */
  readonly paths?: readonly string[];
}

const single = (kind: FunctionKind): Expected => ({ kind, representation: 'singleLine' });
const multi = (kind: FunctionKind, paths: readonly string[] = []): Expected => ({
  kind,
  representation: 'multiLine',
  paths,
});

/** M11 T2: je Symbol der Gebäudeautomation Funktionsart, Darstellung und Durchgänge. */
const EXPECTED: Readonly<Record<string, Expected>> = {
  supply: single('buildingBusSupply'),
  'coupler.line': single('buildingBusCoupler'),
  'coupler.area': single('buildingBusCoupler'),
  gateway: single('buildingBusGateway'),
  'push.1': single('buildingBusSensor'),
  'push.2': single('buildingBusSensor'),
  'push.4': single('buildingBusSensor'),
  'sensor.motion': single('buildingBusSensor'),
  'sensor.brightness': single('buildingBusSensor'),
  'sensor.temperature': single('buildingBusSensor'),
  'input.binary': single('buildingBusSensor'),
  'actuator.switch': single('buildingBusActuator'),
  'actuator.dimmer': single('buildingBusActuator'),
  'actuator.blind': single('buildingBusActuator'),
  'actuator.heating': single('buildingBusActuator'),
  'ml.supply': multi('buildingBusSupply'),
  'ml.actuator.switch': multi('buildingBusActuator', ['1>2']),
  'ml.actuator.dimmer': multi('buildingBusActuator', ['L>1']),
  'ml.actuator.blind': multi('buildingBusActuator', ['L>1', 'L>2']),
  'ml.input.binary': multi('buildingBusSensor'),
};

const symbols: readonly SymbolDefinition[] = buildingLibrary.symbols;

describe('Symbole der Gebäudeautomation', () => {
  it('Tabelle = genau die Symbole der Bibliothek', () => {
    expect(symbols.map((s) => s.key).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it.each(symbols.map((s) => [s.key, s] as const))('%s', (key, def) => {
    const exp = EXPECTED[key];
    expect(def.functionKind).toBe(exp?.kind);
    expect(def.representation).toBe(exp?.representation);
    expect(def.categoryId).toBe(
      exp?.representation === 'singleLine' ? 'single-line' : 'multi-line',
    );
    // Rolle: jedes Gerät ist eigenes Betriebsmittel und Hauptfunktion.
    const fn = FunctionDefinitions[def.functionKind];
    expect([fn.requiresDevice, fn.isMainFunction]).toEqual([true, true]);
    expect(def.contactKind).toBeUndefined();
    expect(resolveContactPoles(def)).toEqual([]);
    expect(resolveStripSlots(def)).toEqual([]);

    const name = (id: string): string =>
      def.connections.find((c) => c.id === id)?.defaultName ?? '?';
    expect(resolveBridgedConnections(def)).toEqual([]);
    expect(resolvePotentialPaths(def).map(([a, b]) => `${name(a)}>${name(b)}`)).toEqual(
      exp?.paths ?? [],
    );
    for (const [a, b] of resolvePotentialPaths(def)) {
      const direction = (id: string) => def.connections.find((c) => c.id === id)?.direction;
      expect([direction(a), direction(b)]).toEqual(['up', 'down']);
    }
  });

  it('Anschlüsse im 4-mm-Raster, Grafik im 0,5-mm-Raster', () => {
    for (const def of symbols) {
      for (const c of def.connections) {
        expect([c.position.x % 400, c.position.y % 400].map(Math.abs), def.key).toEqual([0, 0]);
      }
      const b = symbolBounds(def);
      expect([b.minX % 50, b.minY % 50].map(Math.abs), def.key).toEqual([0, 0]);
    }
  });

  it('Textplatzhalter designation und description links neben der Grafik', () => {
    for (const def of symbols) {
      expect(
        def.textSlots.map((s) => s.key),
        def.key,
      ).toEqual(['designation', 'description']);
      for (const slot of def.textSlots)
        expect(slot.position.x, def.key).toBeLessThan(symbolBounds(def).minX);
    }
  });

  it('einpolige Symbole ohne Anschlussbezeichnungen, Namen eindeutig', () => {
    for (const def of symbols.filter((s) => s.representation === 'singleLine'))
      expect(def.connections.map((c) => c.defaultName).join(''), def.key).toBe('');
    for (const language of ['de', 'en'] as const) {
      const names = symbols.map((s) => s.name[language]);
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it('jede Datei ist eingebunden', () => {
    const onDisk = ['single-line', 'multi-line'].flatMap((c) =>
      readdirSync(fileURLToPath(new URL(`../libraries/building/${c}/`, import.meta.url))).filter(
        (f) => f.endsWith('.symbol.json'),
      ),
    );
    expect(onDisk).toHaveLength(symbols.length);
    for (const def of symbols) {
      const file = new URL(
        `../libraries/building/${def.categoryId}/${def.key}.symbol.json`,
        import.meta.url,
      );
      expect(JSON.parse(readFileSync(fileURLToPath(file), 'utf8'))).toEqual(def);
    }
  });
});
